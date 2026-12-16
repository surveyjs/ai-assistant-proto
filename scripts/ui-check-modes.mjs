// Both prompt assemblies through the real page: the survey assistant and a Filter Control in Preview, once with the AI
// server building the prompts (/api/ai/step), once with the browser building them (?local=1: onPrompt -> /api/llm), and
// once with the browser showing them as text for a chatbot (?local=1&raw=1: the dialog; this script plays the chatbot -
// the mock model behind /api/llm answers from Node, and its calls are pasted back as a chatbot writes them); then the
// raw dialog's own cases, the Prompt switch live and the plugin off and on in the local assembly.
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
  await page.goto(url + "/?ai=all&local=" + (mode === "server" ? "0" : "1") + "&raw=" + (mode === "raw" ? "1" : "0"));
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

// The raw variant's chatbot: the first waiting prompt goes to the mock model behind /api/llm from Node (the page sends
// nothing), and its calls are pasted into the dialog as a chatbot writes them - prose around one JSON block
async function answerAsChatbot(page) {
  const waiting = await page.evaluate(() => window.rawPrompts.length > 0 ? { id: window.rawPrompts[0].id, prompt: window.rawPrompts[0].prompt } : null);
  if (!waiting) return false;
  await page.waitForSelector(`[data-raw-prompt="${waiting.id}"]`, { timeout: 5000 });
  const res = await fetch(url + "/api/llm", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(waiting.prompt) });
  const answer = await res.json();
  const calls = (answer.toolCalls || []).map(c => ({ name: c.name, args: c.args }));
  await page.fill(`[data-raw-prompt="${waiting.id}"] [data-raw-answer]`, "Sure, here are the calls:\n\n```json\n" + JSON.stringify({ toolCalls: calls }, null, 2) + "\n```\n\nLet me know if you need anything else.");
  await page.click(`[data-raw-prompt="${waiting.id}"] [data-raw-send]`);
  return true;
}
// runs action while answering every prompt it brings; rounds: the prompts answered (one per model call)
async function withChatbot(page, action) {
  let done = false;
  let rounds = 0;
  const result = action().finally(() => { done = true; });
  while (!done) {
    const shown = await page.waitForSelector("[data-raw-prompt]", { timeout: 300 }).then(() => true, () => false);
    if (shown && !done && await answerAsChatbot(page)) rounds++;
  }
  return { result: await result, rounds };
}

for (const mode of ["server", "local", "raw"]) {
  const local = mode !== "server";
  const raw = mode === "raw";
  const { page, errors, calls } = await open(mode);
  const expected = local ? "/api/llm" : "/api/ai/step";
  const run = action => raw ? withChatbot(page, action) : action().then(result => ({ result, rounds: 0 }));
  check(`${mode}: the plugin's assembly`, await page.evaluate(() => window.aiPlugin.isLocal) === local);
  const survey = await run(() => askAssistant(page, "add an e-mail question after age", "email"));
  check(`${mode}: the survey assistant added email`, survey.result);
  await page.screenshot({ path: path.join(out, `${mode}-1-survey-assistant.png`) });
  const filter = await run(() => askPreviewFilter(page));
  const res = filter.result;
  await page.screenshot({ path: path.join(out, `${mode}-2-preview-filter.png`) });
  const c = (res.conditions || [])[0];
  check(`${mode}: the Preview's Filter Control`, res.status === "answer" && !!c && c.field === "age" && c.operator === "greater" && c.value === 18,
    JSON.stringify(res.conditions || res.error || res.status));
  if (raw) {
    // every model call was a prompt in the dialog, and the page itself called no model and no AI server
    check("raw: the chatbot answered every model call", survey.rounds > 0 && filter.rounds > 0, `survey ${survey.rounds}, filter ${filter.rounds}`);
    check("raw: the page sent no request to a model or the AI server", calls.length === 0, calls.join(" "));
    check("raw: no prompt is left waiting", await page.evaluate(() => window.rawPrompts.length === 0 && !document.querySelector("[data-raw-prompt]")));
  } else {
    check(`${mode}: every request went to ${expected}`, onlyTo(calls, expected), calls.join(" "));
  }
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
// raw: the dialog's text, an answer with no calls (it stays, Send is off) and Cancel (an error the Filter Control gets
// at once - no retry, no request)
{
  const { page, errors, calls } = await open("raw");
  const pending = askPreviewFilter(page);
  await page.waitForSelector("[data-raw-prompt]", { timeout: 20000 });
  const text = await page.inputValue("[data-raw-text]");
  check("raw dialog: the text has the instructions, the filter's tool and the request",
    text.includes("<instructions>") && text.includes("<tool name=\"propose_filter\">") && text.includes("age above 18") && text.includes("<answer_format>"));
  check("raw dialog: Send is off before an answer", await page.isDisabled("[data-raw-send]"));
  await page.fill("[data-raw-answer]", "Sorry, I can't help with that.");
  check("raw dialog: an answer with no calls says why and keeps Send off",
    await page.isDisabled("[data-raw-send]") && ((await page.textContent("[data-raw-error]")) || "").includes("No tool calls found"));
  await page.screenshot({ path: path.join(out, "raw-0-dialog.png") });
  check("raw dialog: the prompt still waits", await page.evaluate(() => window.rawPrompts.length === 1));
  await page.click("[data-raw-cancel]");
  const res = await pending;
  check("raw cancel: the Filter Control gets the error", res.status === "error" && String(res.error).includes("cancelled"), JSON.stringify(res));
  check("raw cancel: the dialog closed, nothing waits", await page.evaluate(() => window.rawPrompts.length === 0 && !document.querySelector("[data-raw-prompt]")));
  check("raw cancel: no request, no retry", calls.length === 0, calls.join(" "));
  check("raw cancel: no page errors", errors.length === 0, errors.join(" | "));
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
  // Local -> Raw: the next prompt waits in the dialog instead of going to /api/llm
  await page.click("[data-mode=raw]");
  check("switch: the URL says raw=1", new URL(page.url()).searchParams.get("raw") === "1");
  calls.length = 0;
  const filter = await withChatbot(page, () => askPreviewFilter(page));
  check("switch: after Local -> Raw the chatbot answers", filter.result.status === "answer" && filter.rounds > 0 && calls.length === 0,
    `${filter.result.status}, rounds ${filter.rounds}, ${calls.join(" ")}`);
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
