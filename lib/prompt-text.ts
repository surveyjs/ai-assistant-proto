import type { AIPrompt } from "survey-core/ai";

// The neutral prompt { system, messages, tools } as text, and the tool calls read back from a text answer: the parts
// both local variants are made of. Raw (raw-prompt.ts) puts them into one text for a chatbot; Chrome (chrome-prompt.ts)
// makes the built-in model's system prompt and prompt of them. Both read the answer with fromTextAnswer.

// one JSON code block fenced by a run of backticks longer than any inside it
function fenced(text: string, lang: string): string {
  const runs: Array<string> = text.match(/`+/g) || [];
  const longest = runs.reduce((max: number, r: string) => Math.max(max, r.length), 0);
  const fence = "`".repeat(Math.max(3, longest + 1));
  return fence + lang + "\n" + text + "\n" + fence;
}
export const json = (value: any): string => fenced(JSON.stringify(value, null, 2), "json");
// compact: JSON on one line, for a model with a small context window (Chrome's); a chatbot's prompt is pretty for its reader
const inline = (value: any): string => JSON.stringify(value);

export function instructionsText(prompt: AIPrompt): string {
  return ["<instructions>", prompt.system.trim(), "</instructions>"].join("\n");
}
export function toolsText(prompt: AIPrompt, compact: boolean = false): string {
  const parts: Array<string> = ["<tools>"];
  prompt.tools.forEach(t => {
    if (compact) parts.push("<tool name=\"" + t.name + "\">", t.description.trim(), "Arguments (JSON Schema): " + inline(t.parameters), "</tool>");
    else parts.push("<tool name=\"" + t.name + "\">", t.description.trim(), "", "Arguments (JSON Schema):", json(t.parameters), "</tool>");
  });
  parts.push("</tools>");
  return parts.join("\n");
}
export function conversationText(prompt: AIPrompt, compact: boolean = false): string {
  const parts: Array<string> = ["<conversation>"];
  prompt.messages.forEach(m => {
    if (m.role === "user") parts.push("<user>", m.content, "</user>");
    else if (m.role === "assistant") {
      const calls = { toolCalls: m.toolCalls.map(c => ({ id: c.id, name: c.name, args: c.args })) };
      parts.push("<assistant>", compact ? inline(calls) : json(calls), "</assistant>");
    }
    else parts.push("<tool_result id=\"" + m.toolCallId + "\">", m.content, "</tool_result>");
  });
  parts.push("</conversation>");
  return parts.join("\n");
}

export type TextToolCall = { id?: string, name: string, args: any };
export type TextAnswer = { toolCalls: Array<TextToolCall> } | { error: string };
export const noCallsText = "No tool calls found: paste the chatbot's JSON block ({\"toolCalls\": [...]}).";

// The calls of a text answer: its code blocks (the last first), the whole text, then the text from its first { or [
// to its last } or ]. Takes { toolCalls: [...] }, a bare array of calls or one call; a call's arguments may be args,
// arguments, input or parameters, an object or JSON text (the step core reads both); an id is optional
export function fromTextAnswer(text: string): TextAnswer {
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
function readCalls(value: any): Array<TextToolCall> | null {
  if (!value || typeof value !== "object") return null;
  const list: Array<any> = Array.isArray(value) ? value
    : Array.isArray(value.toolCalls) ? value.toolCalls
      : Array.isArray(value.tool_calls) ? value.tool_calls
        : [value];
  const calls = list.map(readCall);
  return calls.length > 0 && calls.every(c => !!c) ? calls : null;
}
function readCall(item: any): TextToolCall | null {
  if (!item || typeof item !== "object" || Array.isArray(item)) return null;
  // { function: { name, arguments } } as OpenAI writes a call
  const call = !!item.function && typeof item.function === "object" ? item.function : item;
  if (typeof call.name !== "string" || !call.name.trim()) return null;
  const args = [call.args, call.arguments, call.input, call.parameters].filter(a => a !== undefined)[0];
  const res: TextToolCall = { name: call.name.trim(), args: args !== undefined ? args : {} };
  const id = typeof item.id === "string" && !!item.id ? item.id : typeof call.id === "string" && !!call.id ? call.id : "";
  if (!!id) res.id = id;
  return res;
}
