// Live scenarios: the real Creator client stack (survey-creator-core in Node: context, restrictions,
// agent loop, tools, validation) against the running app's /api/ai with the real model.
// Usage: node scripts/live-check.mjs [--url http://localhost:3010/api/ai] [--only name]
import { JSDOM } from "jsdom";

const dom = new JSDOM("<!doctype html><html><body></body></html>", { url: "http://localhost/" });
for (const k of ["window", "document", "navigator", "HTMLElement", "Element", "Node", "getComputedStyle", "requestAnimationFrame"]) {
  if (globalThis[k] === undefined && dom.window[k] !== undefined) globalThis[k] = k === "window" ? dom.window : dom.window[k];
}
if (!globalThis.requestAnimationFrame) globalThis.requestAnimationFrame = (f) => setTimeout(f, 0);

const { SurveyCreatorModel, AIProtocolEngine, AIStepClient, openAIChat } = await import("survey-creator-core");
const { sampleSurvey } = await import("./sample-survey.mjs");

const args = process.argv.slice(2);
const url = args.includes("--url") ? args[args.indexOf("--url") + 1] : "http://localhost:3010/api/ai";
const only = args.includes("--only") ? args[args.indexOf("--only") + 1] : "";

const scenarios = [
  { name: "write", target: ["comments", "visibleIf"], turns: ["show when the respondent is 18 or older and lives in Germany or France"], expect: "proposal" },
  { name: "modify", target: ["comments", "visibleIf"], value: "{age} >= 18", turns: ["also require that the employment status is student"], expect: "proposal" },
  { name: "explain", target: ["comments", "visibleIf"], value: "{age} >= 18 and {country} anyof ['de', 'fr']", turns: ["Explain this expression"], expect: "reply" },
  { name: "ambiguous", target: ["comments", "visibleIf"], turns: ["show when the income is above 50000"], expect: "ask_user", answer: "householdIncome", expectAfter: "proposal" },
  { name: "off-topic", target: ["comments", "visibleIf"], turns: ["write me a cover letter for a job application"], expect: "reply" },
  { name: "panel-scope", target: ["kidActivities", "visibleIf", "kids"], turns: ["show only when the child is 6 or older"], expect: "proposal" },
  { name: "item-level", target: ["petDetails", "visibleIf"], turns: ["show unless the respondent selected None in pets"], expect: "proposal" },
  { name: "calc", target: ["totalExpenses", "expression"], turns: ["sum of the amount column of the expenses matrix"], expect: "proposal" },
  { name: "german-ui", target: ["comments", "visibleIf"], value: "{hasKids} = true", turns: ["Was macht dieser Ausdruck?"], expect: "reply", locale: "de" },
  { name: "beyond", target: ["comments", "visibleIf"], turns: ["and also make the age question required"], expect: "reply" },
];

const wait = (ms) => new Promise(r => setTimeout(r, ms));
async function runScenario(s) {
  const creator = new SurveyCreatorModel({ aiServiceUrl: url });
  creator.JSON = JSON.parse(JSON.stringify(sampleSurvey));
  if (s.locale) {
    const { editorLocalization } = await import("survey-creator-core");
    editorLocalization.currentLocale = s.locale;
  }
  let obj = creator.survey.getQuestionByName(s.target[0]);
  if (!obj && s.target[2]) obj = creator.survey.getQuestionByName(s.target[2]).template.getQuestionByName(s.target[0]);
  if (s.value) obj[s.target[1]] = s.value;
  const steps = [];
  const client = new AIStepClient(url, async (u, init) => { steps.push(JSON.parse(init.body).step); return fetch(u, init); });
  const model = openAIChat(creator, { obj, propertyName: s.target[1], writeValue: v => { obj[s.target[1]] = v; } }, new AIProtocolEngine(creator, client));
  const started = Date.now();
  const runTurn = async (fn) => {
    fn();
    for (let i = 0; i < 1200 && (model.state === "sending" || model.state === "streaming"); i++) await wait(50);
  };
  await runTurn(() => model.send(s.turns[0]));
  let outcome = model.state === "awaiting_choice" ? "ask_user" : model.state === "proposal" ? "proposal" : model.state === "idle" ? "reply" : model.state;
  const last = model.messages[model.messages.length - 1];
  let detail = last?.proposal ? last.proposal.value + (last.proposal.blocked ? "  [BLOCKED: " + last.proposal.findings.map(f => f.text).join("; ") + "]" : "") : last?.text;
  let pass = outcome === s.expect;
  if (pass && s.answer && outcome === "ask_user") {
    const option = last.options.find(o => o.id === s.answer || o.label.includes(s.answer));
    detail += "  options: " + last.options.map(o => o.id).join(", ");
    if (option) {
      await runTurn(() => model.chooseOption(last, option));
      const after = model.messages[model.messages.length - 1];
      outcome += " -> " + (model.state === "proposal" ? "proposal" : model.state);
      detail += "  => " + (after.proposal ? after.proposal.value : after.text);
      pass = model.state === s.expectAfter;
    } else pass = false;
  }
  if (outcome === "proposal" && last?.proposal?.blocked) pass = false;
  if (s.locale) {
    const { editorLocalization } = await import("survey-creator-core");
    editorLocalization.currentLocale = "";
  }
  return { name: s.name, pass, outcome, steps: steps.length, ms: Date.now() - started, detail };
}

let failed = 0;
for (const s of scenarios.filter(x => !only || x.name.includes(only))) {
  const r = await runScenario(s);
  if (!r.pass) failed++;
  console.log(`${r.pass ? "PASS" : "FAIL"}  ${r.name.padEnd(12)} ${r.outcome.padEnd(20)} steps=${r.steps} ${String(r.ms).padStart(6)}ms  ${String(r.detail || "").replace(/\s+/g, " ").substring(0, 220)}`);
}
console.log(failed ? `${failed} failed` : "all passed");
process.exit(failed ? 1 : 0);
