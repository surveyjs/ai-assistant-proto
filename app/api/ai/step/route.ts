import { createAIHandler } from "survey-ai-server";
import { surveyCorePrompts } from "survey-core/ai/prompts";
import { creatorPrompts } from "survey-creator-core/ai/prompts";
import { createProvider } from "@/lib/provider";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const { provider, name } = createProvider(process.env.SURVEYJS_AI_PROVIDER);
console.log("[ai] provider:", name);

// The server assembly: survey-ai-server's handler builds the prompts from the libraries' bundles - the same ones the
// browser uses in the local assembly - and calls the model. Auth and rate-limit hooks would go here (the package's README).
const handler = createAIHandler({
  prompts: [surveyCorePrompts, creatorPrompts],
  provider,
  signingKey: process.env.SURVEYJS_AI_SIGNING_KEY || "",
  log: (e) => console.log("[ai]", JSON.stringify(e)),
  onUsage: ({ contextType, step, usage }) => console.log(`[ai] ${contextType} step ${step}: ${usage.inputTokens} in / ${usage.outputTokens} out`),
});

export async function POST(req: Request) {
  return handler(req);
}
