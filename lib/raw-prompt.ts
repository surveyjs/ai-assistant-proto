import type { AIPrompt, AIPromptEvent } from "survey-core/ai";
import { conversationText, fromTextAnswer, instructionsText, json, toolsText } from "./prompt-text.ts";

// The raw variant of the local assembly (Prompt: Raw, ?prompt=raw): no model endpoint and no key. The browser shows the
// prompt it built as text, a person copies it into any chatbot (a new chat each time: the text is the whole prompt) and
// pastes the chatbot's answer back; the JSON calls found in it go to onPrompt's callback, and the step core checks them
// as it checks a model's (a wrong call gets its retry - one more prompt to copy). One message of the author can take
// several model calls: instructions to load, a retry, the next step after the client ran the calls.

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

// The neutral prompt as one text for a chatbot
export function toTextPrompt(prompt: AIPrompt): string {
  return [intro, "", instructionsText(prompt), "", toolsText(prompt), "", conversationText(prompt), "", "<answer_format>", answerFormat, "</answer_format>"].join("\n");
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
