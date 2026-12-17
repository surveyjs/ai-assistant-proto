// The Chrome variant of the local assembly (Prompt: Chrome): the neutral prompt for Chrome's built-in model (Prompt
// API, Gemini Nano), its size against the session's context window, the answer read back. No browser: a stand-in
// LanguageModel plays the API, and Node strips the types of lib/chrome-prompt.ts itself.
// Usage: node scripts/chrome-prompt-check.mjs
const { toChromePrompt, sendPromptToChromeModel, chromeModelStatus, prepareChromeModel, onChromeReport } = await import("../lib/chrome-prompt.ts");

const results = [];
const check = (name, ok, detail) => { results.push(ok); console.log(`${ok ? "PASS" : "FAIL"}  ${name}${!ok && detail ? "  " + detail : ""}`); };
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

const prompt = {
  system: "You edit SurveyJS surveys.",
  tools: [
    { name: "add_question", description: "Adds a question.", parameters: { type: "object", properties: { name: { type: "string" } }, required: ["name"] } },
    { name: "reply", description: "Answers the user.", parameters: { type: "object", properties: { text: { type: "string" } }, required: ["text"] } },
  ],
  messages: [
    { role: "user", content: "add an e-mail question after age" },
    { role: "assistant", toolCalls: [{ id: "call_1", name: "get_outline", args: {} }] },
    { role: "tool", toolCallId: "call_1", content: "{\"ok\":true}" },
  ],
};
const callsJSON = JSON.stringify({ toolCalls: [{ name: "add_question", args: { name: "email" } }] });
const one = [{ name: "add_question", args: { name: "email" } }];

// A stand-in of Chrome's LanguageModel: 4 characters a token; the current names (contextWindow, contextUsage,
// measureContextUsage) or, with old: true, the earlier ones (inputQuota, inputUsage, measureInputUsage). As the spec
// has it, destroying a session aborts its clones (their clone() and prompt() reject with an AbortError); failClone: the
// first n clone() calls fail as a session Chrome has torn down.
function fakeModel({ status = "available", window = 100000, answer = callsJSON, old = false, rejectStrict = false, failClone = 0 } = {}) {
  const log = { created: [], clones: 0, prompts: [], measured: [], destroyed: 0 };
  const count = text => Math.ceil(String(text).length / 4);
  const aborted = () => new DOMException("The session was destroyed.", "AbortError");
  const tick = () => new Promise(r => setTimeout(r, 0));
  class Session {
    constructor(initialPrompts, usage, source) {
      this.initialPrompts = initialPrompts;
      this.source = source;
      this.destroyed = false;
      if (old) { this.inputQuota = window; this.inputUsage = usage; } else { this.contextWindow = window; this.contextUsage = usage; }
    }
    async clone() {
      log.clones++;
      if (failClone > 0) { failClone--; throw new DOMException("The session is gone.", "InvalidStateError"); }
      await tick();
      if (this.destroyed) throw aborted();
      return new Session(this.initialPrompts, old ? this.inputUsage : this.contextUsage, this);
    }
    async [old ? "measureInputUsage" : "measureContextUsage"](text, options) { log.measured.push(options); return count(text); }
    async prompt(text, options) {
      if (options?.signal?.aborted) throw new DOMException("The operation was aborted.", "AbortError");
      await tick();
      if (this.destroyed || this.source?.destroyed) throw aborted();
      if (rejectStrict && !!options?.responseConstraint?.properties?.toolCalls?.items?.anyOf) {
        throw new DOMException("The schema is not supported.", "NotSupportedError");
      }
      log.prompts.push({ text, options });
      return typeof answer === "function" ? answer(options) : answer;
    }
    destroy() { log.destroyed++; this.destroyed = true; }
  }
  globalThis.LanguageModel = {
    async availability() { return status; },
    async create(options) {
      log.created.push(options);
      options.monitor?.({ addEventListener: (name, listener) => { if (name === "downloadprogress") { listener({ loaded: 0.5 }); listener({ loaded: 1 }); } } });
      const usage = count((options.initialPrompts || []).map(p => p.content).join(""));
      if (usage > window) {
        const e = new DOMException("The prompt is too large.", "QuotaExceededError");
        e.requested = usage;
        e.contextWindow = window;
        throw e;
      }
      return new Session(options.initialPrompts, usage);
    },
  };
  return log;
}
// one onPrompt call: what reached the callback (nothing after a stop)
async function send(contextType = "survey", controller = new AbortController(), before, neutral = prompt) {
  const answers = [];
  if (before) before(controller);
  await sendPromptToChromeModel({ prompt: neutral, contextType, request: { step: 0 }, signal: controller.signal, callback: a => answers.push(a) });
  return answers;
}

// the prompt
const p = toChromePrompt(prompt);
// the schemas on one line: the built-in model's context window is small
check("prompt: the system has the instructions and every tool with its schema, on one line",
  p.system.includes("You edit SurveyJS surveys.") && p.system.includes("<tool name=\"add_question\">") && p.system.includes("<tool name=\"reply\">") &&
  p.system.includes("Arguments (JSON Schema): " + JSON.stringify(prompt.tools[0].parameters) + "\n") && !p.system.includes("```"));
check("prompt: the text is the conversation", p.text.includes("<user>\nadd an e-mail question after age\n</user>") && p.text.includes("<tool_result id=\"call_1\">") && !p.text.includes("<tools>"));
check("prompt: the schema allows each tool with its own arguments",
  same(p.schema.properties.toolCalls.items.anyOf.map(a => a.properties.name.const), ["add_question", "reply"]) && same(p.schema.properties.toolCalls.items.anyOf[0].properties.args, prompt.tools[0].parameters) && p.schema.properties.toolCalls.minItems === 1);
check("prompt: the loose schema names the tools", same(p.looseSchema.properties.toolCalls.items.properties.name.enum, ["add_question", "reply"]));

// the status and the download
delete globalThis.LanguageModel;
check("status: no LanguageModel is absent", await chromeModelStatus() === "absent");
fakeModel({ status: "downloadable" });
check("status: the API's own value", await chromeModelStatus() === "downloadable");
{
  const log = fakeModel({ status: "downloadable" });
  const progress = [];
  await prepareChromeModel(f => progress.push(f));
  check("download: create with a monitor reports the progress and frees the session", same(progress, [0.5, 1]) && log.created.length === 1);
}

// a call
{
  const log = fakeModel();
  const lines = [];
  const consoleLog = console.log;
  console.log = (...a) => lines.push(a.join(" "));
  const answers = await send();
  console.log = consoleLog;
  check("call: the calls go to the callback", same(answers, [{ toolCalls: one }]), JSON.stringify(answers));
  check("call: the system is the session's system prompt", log.created[0].initialPrompts.length === 1 && log.created[0].initialPrompts[0].role === "system" && log.created[0].initialPrompts[0].content === p.system);
  check("call: the conversation is the prompt, constrained by the schema it does not repeat",
    log.prompts[0].text === p.text && same(log.prompts[0].options.responseConstraint, p.schema) && log.prompts[0].options.omitResponseConstraintInput === true && !!log.prompts[0].options.signal);
  check("call: the size is measured as it is sent", log.measured.length === 1 && log.measured[0].omitResponseConstraintInput === true);
  check("call: the session of the call is freed", log.destroyed === 1);
  check("call: the console shows the tokens against the window", lines.some(l => /^\[chrome\] survey: \d+ \/ 100000 tokens/.test(l)), JSON.stringify(lines));
  await send();
  check("call: the next step with the same system clones the session instead of a new one", log.created.length === 1 && log.clones === 2);
}
{
  fakeModel({ answer: "Sure!\n```json\n" + callsJSON + "\n```" });
  check("answer: prose around a JSON block is read", same(await send(), [{ toolCalls: one }]));
  fakeModel({ answer: "Sorry, I can't." });
  check("answer: no calls is an answer without calls (the core asks once more)", same(await send(), [{ toolCalls: [] }]));
  const log = fakeModel({ rejectStrict: true });
  check("answer: a schema Chrome cannot take falls back to the loose one", same(await send(), [{ toolCalls: one }]) && log.prompts.length === 1 && same(log.prompts[0].options.responseConstraint, p.looseSchema));
}

// calls at once, and sessions Chrome ends
{
  // a Filter Control in Preview and the survey assistant: other system prompts, the first one's base stays until it is done
  fakeModel();
  const [a, b] = await Promise.all([send(), send("filter", undefined, undefined, { ...prompt, system: "You filter rows." })]);
  check("overlap: two calls with different system prompts both answer", same(a, [{ toolCalls: one }]) && same(b, [{ toolCalls: one }]), JSON.stringify([a, b]));
  fakeModel({ answer: () => { throw new DOMException("The model stopped.", "AbortError"); } });
  const stopped = await send();
  check("abort: an AbortError the caller did not ask for is an error", stopped.length === 1 && /failed/.test(stopped[0].error || ""), JSON.stringify(stopped));
  const log = fakeModel({ failClone: 1 });
  const first = await send();
  check("clone: a base that cannot clone gives way to a session of the call's own", same(first, [{ toolCalls: one }]) && log.created.length === 2, `${JSON.stringify(first)} created ${log.created.length}`);
  const next = await send();
  check("clone: the next call makes a new base", same(next, [{ toolCalls: one }]) && log.created.length === 3, `created ${log.created.length}`);
}

// the limits
{
  const system = p.system.length / 4;
  const log = fakeModel({ window: Math.ceil(system) + 10 });
  const answers = await send();
  check("size: a conversation over the window is an error with the numbers, and nothing is sent",
    answers.length === 1 && /takes \d+ tokens; the built-in model takes \d+/.test(answers[0].error || "") && log.prompts.length === 0, JSON.stringify(answers));
  fakeModel({ window: 10 });
  const big = await send();
  check("size: a system prompt over the window is the same error", big.length === 1 && /takes \d+ tokens; the built-in model takes 10/.test(big[0].error || ""), JSON.stringify(big));
  fakeModel({ old: true, window: Math.ceil(system) + 10 });
  check("size: the earlier names of the API (inputQuota) work too", /takes \d+ tokens/.test((await send())[0]?.error || ""));
}

// the report for the Prompt bar: the chat panel shows its own text for a failed model call, so the reason goes there
{
  const reports = [];
  onChromeReport(r => reports.push(r));
  fakeModel({ window: 10 });
  await send();
  fakeModel();
  await send();
  onChromeReport(undefined);
  check("report: an error's reason, then empty after an answer", reports.length === 2 && /the built-in model takes 10/.test(reports[0]) && reports[1] === "", JSON.stringify(reports));
}

// no model, a stop
{
  delete globalThis.LanguageModel;
  check("absent: an error the user sees", /no built-in model/.test((await send())[0]?.error || ""));
  fakeModel({ status: "unavailable" });
  check("unavailable: an error the user sees", /unavailable/.test((await send())[0]?.error || ""));
  let log = fakeModel();
  check("stop: stopped before, nothing is sent and nothing comes back", same(await send("survey", new AbortController(), c => c.abort()), []) && log.prompts.length === 0);
  log = fakeModel({ answer: () => { controller.abort(); throw new DOMException("The operation was aborted.", "AbortError"); } });
  const controller = new AbortController();
  check("stop: stopped while the model works, nothing comes back", same(await send("survey", controller), []) && log.destroyed === 1);
}

const passed = results.filter(Boolean).length;
console.log(`\n${passed}/${results.length} checks passed`);
process.exit(passed === results.length ? 0 : 1);
