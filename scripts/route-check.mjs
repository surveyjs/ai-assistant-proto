// The route /api/ai/step in front of the AI server's container, called in this process against a stand-in container
// (node:http): what it forwards, the stream it passes back, and the errors the chat can read (PROTOCOL.md §7: a code
// the creator's chat knows - LLM_UNAVAILABLE gives "not available right now" with Retry). No Next, no Docker: Node
// strips the types of app/api/ai/step/route.ts itself.
// Usage: node scripts/route-check.mjs
import http from "node:http";

const results = [];
const check = (name, ok, detail) => { results.push(ok); console.log(`${ok ? "PASS" : "FAIL"}  ${name}${!ok && detail ? "  " + detail : ""}`); };

// the stand-in container: Bearer good-token, an SSE answer of two events; any other token 401
const seen = [];
const container = http.createServer((req, res) => {
  let body = "";
  req.on("data", c => { body += c; });
  req.on("end", () => {
    seen.push({ path: req.url, headers: req.headers, body });
    if (req.headers.authorization !== "Bearer good-token") {
      res.writeHead(401, { "Content-Type": "application/json" });
      return res.end(JSON.stringify({ code: "AUTH_FAILED", message: "Not authorized." }));
    }
    res.writeHead(200, { "Content-Type": "text/event-stream; charset=utf-8" });
    res.write("event: tool_calls\ndata: {}\n\n");
    setTimeout(() => res.end("event: done\ndata: {}\n\n"), 20);
  });
});
await new Promise(r => container.listen(0, "127.0.0.1", r));
process.env.SURVEYJS_AI_URL = `http://127.0.0.1:${container.address().port}/step`;
const { POST } = await import("../app/api/ai/step/route.ts");
const step = () => POST(new Request("http://localhost/api/ai/step", { method: "POST", headers: { "Content-Type": "application/json", Authorization: "Bearer from-the-browser" }, body: "{\"step\":0}" }));

process.env.SURVEYJS_AI_SERVICE_TOKEN = "good-token";
{
  const res = await step();
  const text = await res.text();
  const got = seen[seen.length - 1];
  check("forward: the step goes to the container's /step with its body", got.path === "/step" && got.body === "{\"step\":0}");
  check("forward: the service token, not the browser's header, and the user", got.headers.authorization === "Bearer good-token" && got.headers["x-surveyjs-ai-user"] === "demo");
  check("stream: the container's events come back as they are", res.status === 200 && text.includes("event: tool_calls") && text.includes("event: done"), text);
  check("stream: its content type, not cached", (res.headers.get("content-type") || "").startsWith("text/event-stream") && res.headers.get("cache-control") === "no-cache, no-transform");
}
process.env.SURVEYJS_AI_SERVICE_TOKEN = "wrong-token";
{
  const res = await step();
  const body = await res.json();
  check("refused: the container's 401 and its code come back", res.status === 401 && body.code === "AUTH_FAILED", JSON.stringify(body));
}
delete process.env.SURVEYJS_AI_SERVICE_TOKEN;
{
  const before = seen.length;
  const res = await step();
  const body = await res.json();
  check("no token: an error the chat reads as unavailable, nothing sent", res.status === 500 && body.code === "LLM_UNAVAILABLE" && /SURVEYJS_AI_SERVICE_TOKEN/.test(body.message) && seen.length === before, JSON.stringify(body));
}
process.env.SURVEYJS_AI_SERVICE_TOKEN = "good-token";
await new Promise(r => container.close(r));
{
  const res = await step();
  const body = await res.json();
  check("container down: unavailable (the chat offers Retry), with the way to start it", res.status === 502 && body.code === "LLM_UNAVAILABLE" && /ai:up/.test(body.message), JSON.stringify(body));
}

const passed = results.filter(Boolean).length;
console.log(`\n${passed}/${results.length} checks passed`);
// exitCode, not exit(): an exit while fetch's sockets close trips libuv on Windows
process.exitCode = passed === results.length ? 0 : 1;
