import type { AIPrompt, AIPromptCallbackAnswer, AIPromptEvent } from "survey-core/ai";
import { conversationText, fromTextAnswer, instructionsText, toolsText } from "./prompt-text.ts";

// The Chrome variant of the local assembly (Prompt: Chrome, ?prompt=chrome): the browser built the prompt, and Chrome's
// built-in model answers it - the Prompt API's LanguageModel, Gemini Nano on the device (desktop Chrome 148+, the
// hardware of developer.chrome.com/docs/ai/prompt-api): no model endpoint, no key, nothing leaves the device. The
// Prompt API's own tool use is not stable, so the tools are text in the system prompt and the answer is JSON held to a
// schema (responseConstraint), whose calls go to onPrompt's callback; the step core checks them as it checks any
// model's. A prompt larger than the session's context window is an error the user sees: Server takes any size.

// The part of the Prompt API used here. The context window was inputQuota / inputUsage / measureInputUsage() before
// contextWindow / contextUsage / measureContextUsage(): both names are read.
type ChromeAvailability = "unavailable" | "downloadable" | "downloading" | "available";
type ChromePromptOptions = { responseConstraint?: object, omitResponseConstraintInput?: boolean, signal?: AbortSignal };
interface ChromeSession {
  contextWindow?: number;
  contextUsage?: number;
  measureContextUsage?(input: string, options?: ChromePromptOptions): Promise<number>;
  inputQuota?: number;
  inputUsage?: number;
  measureInputUsage?(input: string, options?: ChromePromptOptions): Promise<number>;
  prompt(input: string, options?: ChromePromptOptions): Promise<string>;
  clone?(options?: { signal?: AbortSignal }): Promise<ChromeSession>;
  destroy(): void;
}
interface ChromeLanguageModel {
  availability(options?: object): Promise<ChromeAvailability>;
  create(options?: object): Promise<ChromeSession>;
}
export type ChromeModelStatus = ChromeAvailability | "absent";

export const absentText = "This browser has no built-in model (Chrome's Prompt API, desktop Chrome 148 or later): use Server or Raw.";
export const unavailableText = "Chrome's built-in model is unavailable on this device (its hardware or free disk space): use Server or Raw.";
const notReadyText = "Chrome's built-in model is not downloaded yet: choose Chrome in the Prompt bar to download it.";
const tooLargeText = (tokens: number, windowSize: number): string =>
  `The prompt takes ${tokens} tokens; the built-in model takes ${windowSize}. Use Server for this request.`;

// The survey assistant reads the survey with tools, each result within the plugin's contextTokens: with the built-in
// model a read returns at most this many tokens (the AI server's models take the default, 6000)
export const chromeContextTokens = 1500;

const languageModel = (): ChromeLanguageModel | undefined => (globalThis as any).LanguageModel;
// the same options for availability() and create(): the prompts of the bundles are English
const languages = { expectedInputs: [{ type: "text", languages: ["en"] }], expectedOutputs: [{ type: "text", languages: ["en"] }] };

export async function chromeModelStatus(): Promise<ChromeModelStatus> {
  const api = languageModel();
  if (!api) return "absent";
  try {
    return await api.availability(languages);
  } catch {
    return "unavailable";
  }
}

// Downloads the model: create() needs the user's activation for it, so a click calls this (the Prompt bar's Chrome)
export async function prepareChromeModel(onProgress: (loaded: number) => void): Promise<void> {
  const api = languageModel();
  if (!api) throw new Error(absentText);
  const session = await api.create({
    ...languages,
    monitor: (m: EventTarget) => m.addEventListener("downloadprogress", (e: any) => onProgress(e.loaded)),
  });
  session.destroy();
}

const intro = "You are the model behind an application's AI assistant. Follow the instructions and act only through the tools below.";
const answerFormat = "Answer with your next turn only: a JSON object {\"toolCalls\": [{\"name\": \"<tool name>\", \"args\": {...}}]} " +
  "with one or more calls of the tools above. The args of a call match its tool's JSON Schema.";

// The neutral prompt for the built-in model: the instructions and the tools are the session's system prompt (the same
// for every step of a request), the conversation is the prompt; their JSON on one line, for the small context window.
// schema holds each call to its tool's arguments; looseSchema, for a Chrome that cannot take it, only to the tools' names.
export function toChromePrompt(prompt: AIPrompt): { system: string, text: string, schema: object, looseSchema: object } {
  const calls = (items: object): object => ({
    type: "object", properties: { toolCalls: { type: "array", minItems: 1, items } }, required: ["toolCalls"], additionalProperties: false,
  });
  return {
    system: [intro, "", instructionsText(prompt), "", toolsText(prompt, true), "", answerFormat].join("\n"),
    text: conversationText(prompt, true),
    schema: calls({
      anyOf: prompt.tools.map(t => ({
        type: "object", properties: { name: { const: t.name }, args: t.parameters }, required: ["name", "args"], additionalProperties: false,
      })),
    }),
    looseSchema: calls({
      type: "object", properties: { name: { type: "string", enum: prompt.tools.map(t => t.name) }, args: { type: "object" } },
      required: ["name", "args"], additionalProperties: false,
    }),
  };
}

// One session per system prompt, kept: each call clones it, so the model reads the instructions and the tools once
// for all the steps of a request. Destroying a session aborts its clones, so a base another system prompt replaces
// (a Filter Control in Preview while the survey assistant works) is destroyed only when its last clone is done.
interface BaseSession { api: ChromeLanguageModel, system: string, session: Promise<ChromeSession>, users: number, retired: boolean }
let base: BaseSession | undefined;
const destroyBase = (entry: BaseSession): void => { entry.session.then(s => s.destroy(), () => undefined); };
function retire(entry: BaseSession): void {
  if (entry.retired) return;
  entry.retired = true;
  if (base === entry) base = undefined;
  if (entry.users === 0) destroyBase(entry);
}
function release(entry: BaseSession): void {
  entry.users--;
  if (entry.retired && entry.users === 0) destroyBase(entry);
}
function acquire(api: ChromeLanguageModel, system: string): BaseSession {
  if (!base || base.api !== api || base.system !== system) {
    if (!!base) retire(base);
    base = { api, system, session: api.create({ ...languages, initialPrompts: [{ role: "system", content: system }] }), users: 0, retired: false };
  }
  base.users++;
  return base;
}
// the call's session (a clone of the base, or one of its own when the base cannot give one) and how to free it
async function openSession(api: ChromeLanguageModel, system: string, signal: AbortSignal): Promise<{ session: ChromeSession, close: () => void }> {
  const entry = acquire(api, system);
  try {
    const shared = await entry.session;
    if (typeof shared.clone === "function") {
      const clone = await shared.clone({ signal });
      return { session: clone, close: () => { clone.destroy(); release(entry); } };
    }
    release(entry);
  } catch (e) {
    release(entry);
    if (signal.aborted) throw e;
    // a base Chrome would not create or clone is not used again
    retire(entry);
  }
  const own = await api.create({ ...languages, initialPrompts: [{ role: "system", content: system }], signal });
  return { session: own, close: () => own.destroy() };
}

// The reason of the last call's error for the Prompt bar ("" after an answer): the chat panel shows its own text for
// a failed model call, not the application's
let reportListener: ((error: string) => void) | undefined;
export function onChromeReport(listener: ((error: string) => void) | undefined): void {
  reportListener = listener;
}

// onPrompt of the Chrome variant. A stop (signal) ends the call with no callback.
export async function sendPromptToChromeModel(options: AIPromptEvent): Promise<void> {
  const signal = options.signal;
  const done = (answer: AIPromptCallbackAnswer): void => {
    if (signal.aborted) return;
    reportListener?.("error" in answer ? answer.error : "");
    options.callback(answer);
  };
  if (signal.aborted) return;
  const api = languageModel();
  if (!api) return done({ error: absentText });
  let opened: { session: ChromeSession, close: () => void } | undefined;
  try {
    const status = await api.availability(languages);
    if (status === "unavailable") return done({ error: unavailableText });
    if (status !== "available") return done({ error: notReadyText });
    const prompt = toChromePrompt(options.prompt);
    opened = await openSession(api, prompt.system, signal);
    const session = opened.session;
    const windowSize = session.contextWindow ?? session.inputQuota;
    const used = session.contextUsage ?? session.inputUsage ?? 0;
    const measure = session.measureContextUsage || session.measureInputUsage;
    // the schema is not sent as text: the tools are in the system prompt already
    const ask = async (schema: object): Promise<string | AIPromptCallbackAnswer> => {
      const constraint: ChromePromptOptions = { responseConstraint: schema, omitResponseConstraintInput: true };
      if (windowSize !== undefined && !!measure) {
        const tokens = used + await measure.call(session, prompt.text, constraint);
        console.log(`[chrome] ${options.contextType}: ${tokens} / ${windowSize} tokens`);
        if (tokens > windowSize) return { error: tooLargeText(tokens, windowSize) };
      }
      return session.prompt(prompt.text, { ...constraint, signal });
    };
    let answer: string | AIPromptCallbackAnswer;
    try {
      answer = await ask(prompt.schema);
    } catch (e: any) {
      if (e?.name !== "NotSupportedError") throw e;
      answer = await ask(prompt.looseSchema);
    }
    if (typeof answer !== "string") return done(answer);
    const calls = fromTextAnswer(answer);
    // an answer with no calls is not an error: the core asks once more (PROTOCOL.md §12)
    done("error" in calls ? { toolCalls: [] } : calls);
  } catch (e: any) {
    // the caller's stop only: an AbortError of its own (a session Chrome ended) is a failure the user sees
    if (signal.aborted) return;
    if (e?.name === "QuotaExceededError" && typeof e.requested === "number") return done({ error: tooLargeText(e.requested, e.contextWindow ?? e.quota) });
    done({ error: "Chrome's built-in model failed: " + (e?.message || String(e)) });
  } finally {
    opened?.close();
  }
}
