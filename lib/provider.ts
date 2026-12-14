import type { AIProvider } from "survey-ai-server";
import { createAnthropicProvider } from "survey-ai-server/providers/anthropic";
import { createMockProvider } from "survey-ai-server/providers/mock";
import { createOpenAIProvider } from "survey-ai-server/providers/openai";

// The model of this demo (SURVEYJS_AI_PROVIDER): anthropic | openai | http | mock (default: anthropic with ANTHROPIC_API_KEY,
// else openai with OPENAI_API_KEY, else mock). The adapters are survey-ai-server's examples (its PROTOCOL.md §12).
// http: the neutral prompt to SURVEYJS_AI_MODEL_URL (survey-ai-server's README, "HTTP provider").
// SURVEYJS_AI_REASONING_EFFORT: OpenAI reasoning models only (gpt-5.x).
export function createProvider(choice: string | undefined): { provider: AIProvider, name: string } {
  const env = process.env;
  const name = choice || (env.ANTHROPIC_API_KEY ? "anthropic" : env.OPENAI_API_KEY ? "openai" : "mock");
  if (name === "anthropic") return { name, provider: createAnthropicProvider(env.SURVEYJS_AI_MODEL || "claude-opus-5-5") };
  if (name === "openai") return { name, provider: createOpenAIProvider(env.OPENAI_API_KEY || "", env.SURVEYJS_AI_MODEL || "gpt-4.1-mini", env.SURVEYJS_AI_REASONING_EFFORT || undefined) };
  if (name === "http") return { name, provider: createHttpProvider(env.SURVEYJS_AI_MODEL_URL || "", env.SURVEYJS_AI_MODEL_KEY || "") };
  return { name: "mock", provider: createMockProvider() };
}

// The model of /api/llm, the local assembly's endpoint. With SURVEYJS_AI_PROVIDER=http pointed at /api/llm, the AI
// server's model sits behind that endpoint, so its own model is SURVEYJS_AI_MODEL_PROVIDER - never http, or the
// endpoint would post its prompts to itself.
export function modelEndpointProvider(): { provider: AIProvider, name: string } {
  const env = process.env;
  const choice = env.SURVEYJS_AI_PROVIDER === "http" ? env.SURVEYJS_AI_MODEL_PROVIDER : env.SURVEYJS_AI_PROVIDER;
  return createProvider(choice === "http" ? undefined : choice);
}

// survey-ai-server's README, "HTTP provider": the neutral prompt to an endpoint of the application's own - the model
// call in another service or language - with a server-to-server key
function createHttpProvider(url: string, key: string): AIProvider {
  if (!url) throw new Error("SURVEYJS_AI_MODEL_URL is required for SURVEYJS_AI_PROVIDER=http");
  return async ({ system, messages, tools, signal }) => {
    const res = await fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json", ...(key ? { Authorization: "Bearer " + key } : {}) },
      body: JSON.stringify({ system, messages, tools }),
      signal,
    });
    if (!res.ok) throw new Error("The model endpoint answered " + res.status);
    const answer = await res.json();
    if (!answer || !Array.isArray(answer.toolCalls)) throw new Error("The model endpoint gave no toolCalls");
    return answer;
  };
}
