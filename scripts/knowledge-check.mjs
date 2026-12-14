// Knowledge scenarios: requests that need SurveyJS property knowledge (masks, the Other item, slider, rating,
// matrix totals, file types, skip triggers), run by the survey assistant against the running app's /api/ai.
// Checks read the survey JSON after the request; property names come from survey-core's JSON authoring guide.
// Usage: node scripts/knowledge-check.mjs [--url http://localhost:3010/api/ai] [--only name]
import { JSDOM } from "jsdom";

const dom = new JSDOM("<!doctype html><html><body></body></html>", { url: "http://localhost/" });
for (const k of ["window", "document", "navigator", "HTMLElement", "Element", "Node", "getComputedStyle", "requestAnimationFrame"]) {
  if (globalThis[k] === undefined && dom.window[k] !== undefined) globalThis[k] = k === "window" ? dom.window : dom.window[k];
}
if (!globalThis.requestAnimationFrame) globalThis.requestAnimationFrame = (f) => setTimeout(f, 0);

const { SurveyCreatorModel } = await import("survey-creator-core");
const { CreatorAIPlugin, AIChatModel, AIProtocolEngine } = await import("survey-creator-core/ai");
const { AIStepClient } = await import("survey-core/ai");
// the AI is a plugin: the creator has no AI option
const createAICreator = (serviceUrl) => { const c = new SurveyCreatorModel({}); new CreatorAIPlugin(c, { serviceUrl }); return c; };
const { sampleSurvey } = await import("./sample-survey.mjs");

const args = process.argv.slice(2);
const url = args.includes("--url") ? args[args.indexOf("--url") + 1] : "http://localhost:3010/api/ai";
const only = args.includes("--only") ? args[args.indexOf("--only") + 1] : "";

const json = (x) => (x ? x.toJSON() : {});
const q = (survey, name) => survey.getQuestionByName(name) || survey.getAllQuestions(false, true).find(x => x.name === name);
const baseNames = new Set();
// questions the request added, of one type
const added = (survey, type) => survey.getAllQuestions(false, true).filter(x => x.getType() === type && !baseNames.has(x.name)).map(json);
const choiceValues = (j) => (j.choices || []).map(c => String(typeof c === "object" ? c.value : c).toLowerCase());

const scenarios = [
  { name: "k:mask-phone", turns: ["add a phone number question after age with the input mask +1 (999) 999-9999"],
    check: s => added(s, "text").some(j => j.maskType === "pattern" && /9/.test((j.maskSettings || {}).pattern || "")) },
  { name: "k:mask-currency", turns: ["show the income question as a US dollar amount with a currency input mask"],
    check: s => { const j = json(q(s, "income")); return j.maskType === "currency" && j.inputType !== "number"; } },
  { name: "k:other", turns: ["let respondents type in a pet that is not in the pets list"],
    check: s => { const j = json(q(s, "pets")); return j.showOtherItem === true && choiceValues(j).indexOf("other") < 0; } },
  { name: "k:slider", turns: ["add a slider question about overall satisfaction from 0 to 10 at the end of the household page"],
    check: s => added(s, "slider").some(j => (j.max === undefined ? 100 : j.max) === 10) },
  { name: "k:rating", turns: ["add a question how likely they are to recommend us, from 1 to 10, labeled Not likely and Very likely"],
    check: s => added(s, "rating").some(j => (j.rateMax === 10 || j.rateCount === 10) && !!j.minRateDescription && !!j.maxRateDescription) },
  { name: "k:totals", turns: ["show the total of the amount column at the bottom of the expenses table"],
    check: s => ((json(q(s, "expenses")).columns || []).find(c => c.name === "amount") || {}).totalType === "sum" },
  { name: "k:file", turns: ["add a file upload question for a photo of the receipt that accepts only images"],
    check: s => added(s, "file").some(j => (j.acceptedCategories || []).indexOf("image") > -1 ||
      /image|\.(jpe?g|png|gif|bmp|webp|heic)/i.test(j.acceptedTypes || "")) },
  { name: "k:skip", turns: ["when the employment status is Student, skip directly to the comments question"],
    check: s => (s.toJSON().triggers || []).some(t => t.type === "skip" && t.gotoName === "comments" && /employment/.test(t.expression || "")) },
];

const wait = (ms) => new Promise(r => setTimeout(r, ms));
async function runScenario(s) {
  const creator = createAICreator(url);
  creator.JSON = JSON.parse(JSON.stringify(sampleSurvey));
  if (baseNames.size === 0) creator.survey.getAllQuestions(false, true).forEach(x => baseNames.add(x.name));
  const steps = [];
  const client = new AIStepClient(url, async (u, init) => { steps.push(JSON.parse(init.body).step); return fetch(u, init); });
  const model = new AIChatModel(creator, undefined, new AIProtocolEngine(creator, client), "survey");
  const started = Date.now();
  model.send(s.turns[0]);
  for (let i = 0; i < 1200 && model.isBusy; i++) await wait(50);
  const last = model.messages[model.messages.length - 1];
  const outcome = last?.kind === "changes" ? "changes(" + last.changes.items.length + ")" : last?.kind === "reply" ? last.replyKind : last?.kind || model.state;
  const detail = last?.kind === "changes" ? (last.text || "") + " | " + last.changes.items.map(i => i.text).join("; ") : last?.text;
  const pass = last?.kind === "changes" && !!s.check(creator.survey);
  return { name: s.name, pass, outcome, steps: steps.length, ms: Date.now() - started, detail };
}

let failed = 0;
for (const s of scenarios.filter(x => !only || x.name.includes(only))) {
  const r = await runScenario(s);
  if (!r.pass) failed++;
  console.log(`${r.pass ? "PASS" : "FAIL"}  ${r.name.padEnd(16)} ${r.outcome.padEnd(20)} steps=${r.steps} ${String(r.ms).padStart(6)}ms  ${String(r.detail || "").replace(/\s+/g, " ").substring(0, 220)}`);
}
console.log(failed ? `${failed} failed` : "all passed");
process.exit(failed ? 1 : 0);
