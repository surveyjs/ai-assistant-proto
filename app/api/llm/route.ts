import { modelEndpointProvider } from "@/lib/provider";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const { provider, name } = modelEndpointProvider();

// The model endpoint of the local assembly: the browser builds the prompt (the plugin with prompts) and its onPrompt
// handler posts the neutral prompt { system, messages, tools } here (survey-ai-server's PROTOCOL.md §12); the answer
// is { toolCalls, usage? }. It is a proxy to the model (§11): a real application adds the user's authorization, a model
// fixed on the server, max_tokens, a body-size limit and a rate limit. This demo serves it in development only.
export async function POST(req: Request) {
  if (process.env.NODE_ENV === "production") return new Response("Not found", { status: 404 });
  let prompt: any;
  try { prompt = await req.json(); } catch { return Response.json({ error: "The body is not JSON." }, { status: 400 }); }
  if (!prompt || typeof prompt.system !== "string" || !Array.isArray(prompt.messages) || !Array.isArray(prompt.tools)) {
    return Response.json({ error: "The body is the neutral prompt { system, messages, tools }." }, { status: 400 });
  }
  try {
    const answer = await provider({ system: prompt.system, messages: prompt.messages, tools: prompt.tools, signal: req.signal });
    console.log(`[llm] ${name}: ${answer.toolCalls.map(c => c.name).join(", ") || "no calls"}`);
    return Response.json(answer);
  } catch (e: any) {
    return Response.json({ error: e && e.message ? e.message : String(e) }, { status: 502 });
  }
}
