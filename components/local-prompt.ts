import type { AIPrompt, AIPromptEvent } from "survey-core/ai";
import {
  fromAnthropicResponse, fromOpenAIChatResponse, fromOpenAIResponsesResponse, toAnthropicRequest, toOpenAIChatRequest, toOpenAIResponsesRequest,
} from "survey-core/ai/adapters";

// The local assembly's model call (onPrompt): the browser built the prompt; the neutral prompt { system, messages,
// tools } goes to this app's /api/llm, and the model's calls come back to the plugin (survey-ai-server's PROTOCOL.md §12)
export function sendPromptToModel(_: any, options: AIPromptEvent): void {
  fetch("/api/llm", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(options.prompt), signal: options.signal })
    .then(async res => {
      const answer = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(answer.error || "The model endpoint answered " + res.status);
      options.callback(answer);
    })
    .catch((e: Error) => {
      // a stopped request is the plugin's own: it has already settled the call
      if (e.name !== "AbortError") options.callback({ error: e.message });
    });
}

// The raw variant (Prompt: Raw, ?raw=<api>): the browser translates the prompt to the model API itself
// (survey-core/ai/adapters), and /api/llm-raw/<api> adds the key, the model and the limit - an endpoint with no
// translation code, in any language (survey-ai-server's PROTOCOL.md §12, "Ready-made adapters")
const rawAdapters: Record<string, { toRequest: (prompt: AIPrompt) => any, fromResponse: (raw: any) => any }> = {
  anthropic: { toRequest: toAnthropicRequest, fromResponse: fromAnthropicResponse },
  "openai-chat": { toRequest: toOpenAIChatRequest, fromResponse: fromOpenAIChatResponse },
  "openai-responses": { toRequest: toOpenAIResponsesRequest, fromResponse: fromOpenAIResponsesResponse },
};
export const rawAPIs = Object.keys(rawAdapters);
export function sendRawPromptToModel(api: string, options: AIPromptEvent): void {
  const adapter = rawAdapters[api];
  fetch("/api/llm-raw/" + api, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(adapter.toRequest(options.prompt)), signal: options.signal })
    // the API's answer as is - an error body too: the adapter reads either; a status it cannot read (the endpoint's own
    // 401 or 502) must not pass for a text answer, which the core would ask again
    .then(res => res.json().catch(() => ({})).then(raw => {
      const answer = adapter.fromResponse(raw);
      options.callback(!res.ok && !("error" in answer) ? { error: "The model endpoint answered " + res.status } : answer);
    }))
    .catch((e: Error) => {
      if (e.name !== "AbortError") options.callback({ error: e.message });
    });
}
