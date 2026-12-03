import path from "node:path";
import { createAIHandler, type AIProvider } from "@/lib/ai-server/handler";
import { createOpenAIProvider } from "@/lib/ai-server/openai";
import { createAnthropicProvider } from "@/lib/ai-server/anthropic";
import { createMockProvider } from "@/lib/ai-server/mock";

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

// The whole server side of the example: the protocol handler with one provider. Auth and rate-limit
// hooks would go here (optional options of createAIHandler).
const handler = createAIHandler({
  provider,
  signingKey: process.env.SURVEYJS_AI_SIGNING_KEY || "",
  bundlePath: process.env.SURVEYJS_AI_BUNDLE_PATH || path.join(process.cwd(), "node_modules", "survey-creator-core", "ai", "bundle"),
  log: (e) => console.log("[ai]", JSON.stringify(e)),
  onUsage: ({ step, usage }) => console.log(`[ai] step ${step}: ${usage.inputTokens} in / ${usage.outputTokens} out`),
});

export async function POST(req: Request) {
  return handler(req);
}
