import type { AIPromptEvent } from "survey-core/ai";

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
