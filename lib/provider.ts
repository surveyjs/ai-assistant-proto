import type { AIProvider } from "survey-ai-server";
import { createAnthropicProvider } from "survey-ai-server/providers/anthropic";
import { createMockProvider } from "survey-ai-server/providers/mock";
import { createOpenAIProvider } from "survey-ai-server/providers/openai";

// The model of this demo (SURVEYJS_AI_PROVIDER): anthropic | openai | mock (default: anthropic with ANTHROPIC_API_KEY,
// else openai with OPENAI_API_KEY, else mock). The adapters are survey-ai-server's examples (its PROTOCOL.md §12).
// SURVEYJS_AI_REASONING_EFFORT: OpenAI reasoning models only (gpt-5.x).
export function createProvider(choice: string | undefined): { provider: AIProvider, name: string } {
  const env = process.env;
  const name = choice || (env.ANTHROPIC_API_KEY ? "anthropic" : env.OPENAI_API_KEY ? "openai" : "mock");
  if (name === "anthropic") return { name, provider: createAnthropicProvider(env.SURVEYJS_AI_MODEL || "claude-opus-5-5") };
  if (name === "openai") return { name, provider: createOpenAIProvider(env.OPENAI_API_KEY || "", env.SURVEYJS_AI_MODEL || "gpt-4.1-mini", env.SURVEYJS_AI_REASONING_EFFORT || undefined) };
  return { name: "mock", provider: createMockProvider() };
}
