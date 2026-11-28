// Drives the running app in Chromium and saves screenshots of the AI chat window states.
// Usage: node scripts/ui-check.mjs [--url http://localhost:3010] [--out screenshots]
// Uses Playwright from the sibling survey-creator repo (no extra install here).
import { createRequire } from "node:module";
import fs from "node:fs";
import path from "node:path";

const require = createRequire(import.meta.url);
const { chromium } = require(process.env.PLAYWRIGHT_PATH || "C:/survey.js/LibAI2/survey-creator/node_modules/playwright");
const args = process.argv.slice(2);
const url = args.includes("--url") ? args[args.indexOf("--url") + 1] : "http://localhost:3010";
const out = args.includes("--out") ? args[args.indexOf("--out") + 1] : "screenshots";
fs.mkdirSync(out, { recursive: true });

const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
const errors = [];
page.on("pageerror", e => errors.push(e.message));
page.on("console", m => { if (m.type() === "error") errors.push(m.text()); });
const shot = async (name) => { await page.screenshot({ path: path.join(out, name + ".png") }); console.log("saved", name); };

await page.goto(url);
await page.evaluate(() => localStorage.clear());
await page.reload();
await page.waitForFunction(() => !!window.creator && !!document.querySelector("[data-sv-drop-target-survey-element]"), null, { timeout: 120000 });

async function openAI(questionName, propertyName) {
  await page.evaluate(([q, p]) => {
    const creator = window.creator;
    const el = creator.survey.getQuestionByName(q);
    creator.selectElement(el, p);
  }, [questionName, propertyName]);
  await page.waitForTimeout(1000);
  // the AI title action of the property editor that selectElement focused
  const found = await page.evaluate(() => {
    document.querySelectorAll("[data-ai-target]").forEach(e => e.removeAttribute("data-ai-target"));
    let el = document.activeElement;
    for (let i = 0; el && i < 15; i++, el = el.parentElement) {
      const btn = el.querySelector && el.querySelector('button[title="Write with AI"]');
      if (btn) { btn.setAttribute("data-ai-target", "1"); return true; }
    }
    return false;
  });
  if (!found) throw new Error("AI button not found for " + questionName + "." + propertyName);
  await page.click("[data-ai-target]");
  // the docked AI panel starts a new conversation about this property (no messages, examples shown)
  await page.waitForFunction(() => !!document.querySelector(".svc-ai-chat-panel .svc-ai-chat__examples") && !document.querySelector(".svc-ai-chat__bubble"), null, { timeout: 10000 });
  await page.waitForTimeout(300);
}
async function send(text) {
  await page.fill(".svc-ai-chat textarea", text);
  await page.keyboard.press("Enter");
  await page.waitForSelector(".svc-ai-chat__status [role=status]");
  await page.waitForFunction(() => !document.querySelector(".svc-ai-chat__spinner"), null, { timeout: 30000 });
  await page.waitForTimeout(300);
}

// 2.1 write -> proposal -> accept
await openAI("comments", "visibleIf");
await shot("01-empty-state");
await send("show when the respondent is 18 or older and lives in Germany or France");
await shot("02-proposal");
await page.click(".svc-ai-chat__card .svc-ai-chat__button--primary");
await page.waitForTimeout(500);
const value = await page.evaluate(() => window.creator.survey.getQuestionByName("comments").visibleIf);
console.log("comments.visibleIf after Accept:", value);
await shot("03-accepted");

// 2.4 ambiguous -> options, hover highlights the question
await openAI("petDetails", "visibleIf");
await send("show when the income is above 50000");
await page.hover(".svc-ai-chat__option >> nth=0");
await page.waitForTimeout(300);
await shot("04-ask-user");
await page.click(".svc-ai-chat__option >> nth=0");
await page.waitForFunction(() => !!document.querySelector(".svc-ai-chat__card"), null, { timeout: 30000 });
await page.waitForTimeout(300);
await shot("05-after-choice");

// 2.5 auto-fix and 2.3 explain on the same window
await send("demo retry: show only if the respondent is a student");
await shot("06-fixed-automatically");
await page.click(".svc-ai-chat__card .svc-ai-chat__button--primary");
await page.waitForTimeout(500);
await openAI("comments", "visibleIf");
await send("Explain this expression");
await shot("07-explain");
await send("write me a cover letter");
await shot("08-refusal");

// The same panel about the whole survey: the chip's close button leaves the property conversation; the toolbar's
// AI button closes and reopens the panel with the current conversation; the panel stays open across tabs
await page.evaluate(() => window.creator.selectElement(window.creator.survey.getQuestionByName("age")));
await page.click(".svc-ai-chat__chip-close");
await page.waitForFunction(() => !document.querySelector(".svc-ai-chat__chip-close") && !document.querySelector(".svc-ai-chat__bubble"), null, { timeout: 10000 });
await page.click(".svc-toolbar button[title^='AI Assistant']");
await page.waitForFunction(() => !document.querySelector(".svc-ai-chat-panel"), null, { timeout: 10000 });
await page.click(".svc-toolbar button[title^='AI Assistant']");
await page.waitForSelector(".svc-ai-chat-panel .svc-ai-chat", { timeout: 10000 });
await page.waitForTimeout(300);
await shot("09-panel-open");
await send("add an e-mail question after age");
await shot("10-panel-added");
const added = await page.evaluate(() => !!window.creator.survey.getQuestionByName("email"));
console.log("email added:", added);
await send("show comments only if pets is Dog");
await shot("11-panel-logic");
await page.click(".svc-ai-chat__changes >> nth=-1 >> text=Undo");
await page.waitForTimeout(400);
console.log("comments.visibleIf after Undo:", await page.evaluate(() => window.creator.survey.getQuestionByName("comments").visibleIf));
await shot("12-panel-undo");
const tab = async (name) => { await page.evaluate(n => window.creator.makeNewViewActive(n), name); await page.waitForTimeout(1200); };
await tab("logic");
await send("complete the survey early if country is Other");
await shot("13-logic-tab");
await tab("translation");
await send("translate the survey into German");
await page.waitForTimeout(800);
await shot("14-translation-tab");
await tab("preview");
await send("why is petDetails hidden?");
await shot("15-preview-tab");
await tab("designer");
await shot("16-designer-after");

console.log(errors.length ? "page errors:\n" + errors.join("\n") : "no page errors");
await browser.close();
