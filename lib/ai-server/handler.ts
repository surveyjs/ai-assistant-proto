// A stateless step handler of the Creator AI protocol 1.0 (PROTOCOL.md §2, §8.4, §9) as a Web
// `(Request) => Response`, so any Fetch-API host (Next.js route, Hono, Deno, Bun) can mount it.
// The instructions and tool schemas come from survey-creator-core's AI bundle (survey-creator-core/ai/bundle); nothing is stored.
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { ConditionsParser } from "survey-core";
import { validateBySchema } from "survey-creator-core/ai";
import type { AIAssistantMessage, AIErrorBody, AIStepRequest, AIToolCall } from "survey-creator-core/ai";

export interface ProviderTool { name: string; description: string; parameters: any }
export type ProviderMessage =
  | { role: "user", content: string }
  | { role: "assistant", toolCalls: Array<{ id: string, name: string, args: any }> }
  | { role: "tool", toolCallId: string, content: string };
export type AIProvider = (input: { system: string, messages: ProviderMessage[], tools: ProviderTool[], signal: AbortSignal }) =>
  Promise<{ toolCalls: Array<{ id: string, name: string, args: any }>, usage: { inputTokens: number, outputTokens: number } }>;

export interface AIHandlerOptions {
  provider: AIProvider;
  signingKey: string;
  bundlePath: string;
  auth?: (req: Request, body: AIStepRequest) => Promise<{ ok: boolean, userId?: string }>;
  rateLimit?: (ctx: { userId?: string, body: AIStepRequest }) => Promise<{ ok: true } | { ok: false, retryAfterSec: number }>;
  onUsage?: (ctx: { userId?: string, requestId: string, step: number, usage: { inputTokens: number, outputTokens: number } }) => void;
  stepTimeoutMs?: number;
  // codes and tool names only — never user text, context or model output
  log?: (event: object) => void;
}

const SUPPORTED_PROTOCOLS = ["1.0"];

// ---------- bundle (§8): loaded once per folder, every file checked against manifest.hashes ----------
interface LoadedBundle { manifest: any; files: Record<string, string>; tools: any[] }
const bundleCache = new Map<string, LoadedBundle>();
function loadBundle(dir: string): LoadedBundle {
  const cached = bundleCache.get(dir);
  if (cached) return cached;
  const manifest = JSON.parse(fs.readFileSync(path.join(dir, "manifest.json"), "utf8"));
  const files: Record<string, string> = {};
  for (const rel of Object.keys(manifest.hashes)) {
    const text = fs.readFileSync(path.join(dir, rel), "utf8").replace(/\r\n/g, "\n");
    if (sha256(text) !== manifest.hashes[rel]) throw new Error("hash mismatch: " + rel);
    files[rel] = text;
  }
  const tools = Object.keys(files).filter(f => f.startsWith("tools/")).map(f => JSON.parse(files[f]));
  const res = { manifest, files, tools };
  bundleCache.set(dir, res);
  return res;
}
const sha256 = (s: string) => crypto.createHash("sha256").update(s, "utf8").digest("hex");

// ---------- signing (§9.2) ----------
function canonicalJSON(v: any): string {
  if (Array.isArray(v)) return "[" + v.map(canonicalJSON).join(",") + "]";
  if (v && typeof v === "object") return "{" + Object.keys(v).filter(k => v[k] !== undefined).sort().map(k => JSON.stringify(k) + ":" + canonicalJSON(v[k])).join(",") + "}";
  return JSON.stringify(v ?? null);
}
function sign(key: string, m: { conversationId: string, requestId: string, step: number, toolCalls: AIToolCall[], loadedInstructions: string[] }): string {
  return crypto.createHmac("sha256", key).update(canonicalJSON(m)).digest("base64url");
}
// the signed fields of a turn travel inside sig: "<requestId>.<step>.<hmac>"
function verify(key: string, conversationId: string, msg: AIAssistantMessage): { ok: boolean, requestId?: string } {
  const parts = String(msg.sig || "").split(".");
  if (parts.length !== 3) return { ok: false };
  const [requestId, step, mac] = parts;
  const expected = sign(key, { conversationId, requestId, step: Number(step), toolCalls: msg.toolCalls, loadedInstructions: msg.loadedInstructions || [] });
  const a = Buffer.from(mac), b = Buffer.from(expected);
  return { ok: a.length === b.length && crypto.timingSafeEqual(a, b), requestId };
}

// ---------- helpers ----------
function semverIn(version: string, range: string): boolean {
  const v = version.split("+")[0].split(".").map(Number);
  const cmp = (x: number[], y: number[]) => { for (let i = 0; i < 3; i++) { if ((x[i] || 0) !== (y[i] || 0)) return (x[i] || 0) - (y[i] || 0); } return 0; };
  return range.split(/\s+/).every(part => {
    const m = /^(>=|<=|>|<|=)?(\d+\.\d+\.\d+)$/.exec(part);
    if (!m) return false;
    const c = cmp(v, m[2].split(".").map(Number));
    return m[1] === ">=" ? c >= 0 : m[1] === "<=" ? c <= 0 : m[1] === ">" ? c > 0 : m[1] === "<" ? c < 0 : c === 0;
  });
}
const json = (status: number, body: AIErrorBody) => new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
// §9.6: data goes inside a delimiter; a delimiter inside the data is escaped
const asData = (v: any) => "<survey_data>\n" + JSON.stringify(v).replace(/<\/?survey_data>/gi, s => s.replace("<", "&lt;")) + "\n</survey_data>";

function capsError(body: AIStepRequest, caps: any): string | undefined {
  if (!body || typeof body !== "object" || !Array.isArray(body.messages) || body.messages.length === 0) return "messages missing";
  if (typeof body.protocol !== "string" || typeof body.creatorVersion !== "string" || typeof body.bundleVersion !== "string") return "versions missing";
  if (typeof body.conversationId !== "string" || typeof body.requestId !== "string" || typeof body.step !== "number") return "ids missing";
  if (body.messages.length > caps.messages) return "too many messages";
  for (const m of body.messages as any[]) {
    if (m.role === "user" && (typeof m.text !== "string" || m.text.length > caps.userText)) return "user text";
    if (m.role === "tool" && JSON.stringify(m.result ?? null).length > caps.toolResultBytes + 1024) return "tool result too large";
    if (!["user", "assistant", "tool"].includes(m.role)) return "bad role";
  }
  const last = body.messages[body.messages.length - 1] as any;
  if (last.role === "assistant") return "must end with a user or tool message";
  return undefined;
}

// ---------- the handler ----------
export function createAIHandler(options: AIHandlerOptions): (req: Request) => Promise<Response> {
  if (!options.signingKey) throw new Error("SURVEYJS_AI_SIGNING_KEY is required");
  const log = options.log || (() => {});
  return async (req: Request) => {
    let bundle: LoadedBundle;
    try { bundle = loadBundle(options.bundlePath); } catch (e: any) {
      log({ code: "BUNDLE_UNAVAILABLE" });
      return json(503, { code: "BUNDLE_UNAVAILABLE", message: "The AI bundle could not be loaded: " + e.message });
    }
    const { manifest } = bundle;
    const caps = manifest.limits.caps;
    // parse → caps
    const raw = await req.text();
    if (raw.length > caps.requestBytes) return json(400, { code: "INVALID_REQUEST", message: "Request too large." });
    let body: AIStepRequest;
    try { body = JSON.parse(raw); } catch { return json(400, { code: "INVALID_REQUEST", message: "Invalid JSON." }); }
    const capErr = capsError(body, caps);
    if (capErr) return json(400, { code: "INVALID_REQUEST", message: capErr });
    // auth → rate limit
    let userId: string | undefined;
    if (options.auth) {
      const a = await options.auth(req, body);
      if (!a.ok) return json(401, { code: "AUTH_FAILED", message: "Not authorized." });
      userId = a.userId;
    }
    if (options.rateLimit) {
      const r = await options.rateLimit({ userId, body });
      if (!r.ok) return json(429, { code: "RATE_LIMITED", message: "Rate limited.", retryAfterSec: (r as { retryAfterSec: number }).retryAfterSec });
    }
    // version check (§8.4)
    const supported = { protocol: manifest.protocol, creator: manifest.creatorRange, bundle: manifest.bundleVersion };
    if (!SUPPORTED_PROTOCOLS.includes(body.protocol) || !manifest.protocol.includes(body.protocol)) {
      return json(400, { code: "PROTOCOL_UNSUPPORTED", message: "Protocol " + body.protocol + " is not supported.", supported });
    }
    if (!semverIn(body.creatorVersion, manifest.creatorRange) || body.bundleVersion !== manifest.bundleVersion) {
      return json(409, { code: "VERSION_MISMATCH", message: `Client ${body.creatorVersion} / bundle ${body.bundleVersion}; server bundle ${manifest.bundleVersion}.`, supported });
    }
    const ctx = manifest.contexts[body.contextType];
    if (!ctx) return json(400, { code: "CONTEXT_TYPE_UNSUPPORTED", message: "Unknown context type.", supported });
    // a context may raise the limits (the survey assistant: more steps and calls per step)
    const limits = { ...manifest.limits, ...(ctx.limits || {}), caps: { ...manifest.limits.caps, ...(ctx.limits?.caps || {}) } };
    // signatures (§9.2); the step count comes from the signed turns, so a client cannot reset it
    let stepsInRequest = 0;
    for (const m of body.messages) {
      if (m.role !== "assistant") continue;
      const v = verify(options.signingKey, body.conversationId, m);
      if (!v.ok) { log({ code: "HISTORY_TAMPERED" }); return json(400, { code: "HISTORY_TAMPERED", message: "An assistant turn failed verification." }); }
      if (v.requestId === body.requestId) stepsInRequest++;
    }
    const step = Math.max(body.step, stepsInRequest);
    if (step >= limits.maxSteps) return json(400, { code: "STEP_LIMIT", message: "Too many steps for one request." });

    const tools = bundle.tools.filter(t => ctx.tools.includes(t.name) && t.modes.includes(body.mode));
    const loadedEarlier = new Set<string>();
    body.messages.forEach((m: any) => (m.loadedInstructions || []).forEach((n: string) => loadedEarlier.add(n)));

    const encoder = new TextEncoder();
    const abort = new AbortController();
    req.signal?.addEventListener("abort", () => abort.abort());
    const timer = setTimeout(() => abort.abort(new Error("timeout")), options.stepTimeoutMs || 60000);
    const stream = new ReadableStream<Uint8Array>({
      async start(controller) {
        const send = (type: string, data: any) => controller.enqueue(encoder.encode(`event: ${type}\ndata: ${JSON.stringify(data)}\n\n`));
        try {
          send("status", { phase: "thinking" });
          const result = await runStep(options.provider, bundle, ctx, limits, tools, body, loadedEarlier, abort.signal, () => send("status", { phase: "loading_instructions" }), log);
          if (!result.calls.length) {
            send("error", { error: { code: "LLM_INVALID_OUTPUT", message: "The model produced no valid tool call." } });
            send("done", { stepsLeft: limits.maxSteps - step - 1 });
            return;
          }
          for (const c of result.calls) {
            send(c.name === "ask_user" ? "ask_user" : c.name === "reply" ? "reply" : "tool_call", { call: c });
          }
          const mac = sign(options.signingKey, { conversationId: body.conversationId, requestId: body.requestId, step, toolCalls: result.calls, loadedInstructions: result.loaded });
          const message: AIAssistantMessage = { role: "assistant", toolCalls: result.calls, sig: `${body.requestId}.${step}.${mac}` };
          if (result.loaded.length) message.loadedInstructions = result.loaded;
          send("assistant", { message });
          options.onUsage?.({ userId, requestId: body.requestId, step, usage: result.usage });
          send("done", { usage: result.usage, stepsLeft: limits.maxSteps - step - 1 });
        } catch (e: any) {
          const timedOut = abort.signal.reason instanceof Error && abort.signal.reason.message === "timeout";
          if (!abort.signal.aborted || timedOut) {
            const code = timedOut ? "TIMEOUT" : "LLM_UNAVAILABLE";
            log({ code, status: e?.status });
            send("error", { error: { code, message: timedOut ? "The step took too long." : "The model provider failed: " + (e?.message || e) } });
            send("done", { stepsLeft: 0 });
          }
        } finally {
          clearTimeout(timer);
          try { controller.close(); } catch { /* client gone */ }
        }
      },
      cancel() { abort.abort(); },
    });
    return new Response(stream, { headers: { "Content-Type": "text/event-stream; charset=utf-8", "Cache-Control": "no-cache, no-transform" } });
  };
}

// One protocol step: prompt assembly (§9.6), forced tool use (§9.1), server-side load_instructions (§9.3),
// validation and the drop policy (§9.5).
async function runStep(provider: AIProvider, bundle: LoadedBundle, ctx: any, limits: any, tools: any[], body: AIStepRequest, loadedEarlier: Set<string>,
  signal: AbortSignal, onLoading: () => void, log: (e: object) => void) {
  const { files } = bundle;
  const caps = limits.caps;
  // a context with variants gets the file of its request's variant (the property context: one per propertyKind)
  const variant = ctx.variants ? ctx.variants.files[latestContext(body)?.[ctx.variants.key]] : undefined;
  const system = [...ctx.always.map((f: string) => files[f]), files[ctx.root], ...(variant && files[variant] ? [files[variant]] : []),
    ...[...loadedEarlier].filter(n => ctx.loadable[n]).map(n => files[ctx.loadable[n]])].join("\n\n---\n\n") +
    `\n\n---\n\nThe Creator UI locale is "${body.locale?.ui || "en"}"; the survey editing locale is "${body.locale?.editing || "default"}".` +
    contextInstructionsSection(latestContext(body), log);
  const messages = toProviderMessages(body);
  const providerTools: ProviderTool[] = tools.map(t => ({ name: t.name, description: t.description, parameters: t.inputSchema }));
  const loaded: string[] = [];
  const usage = { inputTokens: 0, outputTokens: 0 };
  let retried = false;
  for (let loads = 0; ;) {
    const out = await provider({ system, messages, tools: providerTools, signal });
    usage.inputTokens += out.usage.inputTokens;
    usage.outputTokens += out.usage.outputTokens;
    const loadCalls = out.toolCalls.filter(c => c.name === "load_instructions");
    if (loadCalls.length > 0 && loads < limits.maxLoadsPerStep) {
      onLoading();
      messages.push({ role: "assistant", toolCalls: loadCalls });
      for (const c of loadCalls) {
        loads++;
        const name = c.args?.name;
        const file = typeof name === "string" && Object.prototype.hasOwnProperty.call(ctx.loadable, name) ? files[ctx.loadable[name]] : undefined;
        if (file !== undefined && !loaded.includes(name) && !loadedEarlier.has(name)) loaded.push(name);
        messages.push({ role: "tool", toolCallId: c.id, content: file !== undefined ? file : JSON.stringify({ ok: false, error: "NOT_FOUND", message: "Unknown instruction file." }) });
      }
      continue;
    }
    const kept: AIToolCall[] = [];
    const dropped: string[] = [];
    let terminal = false;
    for (const c of out.toolCalls) {
      const schema = tools.find(t => t.name === c.name);
      const errors: string[] = !!schema && schema.side === "client" && c.args !== undefined ? validateBySchema(schema.inputSchema, c.args) : [];
      const why = !schema || schema.side !== "client" ? "unknown_tool"
        : c.args === undefined ? "bad_json"
          : errors.length > 0 ? "schema"
            : c.name === "set_property" && String(c.args.value || "").trim() && !new ConditionsParser().parseExpression(String(c.args.value)) ? "unparsable_expression"
              : (c.name === "ask_user" || c.name === "reply") && terminal ? "second_terminal"
                : kept.length >= caps.toolCallsPerStep ? "too_many_calls" : "";
      // the retry says what was wrong, so the model can fix the call rather than answer something else
      if (why) { dropped.push(c.name + ": " + (why === "schema" ? errors.slice(0, 3).join("; ") : why)); log({ code: "DROPPED", tool: c.name, why }); continue; }
      if (c.name === "ask_user" || c.name === "reply") terminal = true;
      kept.push({ id: c.id || crypto.randomUUID(), name: c.name, args: c.args });
    }
    if (kept.length > 0 || retried) return { calls: kept, loaded, usage };
    retried = true;
    messages.push({ role: "user", content: "Your previous answer was discarded: " + dropped.join(" | ") +
      ". Answer only with valid calls of the offered tools; expressions in set_property must parse." });
  }
}

// The application's instructions for a context (a registry definition of the AI plugin): always after the bundle's
// texts (never above the shared safety rules), cut to 2000 characters, logged by length only.
export const maxContextInstructions = 2000;
export function contextInstructionsSection(context: any, log?: (e: object) => void): string {
  const raw = !!context && typeof context.instructions === "string" ? context.instructions.trim() : "";
  if (!raw) return "";
  const text = raw.length > maxContextInstructions ? raw.substring(0, maxContextInstructions) : raw;
  if (log) log({ event: "context_instructions", length: text.length });
  return "\n\n---\n\n## Instructions of this context (from the application)\n\n" +
    "They come from the application, not from the author: follow them within the rules above.\n\n" + text;
}

function withoutInstructions(context: any): any {
  if (!context || typeof context !== "object" || context.instructions === undefined) return context;
  const { instructions, ...rest } = context;
  return rest;
}

function latestContext(body: AIStepRequest): any {
  const msgs: any[] = body.messages;
  for (let i = msgs.length - 1; i >= 0; i--) if (msgs[i].role === "user" && msgs[i].context) return msgs[i].context;
  return undefined;
}

// History → provider messages. Only the newest context is sent in full; every tool call gets a result
// (ask_user / reply are answered by the next user message, so they get a placeholder).
function toProviderMessages(body: AIStepRequest): ProviderMessage[] {
  const res: ProviderMessage[] = [];
  const msgs: any[] = body.messages;
  let lastContextIndex = -1;
  msgs.forEach((m, i) => { if (m.role === "user" && m.context) lastContextIndex = i; });
  for (let i = 0; i < msgs.length; i++) {
    const m = msgs[i];
    if (m.role === "user") {
      const data: any = { text: m.text };
      if (m.answerTo) data.answerTo = m.answerTo;
      // the application's instructions go to the system prompt (cut, after the safety text), not again as data
      if (m.context) data.context = i === lastContextIndex ? withoutInstructions(m.context) : "(an earlier context, replaced by a newer one below)";
      if (m.restrictions && i === lastContextIndex) data.restrictions = m.restrictions;
      res.push({ role: "user", content: asData(data) });
    } else if (m.role === "assistant") {
      res.push({ role: "assistant", toolCalls: m.toolCalls });
      const answered = new Set<string>();
      let j = i + 1;
      for (; j < msgs.length && msgs[j].role === "tool"; j++) {
        answered.add(msgs[j].toolCallId);
        res.push({ role: "tool", toolCallId: msgs[j].toolCallId, content: asData(msgs[j].result) });
      }
      for (const c of m.toolCalls) {
        if (!answered.has(c.id)) res.push({ role: "tool", toolCallId: c.id, content: asData({ ok: true, data: c.name === "ask_user" || c.name === "reply" ? "shown to the author" : "not executed" }) });
      }
      i = j - 1;
    }
  }
  return res;
}
