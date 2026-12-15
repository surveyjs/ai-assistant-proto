import Anthropic from "@anthropic-ai/sdk";
import { modelEndpointProvider } from "@/lib/provider";
import { answerAsAPI } from "@/lib/wire-mock";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// The raw model endpoint of the local assembly: the browser translates the prompt with survey-core/ai-adapters and posts
// the model API's own request here; this route adds what stays on the server - the key, the model, the token limit -
// and passes the API's answer back as is, whatever its status (survey-ai-server's PROTOCOL.md §12, "Ready-made
// adapters"). It takes only the fields an adapter gives: a body forwarded whole would let a browser choose the model,
// the limit and the API's paid server tools. Development only, like /api/llm.
const fields: Record<string, Array<string>> = {
  anthropic: ["system", "messages", "tools", "tool_choice"],
  "openai-chat": ["messages", "tools", "tool_choice"],
  "openai-responses": ["instructions", "input", "tools", "tool_choice"],
};
// a function tool of each API; any other tool is one of the API's server tools (web search, code execution), paid apart
const isFunctionTool: Record<string, (tool: any) => boolean> = {
  anthropic: tool => !tool?.type || tool.type === "custom",
  "openai-chat": tool => tool?.type === "function",
  "openai-responses": tool => tool?.type === "function",
};
const { provider, name } = modelEndpointProvider();

export async function POST(req: Request, { params }: { params: Promise<{ api: string }> }) {
  if (process.env.NODE_ENV === "production") return new Response("Not found", { status: 404 });
  const { api } = await params;
  if (!fields[api]) return Response.json({ error: { message: "Unknown model API: " + api } }, { status: 404 });
  let body: any;
  try { body = await req.json(); } catch { return Response.json({ error: { message: "The body is not JSON." } }, { status: 400 }); }
  const picked: any = {};
  fields[api].forEach(f => { if (!!body && body[f] !== undefined) picked[f] = body[f]; });
  const tools = Array.isArray(picked.tools) ? picked.tools : [];
  if (picked.tools !== undefined && (!Array.isArray(picked.tools) || !tools.every(isFunctionTool[api]))) {
    return Response.json({ error: { message: "The raw endpoint takes only function tools." } }, { status: 400 });
  }
  console.log(`[llm-raw] ${api} (${name}): ${Object.keys(picked).join(", ")}`);
  try {
    if (name === "mock") return Response.json(await answerAsAPI(api, picked, provider, req.signal));
    if (name === "anthropic" && api === "anthropic") return Response.json(await callAnthropic(picked, req.signal));
    if (name === "openai" && api !== "anthropic") return await callOpenAI(api, picked, req.signal);
    return Response.json({ error: { message: `This demo's model is ${name}: /api/llm-raw/${api} needs SURVEYJS_AI_PROVIDER=${api === "anthropic" ? "anthropic" : "openai"} or mock` } }, { status: 400 });
  } catch (e: any) {
    // an API error keeps its status and body; anything else is a gateway error
    return Response.json(e?.error || { error: { message: e?.message || String(e) } }, { status: e?.status || 502 });
  }
}

// the settings of survey-ai-server's example adapter: refusals are rerouted by the server to a fallback model
function callAnthropic(picked: any, signal: AbortSignal) {
  return new Anthropic().beta.messages.create({
    model: process.env.SURVEYJS_AI_MODEL || "claude-opus-5-5",
    max_tokens: 16000,
    betas: ["server-side-fallback-2026-07-01"],
    fallbacks: "default",
    output_config: { effort: "low" },
    ...picked,
  }, { signal });
}

async function callOpenAI(api: string, picked: any, signal: AbortSignal): Promise<Response> {
  const env = process.env;
  const responses = api === "openai-responses";
  const model = env.SURVEYJS_AI_MODEL || "gpt-4.1-mini";
  const body = responses
    ? { model, store: false, max_output_tokens: 16000, ...(env.SURVEYJS_AI_REASONING_EFFORT ? { reasoning: { effort: env.SURVEYJS_AI_REASONING_EFFORT } } : {}), ...picked }
    : { model, temperature: 0.2, max_completion_tokens: 16000, ...picked };
  const res = await fetch("https://api.openai.com/v1/" + (responses ? "responses" : "chat/completions"), {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: "Bearer " + (env.OPENAI_API_KEY || "") },
    body: JSON.stringify(body),
    signal,
  });
  return new Response(await res.text(), { status: res.status, headers: { "Content-Type": "application/json" } });
}
