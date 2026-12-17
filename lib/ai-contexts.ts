// The AI plugin's extension points in one file: a new context, a modified built-in context and two events.
// Nothing here talks to the AI server: a new context reuses one of the server's context types ("property").
import type { CreatorAIPlugin, IAIContextDefinition, IAIContextTarget, IAIKindCheck } from "survey-creator-core/ai";

// ---------- a new property context: the slider's range (min, max, step) ----------
// The AI button shows on the slider's min, max and step; the AI proposes { min, max, step }; the check runs in the
// browser before the proposal can be accepted; Accept writes the three values as one undo step (the plugin wraps
// write() in an undo transaction).
const rangeProperties = ["min", "max", "step"];
export const sliderRangeContext: IAIContextDefinition = {
  name: "property:sliderRange",
  contextType: "property",
  propertyKind: "sliderRange",
  entryPoints: ["propertyTitle"],
  fits: (t: IAIContextTarget) => !!t.element && t.element.getType() === "slider" && rangeProperties.indexOf(t.propertyName || "") > -1,
  suggestions: () => ["0 to 100 by 5", "1 to 10 by 1", "Use a finer step"],
  operations: () => ["setProperty", "select"],
  // sent as context.instructions; the server appends it after its own instructions (max 2000 characters)
  instructions: "The value is { min, max, step } of a slider question. min < max; step > 0 and divides (max - min). " +
    "Answer with propose_value; keep the other properties of the question unchanged.",
  placeholder: "Describe the range, e.g. 0 to 100 by 5",
  getValue: (creator, t) => { const q: any = t.obj; return { min: q.min, max: q.max, step: q.step }; },
  check: (creator, t, value): IAIKindCheck => {
    const q: any = t.obj;
    const v = value || {};
    const findings: Array<any> = [];
    const isNum = (n: any) => typeof n === "number" && isFinite(n);
    if (!isNum(v.min) || !isNum(v.max) || !isNum(v.step)) findings.push({ severity: "error", code: "range:numbers", message: "min, max and step must be numbers." });
    else {
      if (v.min >= v.max) findings.push({ severity: "error", code: "range:order", message: "min must be less than max." });
      if (v.step <= 0) findings.push({ severity: "error", code: "range:step", message: "step must be greater than 0." });
      else if (Math.abs(((v.max - v.min) / v.step) - Math.round((v.max - v.min) / v.step)) > 1e-9 * Math.max(1, Math.abs((v.max - v.min) / v.step))) {
        findings.push({ severity: "error", code: "range:divides", message: "step must divide the range (max - min)." });
      }
    }
    const row = (label: string) => ({ label: label, before: String(q[label]), after: String(v[label]), status: q[label] === v[label] ? "same" : "changed" });
    return { ok: findings.length === 0, findings: findings, rows: rangeProperties.map(row) as any, value: { min: v.min, max: v.max, step: v.step } };
  },
  write: (creator, t, value) => {
    const q: any = t.obj;
    // max first when the range grows upwards, min first otherwise: the slider never sees min > max
    if (value.min >= q.max) { q.max = value.max; q.min = value.min; } else { q.min = value.min; q.max = value.max; }
    q.step = value.step;
  },
};

// ---------- a modified built-in context: one more suggestion for dynamic matrices ----------
export const totalsSuggestion = "Add a totals row";
function addTotalsSuggestion(ai: CreatorAIPlugin): void {
  const builtIn = ai.contexts.get("element").suggestions;
  ai.contexts.modify("element", {
    suggestions: (t: IAIContextTarget) => {
      const list = !!builtIn ? builtIn(t) : [];
      return !!t.element && t.element.getType() === "matrixdynamic" ? [totalsSuggestion].concat(list) : list;
    },
  });
}

// ---------- events ----------
export const companySuggestion = "Add our standard consent question to this page";
function addEventExamples(ai: CreatorAIPlugin): void {
  // onContextButtonShowing: texts get an AI button on their title and description only (not on placeholders,
  // error texts...)
  ai.onContextButtonShowing.add((_, o) => {
    if (o.context.name === "property:text" && o.propertyName !== "title" && o.propertyName !== "description") o.visible = false;
  });
  ai.onChatOpening.add((_, o) => {
    // a company-specific suggestion for conversations about a page
    if (o.contextType === "element" && !!o.target.element && (o.target.element as any).isPage) {
      o.suggestions = [companySuggestion].concat(o.suggestions);
    }
    // the survey assistant may not remove elements (removeElement exists on the designer tab only). The operations
    // are every operation of the conversation on any tab: the chat stays open when the tab changes, and what a
    // handler removes stays removed. Operations can only narrow.
    if (o.contextType === "survey") o.operations = o.operations.filter(op => op !== "removeElement");
  });
}

export function setupAIContexts(ai: CreatorAIPlugin): void {
  ai.contexts.register(sliderRangeContext);
  addTotalsSuggestion(ai);
  addEventExamples(ai);
}
