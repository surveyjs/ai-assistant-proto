// The prompt assemblies through the real page: the survey assistant and a Filter Control in Preview, once with the AI
// server building the prompts (/api/ai/step -> the survey-ai-server container), once with the browser building them for
// Chrome's built-in model (?prompt=chrome: onPrompt -> LanguageModel; headless Chromium has no model, so this script puts a
// stand-in LanguageModel into the page whose answers come from survey-ai-server's mock model in Node), and once with
// the browser showing them as text for a chatbot (?prompt=raw: the dialog; this script plays the chatbot with the
// same mock and pastes its calls back as a chatbot writes them); then the raw dialog's own cases, Chrome's download,
// window and absence, the Prompt switch live and the plugin off and on in the local assembly.
// Usage: node scripts/ui-check-modes.mjs [--url http://localhost:3010] [--out screenshots/modes]
// The container must run the mock provider (SURVEYJS_AI_PROVIDER=mock in .env.local). Playwright comes from
// PLAYWRIGHT_PATH.
import { createRequire } from "node:module";
import fs from "node:fs";
import path from "node:path";
import { createMockProvider } from "survey-ai-server/providers/mock";

const require = createRequire(import.meta.url);
const { chromium } = require(process.env.PLAYWRIGHT_PATH || "C:/survey.js/LibAI2/survey-creator/node_modules/playwright");
const args = process.argv.slice(2);
const url = args.includes("--url") ? args[args.indexOf("--url") + 1] : "http://localhost:3010";
const out = args.includes("--out") ? args[args.indexOf("--out") + 1] : "screenshots/modes";
fs.mkdirSync(out, { recursive: true });
const mockModel = createMockProvider();
const answerOf = async prompt => {
  const answer = await mockModel({ system: prompt.system, messages: prompt.messages, tools: prompt.tools });
  return (answer.toolCalls || []).map(c => ({ name: c.name, args: c.args }));
};

const filterSurvey = { elements: [{ type: "filter", name: "f1", fields: [
  { name: "country", fieldType: "dropdown", choices: [{ value: "de", text: "Germany" }, { value: "fr", text: "France" }] },
  { name: "age", fieldType: "text", inputType: "number" }] }] };
const results = [];
const check = (name, ok, detail) => { results.push(ok); console.log(`${ok ? "PASS" : "FAIL"}  ${name}${detail ? "  " + detail : ""}`); };

// The stand-in of Chrome's LanguageModel (cfg null: none, as in a browser without the Prompt API): a token is 4
// characters; prompt() answers with the mock model's calls for the neutral prompt the page's onPrompt last saw
function installLanguageModel(cfg) {
  // Chromium 148 has the API itself (with no model to use here): a browser without it has none
  if (!cfg) { delete window.LanguageModel; return; }
  const count = text => Math.ceil(String(text).length / 4);
  let status = cfg.status || "available";
  window.chromeCalls = 0;
  class Session {
    constructor(system) { this.system = system; this.contextWindow = cfg.window; this.contextUsage = count(system); }
    async clone() { return new Session(this.system); }
    async measureContextUsage(text) { return count(text); }
    async prompt() {
      window.chromeCalls++;
      return JSON.stringify({ toolCalls: await window.mockAnswer(window.lastNeutralPrompt) });
    }
    destroy() {}
  }
  window.LanguageModel = {
    async availability() { return status; },
    async create(options = {}) {
      if (!!options.monitor) {
        const target = new EventTarget();
        options.monitor(target);
        for (const loaded of [0, 0.5, 1]) {
          await new Promise(r => setTimeout(r, 300));
          target.dispatchEvent(Object.assign(new Event("downloadprogress"), { loaded }));
        }
        status = "available";
      }
      const system = ((options.initialPrompts || [])[0] || {}).content || "";
      if (count(system) > cfg.window) {
        throw Object.assign(new DOMException("The prompt is too large.", "QuotaExceededError"), { requested: count(system), contextWindow: cfg.window });
      }
      return new Session(system);
    },
  };
}

const browser = await chromium.launch();
async function open(mode, model = { window: 1000000 }) {
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  const state = { page, errors: [], calls: [], chrome: [] };
  page.on("pageerror", e => state.errors.push(e.message));
  page.on("request", r => { const p = new URL(r.url()).pathname; if (p.startsWith("/api/")) state.calls.push(p); });
  page.on("console", m => { if (m.text().startsWith("[chrome]")) state.chrome.push(m.text()); });
  await page.exposeFunction("mockAnswer", answerOf);
  await page.addInitScript(installLanguageModel, model);
  await page.goto(url + "/?ai=all&prompt=" + mode);
  await page.evaluate(() => localStorage.clear());
  await page.reload();
  await page.waitForFunction(() => !!window.creator && !!window.aiPlugin && !!document.querySelector("[data-sv-drop-target-survey-element]"), null, { timeout: 120000 });
  await recordPrompts(page);
  return state;
}
// the stand-in model answers the neutral prompt: the page's onPrompt keeps the last one (the plugin's own handler
// goes first and reaches the model later, after its awaits)
const recordPrompts = page => page.evaluate(() => window.aiPlugin.onPrompt.add((_, o) => { window.lastNeutralPrompt = o.prompt; }));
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
const chromeCalls = page => page.evaluate(() => window.chromeCalls || 0);

// The raw variant's chatbot: the first waiting prompt goes to the mock model in Node (the page sends nothing), and its
// calls are pasted into the dialog as a chatbot writes them - prose around one JSON block
async function answerAsChatbot(page) {
  const waiting = await page.evaluate(() => window.rawPrompts.length > 0 ? { id: window.rawPrompts[0].id, prompt: window.rawPrompts[0].prompt } : null);
  if (!waiting) return false;
  await page.waitForSelector(`[data-raw-prompt="${waiting.id}"]`, { timeout: 5000 });
  const calls = await answerOf(waiting.prompt);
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

for (const mode of ["server", "chrome", "raw"]) {
  const local = mode !== "server";
  const raw = mode === "raw";
  const { page, errors, calls, chrome } = await open(mode);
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
  } else if (mode === "chrome") {
    // the built-in model answered every model call, and the page called no AI server
    check("chrome: the built-in model answered", await chromeCalls(page) > 0 && chrome.length > 0, chrome.join(" | "));
    check("chrome: the page sent no request to a model or the AI server", calls.length === 0, calls.join(" "));
    // the stand-in counts 4 characters a token: the sizes of the prompts, for the README's Chrome section
    console.log("      " + [...new Set(chrome.map(l => l.replace(/^\[chrome\] /, "").replace(/ \/ \d+ tokens$/, "")))].join(", ") + " (~4 characters a token)");
    // the plugin off and on: the new plugin keeps the local assembly
    await page.click("[data-preset=toggle]");
    await page.waitForFunction(() => !window.aiPlugin, null, { timeout: 10000 });
    await page.click("[data-preset=toggle]");
    await page.waitForFunction(() => !!window.aiPlugin && !window.aiPlugin.isDisposed, null, { timeout: 10000 });
    check("chrome: the plugin off and on keeps the local assembly", await page.evaluate(() => window.aiPlugin.isLocal));
  } else {
    check("server: every request went to /api/ai/step", onlyTo(calls, "/api/ai/step"), calls.join(" "));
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
// Chrome: a prompt larger than the model's context window is an error the user sees, and nothing goes anywhere
{
  const { page, errors, calls } = await open("chrome", { window: 2000 });
  await askAssistant(page, "add an e-mail question after age", "email");
  // the chat shows its own text for a failed model call; the reason is in the Prompt bar
  const said = await page.textContent("[data-chrome-error]").catch(() => "");
  await page.screenshot({ path: path.join(out, "chrome-3-too-large.png") });
  check("chrome window: the Prompt bar says the prompt is too large", (said || "").includes("the built-in model takes 2000"), said);
  check("chrome window: the chat shows an error", await page.evaluate(() => !!document.querySelector(".svc-ai-chat-panel").textContent.match(/not available/)));
  check("chrome window: the model got nothing, the AI server nothing", await chromeCalls(page) === 0 && calls.length === 0, calls.join(" "));
  check("chrome window: no page errors", errors.length === 0, errors.join(" | "));
  await page.close();
}
// Chrome: no Prompt API - Chrome cannot be chosen and says why
{
  const { page, errors } = await open("server", null);
  await page.waitForSelector("[data-mode=chrome][disabled]", { timeout: 10000 });
  const title = await page.getAttribute("[data-mode=chrome]", "title");
  check("chrome absent: the button is off and says why", (title || "").includes("no built-in model"), title);
  check("chrome absent: no page errors", errors.length === 0, errors.join(" | "));
  await page.close();
}
// Chrome: a model to download - the click starts the download, the button shows its progress, then the model answers
{
  const { page, errors, calls } = await open("server", { window: 1000000, status: "downloadable" });
  await page.click("[data-mode=chrome]");
  await page.waitForFunction(() => /Chrome \d+%/.test(document.querySelector("[data-mode=chrome]").textContent), null, { timeout: 5000 })
    .then(() => check("chrome download: the button shows the progress", true), () => check("chrome download: the button shows the progress", false));
  await page.waitForFunction(() => document.querySelector("[data-mode=chrome]").textContent === "Chrome", null, { timeout: 10000 });
  await page.waitForFunction(() => window.aiPlugin.isLocal, null, { timeout: 10000 });
  calls.length = 0;
  check("chrome download: then the survey assistant works", await askAssistant(page, "add an e-mail question after age", "email") && await chromeCalls(page) > 0 && calls.length === 0, calls.join(" "));
  check("chrome download: no page errors", errors.length === 0, errors.join(" | "));
  await page.close();
}
// the Prompt switch without a reload: server -> chrome, the next request goes to the built-in model
{
  const { page, errors, calls } = await open("server");
  const serverTokens = await page.evaluate(() => window.aiPlugin.contextTokens);
  await page.click("[data-mode=chrome]");
  await page.waitForFunction(() => window.aiPlugin.isLocal, null, { timeout: 10000 });
  // the built-in model's small window: each read of the survey assistant returns less
  const chromeTokens = await page.evaluate(() => window.aiPlugin.contextTokens);
  check("switch: the read budget follows the mode (Server 6000, Chrome 1500)", serverTokens === 6000 && chromeTokens === 1500, `${serverTokens} -> ${chromeTokens}`);
  calls.length = 0;
  check("switch: the survey assistant after Server -> Chrome", await askAssistant(page, "add an e-mail question after age", "email"));
  check("switch: the built-in model answered, no request went out", await chromeCalls(page) > 0 && calls.length === 0, calls.join(" "));
  check("switch: the URL says prompt=chrome", new URL(page.url()).searchParams.get("prompt") === "chrome");
  // Chrome -> Raw: the next prompt waits in the dialog instead of going to the built-in model
  await page.click("[data-mode=raw]");
  check("switch: the URL says prompt=raw", new URL(page.url()).searchParams.get("prompt") === "raw");
  await page.waitForFunction(() => window.aiPlugin.contextTokens === 6000, null, { timeout: 10000 }).catch(() => {});
  check("switch: Raw takes the default read budget", await page.evaluate(() => window.aiPlugin.contextTokens) === 6000);
  const before = await chromeCalls(page);
  const filter = await withChatbot(page, () => askPreviewFilter(page));
  check("switch: after Chrome -> Raw the chatbot answers", filter.result.status === "answer" && filter.rounds > 0 && calls.length === 0 && await chromeCalls(page) === before,
    `${filter.result.status}, rounds ${filter.rounds}, ${calls.join(" ")}`);
  check("switch: no page errors", errors.length === 0, errors.join(" | "));
  await page.close();
}
// Chrome -> Server in a conversation that has a turn: the turns built in the browser are not signed, so the next
// request must still succeed and go to the AI server
{
  const { page, errors, calls } = await open("chrome");
  check("switch back: the survey assistant in the local assembly", await askAssistant(page, "add an e-mail question after age", "email"));
  await page.click("[data-mode=server]");
  await page.waitForFunction(() => !window.aiPlugin.isLocal, null, { timeout: 10000 });
  calls.length = 0;
  await page.fill(".svc-ai-chat textarea", "make income and householdIncome required");
  await page.keyboard.press("Enter");
  await page.waitForFunction(() => !!window.creator.survey.getQuestionByName("income").isRequired, null, { timeout: 30000 }).catch(() => {});
  await page.waitForFunction(() => !document.querySelector(".svc-ai-chat__spinner"), null, { timeout: 30000 });
  await page.screenshot({ path: path.join(out, "switch-back-server.png") });
  check("switch back: the next request after Chrome -> Server succeeds", await page.evaluate(() => !!window.creator.survey.getQuestionByName("income").isRequired));
  check("switch back: it went to /api/ai/step", onlyTo(calls, "/api/ai/step"), calls.join(" "));
  check("switch back: no page errors", errors.length === 0, errors.join(" | "));
  await page.close();
}
await browser.close();
const passed = results.filter(Boolean).length;
console.log(`\n${passed}/${results.length} checks passed`);
process.exit(passed === results.length ? 0 : 1);
