import type { AIPrompt, AIPromptEvent } from "survey-core/ai";

// The raw variant of the local assembly (Prompt: Raw, ?raw=1): no model endpoint and no key. The browser shows the
// prompt it built as text, a person copies it into any chatbot (a new chat each time: the text is the whole prompt) and
// pastes the chatbot's answer back; the JSON calls found in it go to onPrompt's callback, and the step core checks them
// as it checks a model's (a wrong call gets its retry - one more prompt to copy). One message of the author can take
// several model calls: instructions to load, a retry, the next step after the client ran the calls.

// one JSON code block fenced by a run of backticks longer than any inside it
function fenced(text: string, lang: string): string {
  const runs: Array<string> = text.match(/`+/g) || [];
  const longest = runs.reduce((max: number, r: string) => Math.max(max, r.length), 0);
  const fence = "`".repeat(Math.max(3, longest + 1));
  return fence + lang + "\n" + text + "\n" + fence;
}
const json = (value: any): string => fenced(JSON.stringify(value, null, 2), "json");

const intro = "You are the model behind an application's AI assistant. The application cannot call you directly: a person " +
  "copies this text to you and pastes your answer back to it. Follow the instructions, act only through the tools and " +
  "answer in the format at the end.";
const answerFormat = [
  "Answer with your next turn only: one or more calls of the tools above, as one JSON code block and no other text:",
  "",
  json({ toolCalls: [{ name: "<tool name>", args: { "<argument>": "<value>" } }] }),
  "",
  "The args of a call must match its tool's JSON Schema. Always answer by calling one or more of the tools. Never answer with plain text.",
].join("\n");

// The parts of the neutral prompt { system, messages, tools } as text: the raw text below, and the Chrome variant's
// system prompt and conversation (chrome-prompt.ts)
export function instructionsText(prompt: AIPrompt): string {
  return ["<instructions>", prompt.system.trim(), "</instructions>"].join("\n");
}
export function toolsText(prompt: AIPrompt): string {
  const parts: Array<string> = ["<tools>"];
  prompt.tools.forEach(t => {
    parts.push("<tool name=\"" + t.name + "\">", t.description.trim(), "", "Arguments (JSON Schema):", json(t.parameters), "</tool>");
  });
  parts.push("</tools>");
  return parts.join("\n");
}
export function conversationText(prompt: AIPrompt): string {
  const parts: Array<string> = ["<conversation>"];
  prompt.messages.forEach(m => {
    if (m.role === "user") parts.push("<user>", m.content, "</user>");
    else if (m.role === "assistant") parts.push("<assistant>", json({ toolCalls: m.toolCalls.map(c => ({ id: c.id, name: c.name, args: c.args })) }), "</assistant>");
    else parts.push("<tool_result id=\"" + m.toolCallId + "\">", m.content, "</tool_result>");
  });
  parts.push("</conversation>");
  return parts.join("\n");
}

// The neutral prompt as one text for a chatbot
export function toTextPrompt(prompt: AIPrompt): string {
  return [intro, "", instructionsText(prompt), "", toolsText(prompt), "", conversationText(prompt), "", "<answer_format>", answerFormat, "</answer_format>"].join("\n");
}

export type RawToolCall = { id?: string, name: string, args: any };
export type RawAnswer = { toolCalls: Array<RawToolCall> } | { error: string };
export const noCallsText = "No tool calls found: paste the chatbot's JSON block ({\"toolCalls\": [...]}).";

// The calls of a chatbot's answer: its code blocks (the last first), the whole text, then the text from its first { or [
// to its last } or ]. Takes { toolCalls: [...] }, a bare array of calls or one call; a call's arguments may be args,
// arguments, input or parameters, an object or JSON text (the step core reads both); an id is optional
export function fromTextAnswer(text: string): RawAnswer {
  const source = (text || "").trim();
  if (!source) return { error: noCallsText };
  const candidates: Array<string> = [];
  const blocks = /(`{3,})[^\n`]*\n([\s\S]*?)\n?\1/g;
  let match: RegExpExecArray | null;
  while ((match = blocks.exec(source)) !== null) candidates.unshift(match[2]);
  candidates.push(source);
  const first = source.search(/[[{]/);
  const last = Math.max(source.lastIndexOf("}"), source.lastIndexOf("]"));
  if (first > -1 && last > first) candidates.push(source.substring(first, last + 1));
  for (const candidate of candidates) {
    const calls = readCalls(parseJSON(candidate));
    if (!!calls) return { toolCalls: calls };
  }
  return { error: noCallsText };
}
function parseJSON(text: string): any {
  try {
    return JSON.parse(text.trim());
  } catch {
    return undefined;
  }
}
function readCalls(value: any): Array<RawToolCall> | null {
  if (!value || typeof value !== "object") return null;
  const list: Array<any> = Array.isArray(value) ? value
    : Array.isArray(value.toolCalls) ? value.toolCalls
      : Array.isArray(value.tool_calls) ? value.tool_calls
        : [value];
  const calls = list.map(readCall);
  return calls.length > 0 && calls.every(c => !!c) ? calls : null;
}
function readCall(item: any): RawToolCall | null {
  if (!item || typeof item !== "object" || Array.isArray(item)) return null;
  // { function: { name, arguments } } as OpenAI writes a call
  const call = !!item.function && typeof item.function === "object" ? item.function : item;
  if (typeof call.name !== "string" || !call.name.trim()) return null;
  const args = [call.args, call.arguments, call.input, call.parameters].filter(a => a !== undefined)[0];
  const res: RawToolCall = { name: call.name.trim(), args: args !== undefined ? args : {} };
  const id = typeof item.id === "string" && !!item.id ? item.id : typeof call.id === "string" && !!call.id ? call.id : "";
  if (!!id) res.id = id;
  return res;
}

// The prompts waiting for a chatbot's answer (RawPromptDialog shows the first); window.rawPrompts in the page
export interface RawPromptRequest {
  id: number;
  contextType: string;
  prompt: AIPrompt;
  text: string;
  // the answer goes to the plugin: "" when it did, else why not (no calls found)
  answer(text: string): string;
  // the plugin gets an error the user sees
  cancel(): void;
}
export const cancelledText = "The raw prompt was cancelled.";
export const rawPrompts: Array<RawPromptRequest> = [];
let snapshot: ReadonlyArray<RawPromptRequest> = [];
const listeners: Array<() => void> = [];
let lastId = 0;
function changed(): void {
  snapshot = rawPrompts.slice();
  listeners.slice().forEach(l => l());
}
// useSyncExternalStore's pair
export function subscribeRawPrompts(listener: () => void): () => void {
  listeners.push(listener);
  return () => {
    const i = listeners.indexOf(listener);
    if (i > -1) listeners.splice(i, 1);
  };
}
export function rawPromptsSnapshot(): ReadonlyArray<RawPromptRequest> {
  return snapshot;
}

// onPrompt of the raw variant: the prompt waits for a chatbot's answer; a stop (signal) takes it away with no callback
export function sendPromptToChatbot(options: AIPromptEvent): void {
  if (options.signal.aborted) return;
  let settled = false;
  const settle = (): void => {
    settled = true;
    options.signal.removeEventListener("abort", onAbort);
    const i = rawPrompts.indexOf(request);
    if (i > -1) rawPrompts.splice(i, 1);
    changed();
  };
  const onAbort = (): void => {
    if (!settled) settle();
  };
  const request: RawPromptRequest = {
    id: ++lastId,
    contextType: options.contextType,
    prompt: options.prompt,
    text: toTextPrompt(options.prompt),
    answer: (text: string): string => {
      if (settled) return "";
      const parsed = fromTextAnswer(text);
      if ("error" in parsed) return parsed.error;
      settle();
      options.callback(parsed);
      return "";
    },
    cancel: (): void => {
      if (settled) return;
      settle();
      options.callback({ error: cancelledText });
    },
  };
  options.signal.addEventListener("abort", onAbort);
  rawPrompts.push(request);
  changed();
}
