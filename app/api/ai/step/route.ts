import { createAIHandler, type AIProvider } from "survey-ai-server";
import { createAnthropicProvider } from "survey-ai-server/providers/anthropic";
import { createMockProvider } from "survey-ai-server/providers/mock";
import { createOpenAIProvider } from "survey-ai-server/providers/openai";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// SURVEYJS_AI_PROVIDER: anthropic | openai | mock (default: anthropic with ANTHROPIC_API_KEY, else openai
// with OPENAI_API_KEY, else mock). SURVEYJS_AI_REASONING_EFFORT: OpenAI reasoning models only (gpt-5.x).
function createProvider(): { provider: AIProvider, name: string } {
  const env = process.env;
  const name = env.SURVEYJS_AI_PROVIDER || (env.ANTHROPIC_API_KEY ? "anthropic" : env.OPENAI_API_KEY ? "openai" : "mock");
  if (name === "anthropic") return { name, provider: createAnthropicProvider(env.SURVEYJS_AI_MODEL || "claude-opus-5-5") };
  if (name === "openai") return { name, provider: createOpenAIProvider(env.OPENAI_API_KEY || "", env.SURVEYJS_AI_MODEL || "gpt-4.1-mini", env.SURVEYJS_AI_REASONING_EFFORT || undefined) };
  return { name: "mock", provider: createMockProvider() };
}

const { provider, name } = createProvider();
console.log("[ai] provider:", name);

// The whole server side of the example: survey-ai-server's handler with one provider. The prompts are the package's;
// SURVEYJS_AI_BUNDLE_PATH points to an own bundle. Auth and rate-limit hooks would go here (see the package's README).
const handler = createAIHandler({
  provider,
  signingKey: process.env.SURVEYJS_AI_SIGNING_KEY || "",
  bundlePath: process.env.SURVEYJS_AI_BUNDLE_PATH || undefined,
  log: (e) => console.log("[ai]", JSON.stringify(e)),
  onUsage: ({ contextType, step, usage }) => console.log(`[ai] ${contextType} step ${step}: ${usage.inputTokens} in / ${usage.outputTokens} out`),
});

export async function POST(req: Request) {
  return handler(req);
}
