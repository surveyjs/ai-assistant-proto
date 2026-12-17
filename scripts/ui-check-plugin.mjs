// P8: drives the AI plugin's options, events and contexts in Chromium through the real page and saves numbered
// screenshots. Usage: node scripts/ui-check-plugin.mjs [--url http://localhost:3010] [--out screenshots/plugin]
// The AI server container must run the mock provider (SURVEYJS_AI_PROVIDER=mock in .env.local).
import { createRequire } from "node:module";
import fs from "node:fs";
import path from "node:path";

const require = createRequire(import.meta.url);
const { chromium } = require(process.env.PLAYWRIGHT_PATH || "C:/survey.js/LibAI2/survey-creator/node_modules/playwright");
const args = process.argv.slice(2);
const url = args.includes("--url") ? args[args.indexOf("--url") + 1] : "http://localhost:3010";
const out = args.includes("--out") ? args[args.indexOf("--out") + 1] : "screenshots/plugin";
fs.mkdirSync(out, { recursive: true });

const T = { toolbar: "AI Assistant: build and change the survey", element: "AI Assistant: this element", property: "Edit with AI", logicRow: "Edit this item with AI" };
const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 1600, height: 950 } });
const errors = [];
const results = [];
let shotNo = 0;
page.on("pageerror", e => errors.push(e.message));
const shot = async (name) => { shotNo++; const n = String(shotNo).padStart(2, "0") + "-" + name; await page.screenshot({ path: path.join(out, n + ".png") }); console.log("saved", n); };
const check = (name, ok, detail) => { results.push({ name, ok, detail }); console.log((ok ? "PASS " : "FAIL ") + name + (detail !== undefined ? " - " + JSON.stringify(detail) : "")); };

async function open(preset) {
  await page.goto(url + "/?ai=" + preset);
  await page.evaluate(() => localStorage.removeItem("ai-assistant-proto-survey"));
  await page.reload();
  await page.waitForFunction(() => !!window.creator && !!document.querySelector("[data-sv-drop-target-survey-element]"), null, { timeout: 120000 });
  await page.waitForTimeout(800);
}
// a visible button with this title (inside an optional container selector)
const visibleButton = (title, within) => page.evaluate(([t, w]) => {
  const root = w ? document.querySelector(w) : document;
  if (!root) return false;
  return Array.from(root.querySelectorAll(`[title="${t}"]`)).some(b => b.offsetParent !== null);
}, [title, within]);
async function selectElement(name) {
  await page.evaluate((n) => { const c = window.creator; c.makeNewViewActive("designer"); c.selectElement(n === "page1" ? c.survey.pages[0] : c.survey.getQuestionByName(n)); }, name);
  await page.waitForTimeout(700);
}
const adornerOf = (name) => name === "page1" ? ".svc-page__content--selected" : `[data-sv-drop-target-survey-element="${name}"]`;
// focuses a property editor and marks the "Edit with AI" button next to it (data-ai-target)
async function propertyButton(questionName, propertyName) {
  await page.evaluate(([q, p]) => { const c = window.creator; c.makeNewViewActive("designer"); c.selectElement(c.survey.getQuestionByName(q), p, true); }, [questionName, propertyName]);
  await page.waitForTimeout(900);
  return page.evaluate(([title, prop]) => {
    document.querySelectorAll("[data-ai-target]").forEach(e => e.removeAttribute("data-ai-target"));
    // the property-grid question of this property: its title holds the title actions
    const pg = window.creator.getPlugin("designer").propertyGrid;
    const pq = pg && pg.survey ? pg.survey.getQuestionByName(prop) : undefined;
    const titleNode = pq ? document.getElementById("pg-" + pq.id + "_ariaTitle") : null;
    if (!titleNode) return "no editor";
    const btn = Array.from(titleNode.querySelectorAll(`button[title="${title}"]`)).filter(b => b.offsetParent !== null)[0];
    if (btn) { btn.setAttribute("data-ai-target", "1"); return true; }
    return false;
  }, [T.property, propertyName]);
}
async function logicRowButton() {
  await page.evaluate(() => window.creator.makeNewViewActive("logic"));
  await page.waitForTimeout(1000);
  const res = await visibleButton(T.logicRow);
  return res;
}
async function waitIdle() {
  await page.waitForSelector(".svc-ai-chat__status [role=status]");
  await page.waitForFunction(() => !document.querySelector(".svc-ai-chat__spinner"), null, { timeout: 30000 });
  await page.waitForTimeout(400);
}
async function send(text) {
  await page.fill(".svc-ai-chat textarea", text);
  await page.keyboard.press("Enter");
  await waitIdle();
}
const chatText = () => page.evaluate(() => document.querySelector(".svc-ai-chat-panel")?.textContent || "");
const lastBubble = () => page.evaluate(() => { const b = document.querySelectorAll(".svc-ai-chat__bubble--assistant, .svc-ai-chat__bubble--error"); return b.length ? b[b.length - 1].textContent : ""; });

// 1. the presets of the setup bar: [toolbar, dropdown adorner, text adorner, choices title action, Logic row]
const expected = {
  all: [true, true, true, true, true],
  survey: [true, false, false, false, false],
  designer: [true, true, true, true, false],
  choices: [true, true, false, true, true],
};
for (const preset of Object.keys(expected)) {
  await open(preset);
  const toolbar = await visibleButton(T.toolbar);
  await selectElement("country");
  const dropdown = await visibleButton(T.element, adornerOf("country"));
  await shot("preset-" + preset + "-dropdown");
  await selectElement("age");
  const text = await visibleButton(T.element, adornerOf("age"));
  const choices = await propertyButton("country", "choices");
  const logic = await logicRowButton();
  const toolbarOnLogic = await visibleButton(T.toolbar);
  await shot("preset-" + preset + "-logic");
  const got = [toolbar, dropdown, text, choices, logic];
  check(`preset ${preset}: toolbar, dropdown adorner, text adorner, choices action, logic row`, JSON.stringify(got) === JSON.stringify(expected[preset]), got);
  if (preset === "designer") check("preset designer: no toolbar button on the Logic tab", toolbarOnLogic === false, toolbarOnLogic);
  if (preset === "all") check("preset all: toolbar button on the Logic tab", toolbarOnLogic === true, toolbarOnLogic);
}

// 1b. the setup bar's buttons switch the options live on one page (no reload): choices -> all resets elements
await open("all");
await page.click('[data-preset="choices"]');
await page.waitForTimeout(600);
await selectElement("age");
const textInChoices = await visibleButton(T.element, adornerOf("age"));
await selectElement("country");
const dropdownInChoices = await visibleButton(T.element, adornerOf("country"));
await page.click('[data-preset="survey"]');
await page.waitForTimeout(600);
await selectElement("country");
const dropdownInSurvey = await visibleButton(T.element, adornerOf("country"));
await page.click('[data-preset="all"]');
await page.waitForTimeout(600);
await selectElement("age");
const textInAll = await visibleButton(T.element, adornerOf("age"));
await shot("live-presets");
const live = [textInChoices, dropdownInChoices, dropdownInSurvey, textInAll];
check("setup bar live: choices (text no, dropdown yes) -> survey (dropdown no) -> all (text yes)", JSON.stringify(live) === "[false,true,false,true]", live);
check("setup bar live: the URL keeps the preset", (await page.evaluate(() => location.search)) === "?ai=all");

// 2. the events
await open("all");
const reqErr = await propertyButton("age", "requiredErrorText");
check("onContextButtonShowing: no AI button on requiredErrorText (its editor is there)", reqErr === false, reqErr);
check("onContextButtonShowing: AI button on title", (await propertyButton("age", "title")) === true);
await shot("event-title-button");
// a page conversation (opened through the panel: the page adorner's button sits among the questions' ones)
await selectElement("page1");
await page.evaluate(() => { window.aiPlugin.panel.openElement(window.creator.survey.pages[0]); return true; });
await page.waitForTimeout(600);
await shot("event-page-suggestion");
check("onChatOpening: the company suggestion on a page conversation", (await chatText()).includes("Add our standard consent question to this page"));
await page.evaluate(() => window.creator.makeNewViewActive("designer"));
await page.click(`[title="${T.toolbar}"]`);
await page.waitForTimeout(400);
await page.evaluate(() => { window.aiPlugin.panel.startSurveyConversation(); return true; });
await page.waitForTimeout(400);
await send("remove comments");
await shot("event-survey-remove-refused");
check("onChatOpening: the survey assistant may not remove on the designer tab", /not allowed/i.test(await lastBubble()) &&
  (await page.evaluate(() => !!window.creator.survey.getQuestionByName("comments"))), await lastBubble());

// 3. the custom context property:sliderRange
await page.evaluate(() => {
  const c = window.creator;
  const q = c.survey.pages[0].addNewQuestion("slider", "budget");
  q.title = "Budget"; q.min = 0; q.max = 10; q.step = 1;
});
const sliderBtn = await propertyButton("budget", "max");
check("sliderRange: AI button on the slider's max", sliderBtn);
if (sliderBtn) {
  await page.click("[data-ai-target]");
  await page.waitForTimeout(600);
  await shot("slider-suggestions");
  check("sliderRange: its suggestions", (await chatText()).includes("0 to 100 by 5"));
  await send("0 to 100 by 5");
  await shot("slider-proposal");
  const hasCard = await page.evaluate(() => !!document.querySelector(".svc-ai-chat__card .svc-ai-chat__button--primary"));
  check("sliderRange: a proposal card", hasCard);
  if (hasCard) {
    await page.click(".svc-ai-chat__card .svc-ai-chat__button--primary");
    await page.waitForTimeout(600);
    await shot("slider-accepted");
    const v = await page.evaluate(() => { const q = window.creator.survey.getQuestionByName("budget"); return [q.min, q.max, q.step]; });
    check("sliderRange: Accept writes min, max, step", JSON.stringify(v) === "[0,100,5]", v);
    await page.evaluate(() => window.creator.undo());
    await page.waitForTimeout(400);
    const u = await page.evaluate(() => { const q = window.creator.survey.getQuestionByName("budget"); return [q.min, q.max, q.step]; });
    check("sliderRange: one Undo restores them", JSON.stringify(u) === "[0,10,1]", u);
  }
}

// 4. the modified element context: the totals suggestion on a matrixdynamic
await selectElement("expenses");
// the adorner's button when it is on screen; else the same conversation through the panel
const matrixBtn = await visibleButton(T.element, adornerOf("expenses"));
if (matrixBtn) {
  await page.evaluate(([w, t]) => { Array.from(document.querySelectorAll(`${w} [title="${t}"]`)).find(b => b.offsetParent !== null).click(); return true; }, [adornerOf("expenses"), T.element]);
}
else await page.evaluate(() => { window.aiPlugin.panel.openElement(window.creator.survey.getQuestionByName("expenses")); return true; });
await page.waitForTimeout(600);
await shot("matrix-totals-suggestion");
check("modified element context: \"Add a totals row\" on a matrixdynamic", (await chatText()).includes("Add a totals row"));

// 5. plugin off: no AI markup; on again: it works
await page.click('[data-preset="toggle"]');
await page.waitForTimeout(800);
await selectElement("country");
const choicesOff = await propertyButton("country", "choices");
const aiNodes = await page.evaluate(() => document.querySelectorAll('[class*="svc-ai-"]').length);
const aiButtons = await page.evaluate((t) => Array.from(document.querySelectorAll("[title]")).filter(b => Object.values(t).includes(b.getAttribute("title"))).length, T);
await shot("plugin-off");
check("plugin off: no AI markup ([class*=\"svc-ai-\"]) and no AI button", aiNodes === 0 && aiButtons === 0 && !choicesOff, { aiNodes, aiButtons, choicesOff });
check("plugin off: the plugin is gone", await page.evaluate(() => !window.creator.getPlugin("ai", false) && !window.aiPlugin));
await page.click('[data-preset="toggle"]');
await page.waitForTimeout(800);
await page.evaluate(() => window.creator.makeNewViewActive("designer"));
await page.waitForTimeout(300);
check("plugin on again: toolbar button", await visibleButton(T.toolbar));
await page.click(`[title="${T.toolbar}"]`);
await page.waitForTimeout(600);
await shot("plugin-on-again");
check("plugin on again: the panel opens", await page.evaluate(() => !!document.querySelector(".svc-ai-chat-panel")));

check("no page errors", errors.length === 0, errors.slice(0, 3));
const passed = results.filter(r => r.ok).length;
console.log(`\n${passed}/${results.length} checks passed`);
await browser.close();
process.exit(passed === results.length ? 0 : 1);
