// Both prompt assemblies through the real page: the survey assistant and a Filter Control in Preview, once with the AI
// server building the prompts (/api/ai/step), once with the browser building them (?local=1: onPrompt -> /api/llm), and
// once with the browser translating them too (?local=1&raw=anthropic: survey-core/ai-adapters -> /api/llm-raw/anthropic);
// then the Prompt switch live and the plugin off and on in the local assembly.
// Usage: node scripts/ui-check-modes.mjs [--url http://localhost:3010] [--out screenshots/modes]
// The dev server must run with the mock provider (SURVEYJS_AI_PROVIDER=mock). Playwright comes from PLAYWRIGHT_PATH.
import { createRequire } from "node:module";
import fs from "node:fs";
import path from "node:path";

const require = createRequire(import.meta.url);
const { chromium } = require(process.env.PLAYWRIGHT_PATH || "C:/survey.js/LibAI2/survey-creator/node_modules/playwright");
const args = process.argv.slice(2);
const url = args.includes("--url") ? args[args.indexOf("--url") + 1] : "http://localhost:3010";
const out = args.includes("--out") ? args[args.indexOf("--out") + 1] : "screenshots/modes";
fs.mkdirSync(out, { recursive: true });

const filterSurvey = { elements: [{ type: "filter", name: "f1", fields: [
  { name: "country", fieldType: "dropdown", choices: [{ value: "de", text: "Germany" }, { value: "fr", text: "France" }] },
  { name: "age", fieldType: "text", inputType: "number" }] }] };
const results = [];
const check = (name, ok, detail) => { results.push(ok); console.log(`${ok ? "PASS" : "FAIL"}  ${name}${detail ? "  " + detail : ""}`); };

const browser = await chromium.launch();
async function open(mode) {
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  const state = { page, errors: [], calls: [] };
  page.on("pageerror", e => state.errors.push(e.message));
  page.on("request", r => { const p = new URL(r.url()).pathname; if (p === "/api/ai/step" || p.startsWith("/api/llm")) state.calls.push(p); });
  await page.goto(url + "/?ai=all&local=" + (mode === "server" ? "0" : "1") + "&raw=" + (mode === "raw" ? "anthropic" : ""));
  await page.evaluate(() => localStorage.clear());
  await page.reload();
  await page.waitForFunction(() => !!window.creator && !!window.aiPlugin && !!document.querySelector("[data-sv-drop-target-survey-element]"), null, { timeout: 120000 });
  return state;
}
async function askAssistant(page, text, question) {
  if (!(await page.$(".svc-ai-chat-panel .svc-ai-chat"))) await page.click(".svc-toolbar button[title^='AI Assistant']");
  await page.waitForSelector(".svc-ai-chat-panel .svc-ai-chat", { timeout: 10000 });
  await page.fill(".svc-ai-chat textarea", text);
  await page.keyboard.press("Enter");
  await page.waitForFunction(q => !!window.creator.survey.getQuestionByName(q), question, { timeout: 30000 }).catch(() => {});
  await page.waitForFunction(() => !document.querySelector(".svc-ai-chat__spinner"), null, { timeout: 30000 });
  return page.evaluate(q => !!window.creator.survey.getQuestionByName(q), question);
}
async function askPreviewFilter(page) {
  await page.evaluate(json => { window.creator.JSON = json; window.creator.makeNewViewActive("test"); }, filterSurvey);
  await page.waitForFunction(() => { const t = window.creator.getPlugin("test"); return !!t && !!t.model && !!t.model.survey && !!t.model.survey.getQuestionByName("f1"); }, null, { timeout: 20000 });
  return page.evaluate(() => new Promise(resolve => window.creator.getPlugin("test").model.survey.getQuestionByName("f1").createAIRequest().generate("age above 18", resolve)));
}
const onlyTo = (calls, p) => calls.length > 0 && calls.every(c => c === p);

for (const mode of ["server", "local", "raw"]) {
  const local = mode !== "server";
  const { page, errors, calls } = await open(mode);
  const expected = mode === "raw" ? "/api/llm-raw/anthropic" : local ? "/api/llm" : "/api/ai/step";
  check(`${mode}: the plugin's assembly`, await page.evaluate(() => window.aiPlugin.isLocal) === local);
  check(`${mode}: the survey assistant added email`, await askAssistant(page, "add an e-mail question after age", "email"));
  await page.screenshot({ path: path.join(out, `${mode}-1-survey-assistant.png`) });
  const res = await askPreviewFilter(page);
  await page.screenshot({ path: path.join(out, `${mode}-2-preview-filter.png`) });
  const c = (res.conditions || [])[0];
  check(`${mode}: the Preview's Filter Control`, res.status === "answer" && !!c && c.field === "age" && c.operator === "greater" && c.value === 18,
    JSON.stringify(res.conditions || res.error || res.status));
  check(`${mode}: every request went to ${expected}`, onlyTo(calls, expected), calls.join(" "));
  if (mode === "local") {
    // the plugin off and on: the new plugin keeps the local assembly
    await page.click("[data-preset=toggle]");
    await page.waitForFunction(() => !window.aiPlugin, null, { timeout: 10000 });
    await page.click("[data-preset=toggle]");
    await page.waitForFunction(() => !!window.aiPlugin && !window.aiPlugin.isDisposed, null, { timeout: 10000 });
    check("local: the plugin off and on keeps the local assembly", await page.evaluate(() => window.aiPlugin.isLocal));
  }
  check(`${mode}: no page errors`, errors.length === 0, errors.join(" | "));
  await page.close();
}
// raw: an endpoint status the adapter cannot read (its own 401, with a body that is not the model API's) is an error at
// once - not a text answer that the core asks again
{
  const { page, errors, calls } = await open("raw");
  await page.route("**/api/llm-raw/anthropic", r => r.fulfill({ status: 401, contentType: "application/json", body: JSON.stringify({ title: "Unauthorized", status: 401 }) }));
  calls.length = 0;
  const res = await askPreviewFilter(page);
  check("raw 401: the Filter Control gets the endpoint's status", res.status === "error" && String(res.error).includes("The model endpoint answered 401"), JSON.stringify(res));
  check("raw 401: one request, no retry", calls.length === 1, calls.join(" "));
  check("raw 401: no page errors", errors.length === 0, errors.join(" | "));
  await page.close();
}
// the Prompt switch without a reload: server -> local, the next request goes to /api/llm
{
  const { page, errors, calls } = await open("server");
  await page.click("[data-mode=local]");
  await page.waitForFunction(() => window.aiPlugin.isLocal, null, { timeout: 10000 });
  calls.length = 0;
  check("switch: the survey assistant after Server -> Local", await askAssistant(page, "add an e-mail question after age", "email"));
  check("switch: the request went to /api/llm", onlyTo(calls, "/api/llm"), calls.join(" "));
  check("switch: the URL says local=1", new URL(page.url()).searchParams.get("local") === "1");
  check("switch: no page errors", errors.length === 0, errors.join(" | "));
  await page.close();
}
// Local -> Server in a conversation that has a turn: the turns built in the browser are not signed, so the next
// request must still succeed and go to the AI server
{
  const { page, errors, calls } = await open("local");
  check("switch back: the survey assistant in the local assembly", await askAssistant(page, "add an e-mail question after age", "email"));
  await page.click("[data-mode=server]");
  await page.waitForFunction(() => !window.aiPlugin.isLocal, null, { timeout: 10000 });
  calls.length = 0;
  await page.fill(".svc-ai-chat textarea", "make income and householdIncome required");
  await page.keyboard.press("Enter");
  await page.waitForFunction(() => !!window.creator.survey.getQuestionByName("income").isRequired, null, { timeout: 30000 }).catch(() => {});
  await page.waitForFunction(() => !document.querySelector(".svc-ai-chat__spinner"), null, { timeout: 30000 });
  await page.screenshot({ path: path.join(out, "switch-back-server.png") });
  check("switch back: the next request after Local -> Server succeeds", await page.evaluate(() => !!window.creator.survey.getQuestionByName("income").isRequired));
  check("switch back: it went to /api/ai/step", onlyTo(calls, "/api/ai/step"), calls.join(" "));
  check("switch back: no page errors", errors.length === 0, errors.join(" | "));
  await page.close();
}
await browser.close();
const passed = results.filter(Boolean).length;
console.log(`\n${passed}/${results.length} checks passed`);
process.exit(passed === results.length ? 0 : 1);
