// The guards of the raw model endpoint (/api/llm-raw/<api>): a function tool passes, any other tool - one of the API's
// server tools (web search, code execution), paid apart - is refused with 400 before the model is called.
// Usage: node scripts/raw-check.mjs [--url http://localhost:3010]
// The dev server must run with the mock provider (SURVEYJS_AI_PROVIDER=mock).
const args = process.argv.slice(2);
const url = args.includes("--url") ? args[args.indexOf("--url") + 1] : "http://localhost:3010";
const results = [];
const check = (name, ok, detail) => { results.push(ok); console.log(`${ok ? "PASS" : "FAIL"}  ${name}${detail ? "  " + detail : ""}`); };

const schema = { type: "object", properties: { text: { type: "string" } } };
const cases = {
  anthropic: {
    body: tools => ({ system: "s", messages: [{ role: "user", content: [{ type: "text", text: "hi" }] }], tools, tool_choice: { type: "auto" } }),
    fn: [{ name: "reply", description: "d", input_schema: schema }, { type: "custom", name: "ask_user", description: "d", input_schema: schema }],
    server: [{ type: "web_search_20260318", name: "web_search" }],
  },
  "openai-chat": {
    body: tools => ({ messages: [{ role: "system", content: "s" }, { role: "user", content: "hi" }], tools, tool_choice: "required" }),
    fn: [{ type: "function", function: { name: "reply", description: "d", parameters: schema } }],
    server: [{ type: "web_search" }],
  },
  "openai-responses": {
    body: tools => ({ instructions: "s", input: [{ role: "user", content: "hi" }], tools, tool_choice: "required" }),
    fn: [{ type: "function", name: "reply", description: "d", parameters: schema, strict: false }],
    server: [{ type: "code_interpreter", container: { type: "auto" } }],
  },
};
const post = (api, body) => fetch(new URL("/api/llm-raw/" + api, url), { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });

for (const [api, c] of Object.entries(cases)) {
  const ok = await post(api, c.body(c.fn));
  check(`${api}: function tools pass`, ok.status === 200, String(ok.status));
  const refused = await post(api, c.body([...c.fn, ...c.server]));
  const text = await refused.text();
  check(`${api}: a server tool is refused with 400`, refused.status === 400 && text.includes("function tools"), refused.status + " " + text.slice(0, 120));
}
const passed = results.filter(Boolean).length;
console.log(`\n${passed}/${results.length} checks passed`);
process.exit(passed === results.length ? 0 : 1);
