// PROTO: drives the strong contexts in Chromium through their real AI buttons and saves screenshots.
// Usage: node scripts/ui-check-strong.mjs [--url http://localhost:3010] [--out screenshots/strong]
import { createRequire } from "node:module";
import fs from "node:fs";
import path from "node:path";

const require = createRequire(import.meta.url);
const { chromium } = require(process.env.PLAYWRIGHT_PATH || "C:/survey.js/LibAI2/survey-creator/node_modules/playwright");
const args = process.argv.slice(2);
const url = args.includes("--url") ? args[args.indexOf("--url") + 1] : "http://localhost:3010";
const out = args.includes("--out") ? args[args.indexOf("--out") + 1] : "screenshots/strong";
fs.mkdirSync(out, { recursive: true });

const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 1600, height: 950 } });
const errors = [];
const results = [];
page.on("pageerror", e => errors.push(e.message));
page.on("console", m => { if (m.type() === "error") errors.push(m.text()); });
const shot = async (name) => { await page.screenshot({ path: path.join(out, name + ".png") }); console.log("saved", name); };
const check = (name, ok, detail) => { results.push({ name, ok, detail }); console.log((ok ? "PASS " : "FAIL ") + name + (detail !== undefined ? " - " + JSON.stringify(detail) : "")); };

await page.goto(url);
await page.evaluate(() => localStorage.clear());
await page.reload();
await page.waitForFunction(() => !!window.creator && !!document.querySelector("[data-sv-drop-target-survey-element]"), null, { timeout: 120000 });
// questions the sample survey lacks: a postcode and a phone number
await page.evaluate(() => {
  const p = window.creator.survey.pages[0];
  if (!window.creator.survey.getQuestionByName("postcode")) { const q = p.addNewQuestion("text", "postcode"); q.title = "Postcode"; }
  if (!window.creator.survey.getQuestionByName("phone")) { const q = p.addNewQuestion("text", "phone"); q.title = "Phone"; q.inputType = "tel"; }
});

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
// selects the question, focuses the property editor and clicks its "Edit with AI" title action
async function openProperty(questionName, propertyName, buttonTitle = "Edit with AI") {
  await page.evaluate(([q, p]) => { const c = window.creator; c.selectElement(c.survey.getQuestionByName(q), p, true); }, [questionName, propertyName]);
  await page.waitForTimeout(900);
  const found = await page.evaluate((title) => {
    document.querySelectorAll("[data-ai-target]").forEach(e => e.removeAttribute("data-ai-target"));
    let el = document.activeElement;
    for (let i = 0; el && i < 15; i++, el = el.parentElement) {
      const btn = el.querySelector && el.querySelector(`button[title="${title}"]`);
      if (btn) { btn.setAttribute("data-ai-target", "1"); return true; }
    }
    return false;
  }, buttonTitle);
  if (!found) throw new Error("AI button not found for " + questionName + "." + propertyName);
  await page.click("[data-ai-target]");
  await page.waitForFunction(() => !!document.querySelector(".svc-ai-chat-panel .svc-ai-chat__chip") && !document.querySelector(".svc-ai-chat__bubble"), null, { timeout: 10000 });
  await page.waitForTimeout(300);
}
async function accept() {
  await page.click(".svc-ai-chat__card .svc-ai-chat__button--primary");
  await page.waitForTimeout(600);
}
const chipText = () => page.evaluate(() => document.querySelector(".svc-ai-chat__chip-text")?.textContent);
// the property-grid editor (or another node) that flashes after an AI write
const flashed = () => page.evaluate(() => Array.from(document.querySelectorAll(".svc-ai-flash")).map(n => n.getAttribute("data-name") || n.getAttribute("data-sv-drop-target-survey-element") || n.tagName.toLowerCase()));
const gridKeep = () => page.evaluate(() => { window.__aiGrid = window.creator.propertyGrid; });
const gridKept = () => page.evaluate(() => window.__aiGrid === window.creator.propertyGrid);
const q = (name, expr) => page.evaluate(([n, e]) => { const qq = window.creator.survey.getQuestionByName(n); return new Function("q", "return " + e)(qq); }, [name, expr]);

// 1. itemvalues: choices of country
await openProperty("country", "choices");
check("choices: chip", /country/.test(await chipText()), await chipText());
await shot("01-choices-empty");
await send('Add "Prefer not to say" at the end');
await shot("02-choices-proposal");
const before = await q("country", "q.choices.length");
await gridKeep();
await accept();
check("reveal choices: the grid is not rebuilt", await gridKept());
check("reveal choices: the Choices editor flashes", (await flashed()).includes("choices"), await flashed());
check("reveal choices: the category of Choices stays open", await page.evaluate(() => { const g = window.creator.propertyGrid; const cq = g.getQuestionByName("choices"); return !cq.parent.isPanel || cq.parent.isExpanded || g.currentPage === cq.page; }));
check("reveal choices: 'Show the change' on the applied card", await page.isVisible(".svc-ai-chat__applied button"));
check("choices: Accept adds one choice", (await q("country", "q.choices.length")) === before + 1, await q("country", "q.choices.map(c => c.value)"));
await shot("03-choices-accepted");

// 2. apply beyond: a request outside the property moves to the element conversation
await openProperty("country", "choices");
await send("and make it required");
await shot("04-apply-beyond-offer");
await page.click(".svc-ai-chat__bubble--assistant .svc-ai-chat__button--link");
await page.waitForTimeout(300);
await waitIdle();
check("apply beyond: element chat", /whole/.test(await chipText()), await chipText());
check("apply beyond: country required", await q("country", "q.isRequired"));
await shot("05-apply-beyond-element");

// 3. validators with test answers, auto-fixed after the tests fail ("demo retry")
await openProperty("postcode", "validators");
await send("Only Dutch postcodes like 1234 AB (demo retry)");
await shot("06-validators-proposal");
const samples = await page.evaluate(() => Array.from(document.querySelectorAll(".svc-ai-chat__sample")).map(e => e.className.indexOf("--ok") > -1));
check("validators: test answers shown and passing", samples.length > 0 && samples.every(Boolean), samples);
await accept();
check("validators: regex written", await q("postcode", "q.validators.length === 1 && q.validators[0].regex"));

// 4. mask
await openProperty("phone", "maskType");
await send("A US phone number");
await shot("07-mask-proposal");
await accept();
check("reveal mask: the grid mask editor shows the pattern", (await page.evaluate(() => window.creator.propertyGrid.getQuestionByName("maskSettings").contentPanel.getQuestionByName("pattern").value)) === "+1 (999) 999-9999");
await shot("07b-mask-revealed");
check("mask: pattern written", (await q("phone", "q.maskType + ' ' + q.maskSettings.pattern")) === "pattern +1 (999) 999-9999", await q("phone", "q.maskType + ' ' + q.maskSettings.pattern"));

// 5. text: translations of a title
await openProperty("comments", "title");
await send("Translate into German and French");
await shot("08-text-translate-proposal");
await accept();
check("text: German title", (await q("comments", "q.locTitle.getLocaleText('de')")) === "Sonst noch etwas?", await q("comments", "q.locTitle.getLocaleText('de')"));

// 6. text with piping, auto-fixed after an unknown placeholder
await openProperty("comments", "description");
await send("Greet the respondent by the answer to the name question (demo retry)");
await shot("09-text-piping-fixed");
await page.click(".svc-ai-chat__card .svc-ai-chat__button:not(.svc-ai-chat__button--primary)");

// 7. value: defaultValue - a link editor ("Set Default Answer") with the AI button next to it
await page.evaluate(() => { const c = window.creator; c.selectElement(c.survey.getQuestionByName("country"), "defaultValue", true); });
await page.waitForTimeout(900);
const linkAI = await page.evaluate(() => { const b = document.querySelector(".svc-question-link__extra-button[title=\"Edit with AI\"]"); if (b) b.setAttribute("data-ai-target2", "1"); return !!b; });
check("value: AI button next to the link editor", linkAI);
await page.click("[data-ai-target2]");
await page.waitForFunction(() => !!document.querySelector(".svc-ai-chat-panel .svc-ai-chat__chip") && !document.querySelector(".svc-ai-chat__bubble"), null, { timeout: 10000 });
check("value: chip", /Default/.test(await chipText()), await chipText());
await send("Select the first choice by default");
await shot("10-value-proposal");
await accept();
check("value: default set", !!(await q("country", "q.defaultValue")), await q("country", "q.defaultValue"));

// 8. columns
await openProperty("expenses", "columns");
await send("Add a total column");
await shot("11-columns-proposal");
await accept();
check("columns: total added", await q("expenses", "q.columns.some(c => c.name === 'total')"));

// 9. element: the question's adorner AI button
await page.evaluate(() => { const c = window.creator; c.selectElement(c.survey.getQuestionByName("income")); });
await page.waitForTimeout(700);
const elBtn = await page.evaluate(() => {
  const host = document.querySelector('[data-sv-drop-target-survey-element="income"]');
  const btn = host && host.querySelector('[title="AI Assistant: this element"]');
  if (btn) btn.setAttribute("data-ai-el", "1");
  return !!btn;
});
check("element: adorner AI button", elBtn);
await shot("11b-element-adorner");
const elVisible = await page.isVisible("[data-ai-el]");
console.log("NOTE element: adorner AI button visible on screen:", elVisible, "(the narrow adorner bar clips it next to the property grid and the AI panel)");
if (elBtn) {
  await page.evaluate(() => document.querySelector("[data-ai-el]").click());
  await page.waitForTimeout(400);
  await shot("12-element-empty");
  await send("Make it required and add a description");
  await shot("13-element-changes");
  const fl = await flashed();
  check("reveal element: the element and its changed properties flash", fl.includes("income") && fl.includes("isRequired") && fl.includes("description"), fl);
  check("element: income required + description", (await q("income", "q.isRequired && !!q.description")) === true);
  await send("make age required");
  await shot("14-element-outside-restricted");
  check("element: age stays optional", (await q("age", "q.isRequired")) === false);
  // the conversation follows the designer selection; going back restores the income conversation
  await page.evaluate(() => { const c = window.creator; c.selectElement(c.survey.getQuestionByName("age")); });
  await page.waitForTimeout(500);
  await shot("14a-follow-selection");
  check("follow: selecting age moves the conversation to age", /"age"/.test(await chipText()), await chipText());
  await page.evaluate(() => { const c = window.creator; c.selectElement(c.survey.getQuestionByName("income")); });
  await page.waitForTimeout(500);
  check("follow: back to income restores its conversation", /"income"/.test(await chipText()) && (await page.evaluate(() => document.querySelectorAll(".svc-ai-chat__bubble--user").length)) >= 2, await chipText());
}

// 9b. the toolbar's survey conversation offers "Only this question" for the selection
await page.evaluate(() => { const c = window.creator; c.getPlugin("ai").panel.startSurveyConversation(); c.selectElement(c.survey.getQuestionByName("householdIncome")); });
await page.waitForTimeout(500);
await shot("14b-survey-chip-focus");
const focusBtn = await page.isVisible(".svc-ai-chat__chip-focus");
check("survey chat: 'Only this question' on the chip", focusBtn);
if (focusBtn) {
  await page.click(".svc-ai-chat__chip-focus");
  await page.waitForTimeout(400);
  check("survey chat: chip focus opens the element conversation", /householdIncome.*whole/.test(await chipText()), await chipText());
  await shot("14c-element-from-chip");
}

// 10. logic tab: an item's AI button, and a new item with AI
await page.evaluate(() => { window.creator.makeNewViewActive("logic"); });
await page.waitForTimeout(1200);
const logicBtn = await page.evaluate(() => {
  const b = document.querySelector('[title="Edit this item with AI"]');
  if (b) b.setAttribute("data-ai-logic", "1");
  return !!b;
});
check("logic: row AI button", logicBtn);
if (logicBtn) {
  // the author has the item open
  await page.evaluate(() => { const l = window.creator.getPlugin("logic").model; l.matrixItems.visibleRows[0].showDetailPanel(); });
  await page.waitForTimeout(500);
  await page.evaluate(() => document.querySelector('[title="Edit this item with AI"]').setAttribute("data-ai-logic", "1"));
  await page.click("[data-ai-logic]");
  await page.waitForTimeout(400);
  await shot("15-logic-item-empty");
  // opening another logic item moves the conversation to it
  const chipBefore = await chipText();
  await page.evaluate(() => { const l = window.creator.getPlugin("logic").model; l.matrixItems.visibleRows[1].showDetailPanel(); });
  await page.waitForTimeout(500);
  await shot("15a-follow-logic-item");
  const chipOther = await chipText();
  check("follow: another logic item moves the conversation", /Logic item/.test(chipOther) && chipOther !== chipBefore, chipOther);
  await page.evaluate(() => { const l = window.creator.getPlugin("logic").model; l.matrixItems.visibleRows[0].showDetailPanel(); });
  await page.waitForTimeout(500);
  await send("Also make the questions required");
  await shot("16-logic-item-proposal");
  await accept();
  await shot("17-logic-item-accepted");
  check("reveal logic: the item stays open after Accept", await page.evaluate(() => window.creator.getPlugin("logic").model.matrixItems.visibleRows.some(r => r.isDetailPanelShowing)));
  check("reveal logic: the item flashes", (await flashed()).length > 0, await flashed());
}

console.log("\n" + results.filter(r => r.ok).length + "/" + results.length + " checks passed");
if (errors.length) console.log("page errors:", errors.slice(0, 10));
await browser.close();
process.exit(results.every(r => r.ok) ? 0 : 1);
