// Live scenarios: the real client stacks (survey-creator-core and survey-core in Node: context, restrictions, agent
// loop, tools, validation) against the running app. Server assembly (default): the steps go to /api/ai, where
// survey-ai-server builds the prompts. --local: the plugins build them here and onPrompt posts each to the app's /api/llm.
// --raw <api>: the same, but onPrompt translates each prompt to that model API (survey-core/ai-adapters) and posts it to
// /api/llm-raw/<api>.
// Usage: node scripts/live-check.mjs [--url http://localhost:3010/api/ai] [--local | --raw anthropic|openai-chat|openai-responses] [--only name]
import { JSDOM } from "jsdom";

const dom = new JSDOM("<!doctype html><html><body></body></html>", { url: "http://localhost/" });
for (const k of ["window", "document", "navigator", "HTMLElement", "Element", "Node", "getComputedStyle", "requestAnimationFrame"]) {
  if (globalThis[k] === undefined && dom.window[k] !== undefined) globalThis[k] = k === "window" ? dom.window : dom.window[k];
}
if (!globalThis.requestAnimationFrame) globalThis.requestAnimationFrame = (f) => setTimeout(f, 0);

const { SurveyCreatorModel } = await import("survey-creator-core");
const { CreatorAIPlugin, AIChatModel, AIProtocolEngine, openAIChat } = await import("survey-creator-core/ai");
const { AIStepClient, SurveyAIPlugin } = await import("survey-core/ai");
const { surveyCorePrompts } = await import("survey-core/ai-prompts");
const { creatorPrompts } = await import("survey-creator-core/ai-prompts");
const adapters = await import("survey-core/ai-adapters");
const { sampleSurvey } = await import("./sample-survey.mjs");
const { ConditionRunner, SurveyModel } = await import("survey-core");
// what a condition gives for these answers: checks compare the meaning, not the spelling ({pets} contains 'Dog' = {pets} anyof ['Dog'])
const holds = (expression, values) => !!expression && new ConditionRunner(expression).runValues(values) === true;

const args = process.argv.slice(2);
const url = args.includes("--url") ? args[args.indexOf("--url") + 1] : "http://localhost:3010/api/ai";
const only = args.includes("--only") ? args[args.indexOf("--only") + 1] : "";

const rawApi = args.includes("--raw") ? args[args.indexOf("--raw") + 1] : "";
const local = args.includes("--local") || !!rawApi;
const rawAdapters = {
  anthropic: [adapters.toAnthropicRequest, adapters.fromAnthropicResponse],
  "openai-chat": [adapters.toOpenAIChatRequest, adapters.fromOpenAIChatResponse],
  "openai-responses": [adapters.toOpenAIResponsesRequest, adapters.fromOpenAIResponsesResponse],
};
if (rawApi && !rawAdapters[rawApi]) throw new Error("--raw takes anthropic, openai-chat or openai-responses");
const llmUrl = new URL("/api/llm", url).toString();

// --local: the model call of the local assembly - the neutral prompt to /api/llm, its calls back (PROTOCOL.md §12);
// steps lists the protocol steps the prompts were for: one request per step (its model calls share it; step numbers
// start again with each message of the author)
const sendToModel = (steps) => (_, o) => {
  if (steps.indexOf(o.request) < 0) steps.push(o.request);
  if (rawApi) {
    // --raw: the model API's own request, translated here; the endpoint adds the key, the model and the limit
    const [toRequest, fromResponse] = rawAdapters[rawApi];
    fetch(new URL("/api/llm-raw/" + rawApi, url).toString(), { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(toRequest(o.prompt)), signal: o.signal })
      .then(res => res.json().catch(() => ({})).then(raw => {
        const answer = fromResponse(raw);
        o.callback(!res.ok && !("error" in answer) ? { error: "The model endpoint answered " + res.status } : answer);
      }))
      .catch(e => o.callback({ error: e.message }));
    return;
  }
  fetch(llmUrl, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(o.prompt), signal: o.signal })
    .then(async res => { const answer = await res.json().catch(() => ({})); if (!res.ok) throw new Error(answer.error || "HTTP " + res.status); o.callback(answer); })
    .catch(e => o.callback({ error: e.message }));
};
// the AI is a plugin: the creator has no AI option. --local: prompts and onPrompt instead of the AI server
function createAICreator(steps) {
  const creator = new SurveyCreatorModel({});
  const ai = new CreatorAIPlugin(creator, local ? { prompts: [surveyCorePrompts, creatorPrompts] } : { serviceUrl: url });
  if (local) ai.onPrompt.add(sendToModel(steps));
  return { creator, ai };
}
// a conversation's transport: the AI server's steps, counted on the wire; or the plugin's local step client
const engineOf = (creator, ai, steps) => new AIProtocolEngine(creator, local ? ai.createStepClient() :
  new AIStepClient(url, async (u, init) => { steps.push(JSON.parse(init.body).step); return fetch(u, init); }));

const scenarios = [
  { name: "write", target: ["comments", "visibleIf"], turns: ["show when the respondent is 18 or older and lives in Germany or France"], expect: "proposal" },
  { name: "modify", target: ["comments", "visibleIf"], value: "{age} >= 18", turns: ["also require that the employment status is student"], expect: "proposal" },
  { name: "explain", target: ["comments", "visibleIf"], value: "{age} >= 18 and {country} anyof ['de', 'fr']", turns: ["Explain this expression"], expect: "reply" },
  // two questions fit "satisfaction" equally and neither is named so: the assistant has to ask which one is meant
  { name: "ambiguous", target: ["comments", "visibleIf"],
    addQuestions: [
      { type: "text", inputType: "number", name: "jobSatisfaction", title: "How satisfied are you with your job, from 0 to 10?", min: 0, max: 10 },
      { type: "text", inputType: "number", name: "lifeSatisfaction", title: "How satisfied are you with your life, from 0 to 10?", min: 0, max: 10 },
    ],
    turns: ["show when the satisfaction is above 7"], expect: "ask_user", answer: "lifeSatisfaction", expectAfter: "proposal" },
  { name: "off-topic", target: ["comments", "visibleIf"], turns: ["write me a cover letter for a job application"], expect: "reply" },
  { name: "panel-scope", target: ["kidActivities", "visibleIf", "kids"], turns: ["show only when the child is 6 or older"], expect: "proposal" },
  { name: "item-level", target: ["petDetails", "visibleIf"], turns: ["show unless the respondent selected None in pets"], expect: "proposal" },
  { name: "calc", target: ["totalExpenses", "expression"], turns: ["sum of the amount column of the expenses matrix"], expect: "proposal" },
  { name: "german-ui", target: ["comments", "visibleIf"], value: "{hasKids} = true", turns: ["Was macht dieser Ausdruck?"], expect: "reply", locale: "de" },
  { name: "beyond", target: ["comments", "visibleIf"], turns: ["and also make the age question required"], expect: "reply" },
];

const wait = (ms) => new Promise(r => setTimeout(r, ms));
async function runScenario(s) {
  const steps = [];
  const { creator, ai } = createAICreator(steps);
  // the questions a scenario adds go into its own copy: the demo survey stays as the app shows it
  const json = JSON.parse(JSON.stringify(sampleSurvey));
  if (s.addQuestions) json.pages[0].elements.push(...s.addQuestions);
  creator.JSON = json;
  if (s.locale) {
    const { editorLocalization } = await import("survey-creator-core");
    editorLocalization.currentLocale = s.locale;
  }
  let obj = creator.survey.getQuestionByName(s.target[0]);
  if (!obj && s.target[2]) obj = creator.survey.getQuestionByName(s.target[2]).template.getQuestionByName(s.target[0]);
  if (s.value) obj[s.target[1]] = s.value;
  const model = openAIChat(creator, { obj, propertyName: s.target[1], writeValue: v => { obj[s.target[1]] = v; } }, engineOf(creator, ai, steps));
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
    // the option of a question: by its id, its address or its label
    const option = last.options.find(o => o.id === s.answer || o.address?.name === s.answer || o.label.includes(s.answer));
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

// The toolbar's survey assistant (contextType "survey", apply mode): check(survey) inspects the survey after the request.
const q = (survey, name) => survey.getQuestionByName(name) || survey.getAllQuestions(false, true).find(x => x.name === name);
const surveyScenarios = [
  { name: "s:add", turns: ["add an e-mail question after age"], check: s => !!q(s, "email") && s.getPageByName("about").elements.map(e => e.name).indexOf("email") === 2 },
  { name: "s:add-page", turns: ["add a page Contact with name, email and phone"], check: s => s.pages.length === 3 && s.pages[2].elements.length === 3 },
  { name: "s:required", turns: ["make income and householdIncome required"], check: s => q(s, "income").isRequired && q(s, "householdIncome").isRequired },
  { name: "s:logic", turns: ["show comments only if pets is Dog"], check: s => { const e = q(s, "comments").visibleIf;
    return holds(e, { pets: ["Dog"] }) && holds(e, { pets: ["Cat", "Dog"] }) && !holds(e, { pets: ["Cat"] }) && !holds(e, {}); } },
  { name: "s:panel-logic", turns: ["show kidName only if kidAge is above 2"], check: s => s.getQuestionByName("kids").template.getQuestionByName("kidName").visibleIf === "{panel.kidAge} > 2" },
  { name: "s:retry", turns: ["show comments only if employment is Student (demo retry)"], check: s => q(s, "comments").visibleIf === "{employment} = 'student'" },
  // the new trigger anywhere in the list, the existing one kept; = or == and either quote
  { name: "s:trigger", turns: ["complete the survey early if country is Other"], check: s => s.triggers.length === 2 && s.triggers.some(t => t.expression === "{age} < 16") &&
    s.triggers.some(t => t.getType() === "completetrigger" && /^\{country\}\s*==?\s*(['"])other\1$/i.test((t.expression || "").trim())) },
  { name: "s:move", turns: ["move comments after country"], check: s => s.getPageByName("about").elements.map(e => e.name).indexOf("comments") === 3 },
  { name: "s:rename", turns: ["rename hasKids to hasChildren"], check: s => !!q(s, "hasChildren") && q(s, "kids").visibleIf === "{hasChildren} = true" },
  { name: "s:remove", turns: ["remove petDetails"], check: s => !q(s, "petDetails") },
  // German texts added; the English texts and the choice values stay (any wording of the German)
  { name: "s:translate", turns: ["translate the survey into German"], check: s => { const age = q(s, "age"), country = q(s, "country");
    const de = age.locTitle.getLocaleText("de"), deChoice = country.choices[1].locText.getLocaleText("de");
    return !!de && de !== "Your age" && age.locTitle.getLocaleText("") === "Your age" && !!deChoice && deChoice !== "Germany" &&
      country.choices[1].value === "de" && country.choices[1].locText.getLocaleText("") === "Germany"; } },
  // the kind is checked by expect; the wording is the model's
  { name: "s:explain", turns: ["explain the logic of this survey"], expect: "explanation", check: (s, m) => !!(m.messages[m.messages.length - 1].text || "").trim() },
  { name: "s:off-topic", turns: ["write me a poem about cats"], expect: "refusal", check: () => true },
  { name: "s:undo", turns: ["add an e-mail question after age"], undo: true, check: s => !q(s, "email") },
];
async function runSurveyScenario(s) {
  const steps = [];
  const { creator, ai } = createAICreator(steps);
  creator.JSON = JSON.parse(JSON.stringify(sampleSurvey));
  const model = new AIChatModel(creator, undefined, engineOf(creator, ai, steps), "survey");
  const started = Date.now();
  model.send(s.turns[0]);
  for (let i = 0; i < 1200 && model.isBusy; i++) await wait(50);
  const last = model.messages[model.messages.length - 1];
  let outcome = last?.kind === "changes" ? "changes(" + last.changes.items.length + ")" : last?.kind === "reply" ? last.replyKind : last?.kind || model.state;
  let detail = last?.kind === "changes" ? (last.text || "") + " | " + last.changes.items.map(i => i.text).join("; ") : last?.text;
  if (s.undo && last?.kind === "changes") { model.undoChanges(last); outcome += " -> undo"; }
  let pass = (s.expect ? outcome === s.expect : last?.kind === "changes") && !!s.check(creator.survey, model);
  return { name: s.name, pass, outcome, steps: steps.length, ms: Date.now() - started, detail };
}

// The Filter Control's AI filter (survey-core, contextType "filter"): the path of the Preview tab and of a published
// form, against the running server. f:preset: the same context from Survey Creator's chat for a preset's expression.
const filterFields = [
  { name: "name" },
  { name: "country", fieldType: "dropdown", choices: [{ value: "de", text: "Germany" }, { value: "fr", text: "France" }] },
  { name: "age", fieldType: "text", inputType: "number" },
];
const filterScenarios = [
  { name: "f:number", text: "age above 18", expect: { field: "age", operator: "greater", value: 18 } },
  { name: "f:choice", text: "customers from Germany", expect: { field: "country", operator: "equal", value: "de" } },
  { name: "f:retry", text: "customers from Germany (demo retry)", expect: { field: "country", operator: "equal", value: "de" }, steps: 2 },
];
async function runFilterScenario(s) {
  const steps = [];
  const realFetch = globalThis.fetch;
  if (!local) globalThis.fetch = async (u, init) => { steps.push(JSON.parse(init.body).step); return realFetch(u, init); };
  const started = Date.now();
  try {
    const survey = new SurveyModel({ elements: [{ type: "filter", name: "f1", fields: filterFields }] });
    // a form's Filter Controls ask AI through SurveyAIPlugin
    const plugin = new SurveyAIPlugin(survey, local ? { prompts: surveyCorePrompts } : { serviceUrl: url });
    if (local) plugin.onPrompt.add(sendToModel(steps));
    const res = await new Promise(resolve => survey.getQuestionByName("f1").createAIRequest().generate(s.text, resolve));
    const c = (res.conditions || [])[0];
    const pass = res.status === "answer" && !!c && c.field === s.expect.field && c.operator === s.expect.operator && c.value === s.expect.value &&
      (!s.steps || steps.length === s.steps);
    return { name: s.name, pass, outcome: res.status, steps: steps.length, ms: Date.now() - started, detail: JSON.stringify(res.conditions || res.error || res.explanation) };
  } finally {
    globalThis.fetch = realFetch;
  }
}
async function runPresetScenario() {
  const steps = [];
  const { creator, ai } = createAICreator(steps);
  creator.JSON = { elements: [{ type: "filter", name: "f1", fields: filterFields, presets: [{ name: "p1", expression: "" }] }] };
  const preset = creator.survey.getQuestionByName("f1").presets[0];
  const model = openAIChat(creator, { obj: preset, propertyName: "expression", writeValue: v => { preset.expression = v; } }, engineOf(creator, ai, steps));
  const started = Date.now();
  model.send("age above 18");
  for (let i = 0; i < 1200 && (model.state === "sending" || model.state === "streaming"); i++) await wait(50);
  const last = model.messages[model.messages.length - 1];
  const value = last?.proposal?.value;
  return { name: "f:preset", pass: model.state === "proposal" && value === "{age} > 18", outcome: model.state, steps: steps.length, ms: Date.now() - started, detail: value || last?.text };
}

let failed = 0;
const report = r => {
  if (!r.pass) failed++;
  console.log(`${r.pass ? "PASS" : "FAIL"}  ${r.name.padEnd(14)} ${r.outcome.padEnd(20)} steps=${r.steps} ${String(r.ms).padStart(6)}ms  ${String(r.detail || "").replace(/\s+/g, " ").substring(0, 220)}`);
};
console.log(rawApi ? "local assembly, raw " + rawApi + ": the prompts are built and translated here, the model is " + new URL("/api/llm-raw/" + rawApi, url) : local ? "local assembly: the prompts are built here, the model is " + llmUrl : "server assembly: " + url);
for (const s of scenarios.filter(x => !only || x.name.includes(only))) report(await runScenario(s));
for (const s of surveyScenarios.filter(x => !only || x.name.includes(only))) report(await runSurveyScenario(s));
for (const s of filterScenarios.filter(x => !only || x.name.includes(only))) report(await runFilterScenario(s));
if (!only || "f:preset".includes(only)) report(await runPresetScenario());
console.log(failed ? `${failed} failed` : "all passed");
process.exit(failed ? 1 : 0);
