export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// The server assembly: survey-ai-server's container builds the prompts, calls the model and signs the turns
// (compose.yaml; survey-ai-server's README, "Run in a container"). This route is the application's backend in front of
// it: the browser keeps serviceUrl "/api/ai", and the container is reached on 127.0.0.1 with the service token only.
// A real application authorizes the user and limits the rate here, then passes the user's id on; this demo has no
// users, so every step goes as "demo". Its own errors carry LLM_UNAVAILABLE, a code the chat knows: "not available
// right now" with Retry (an unknown code would ask the user to start over); the message says what to do.
const url = process.env.SURVEYJS_AI_URL || "http://127.0.0.1:8080/step";

export async function POST(req: Request) {
  const token = process.env.SURVEYJS_AI_SERVICE_TOKEN;
  if (!token) {
    console.error("[ai] SURVEYJS_AI_SERVICE_TOKEN is not set (.env.local)");
    return Response.json({ code: "LLM_UNAVAILABLE", message: "The AI server is not configured: set SURVEYJS_AI_SERVICE_TOKEN in .env.local." }, { status: 500 });
  }
  let upstream: Response;
  try {
    upstream = await fetch(url, {
      method: "POST",
      // the headers are the backend's own: a browser cannot set X-SurveyJS-AI-User
      headers: { "Content-Type": "application/json", Authorization: "Bearer " + token, "X-SurveyJS-AI-User": "demo" },
      body: await req.text(),
      // the browser stopping the request ends the step, with it the model call in the container
      signal: req.signal,
    });
  } catch (e: any) {
    if (req.signal.aborted) return new Response(null, { status: 499 });
    console.error("[ai] the AI server at " + url + " is not reachable:", e?.cause?.code || e?.message || e);
    return Response.json({ code: "LLM_UNAVAILABLE", message: "The AI server is not reachable: start it with npm run ai:up." }, { status: 502 });
  }
  return new Response(upstream.body, {
    status: upstream.status,
    headers: { "Content-Type": upstream.headers.get("Content-Type") || "application/json", "Cache-Control": "no-cache, no-transform" },
  });
}
