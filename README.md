# Survey Creator AI assistant - PROTO

Next.js app that runs Survey Creator (local builds of the `feature/ai-server-protocol` branches of survey-library and
survey-creator, checked out next to this folder) with the **SurveyJS AI protocol 1.0** (`survey-ai-server`'s
`PROTOCOL.md`): two AI entry points talk to `/api/ai/step` in this app:

- **The survey assistant** - the AI button in the Creator toolbar opens a docked panel that builds and changes the
  whole survey: add, change, move and remove pages, panels and questions, logic (conditions, expressions, triggers,
  calculated values, validators), texts and translations, and explanations. It works in the Designer, Logic,
  Translations and Preview tabs and stays open when you switch between them. Changes go into the survey at once
  (protocol `contextType: "survey"`, `mode: "apply"`); one request is one undo step, and its card has **Undo**.
- **The expression assistant** - the AI button next to an expression editor (Conditions) opens the same panel with a
  new conversation about that one property (the chip's x goes back to the whole survey). It writes or explains the
  expression and proposes it; nothing changes before **Accept** (`contextType: "expression"`, `mode: "propose"`).

The server is one route (`app/api/ai/step/route.ts`) around `createAIHandler` of the `survey-ai-server` package: it
builds the prompts from the package's instruction bundle, checks the protocol version and the signatures, calls the
model, validates the model's tool calls and streams SSE. All survey logic (context, tools, validation, retries,
Accept/undo) runs in the browser: survey-creator-core for Survey Creator, survey-core for the Filter Control's AI
filter. `settings.ai.serviceUrl = "/api/ai"` (components/Creator.tsx) points both at the route.

## The AI assistant is a plugin (`survey-creator-core/ai`)

The creator has no AI option or event: everything comes from `CreatorAIPlugin` (its own bundle and CSS, like the
collaboration plugin). See `components/Creator.tsx` and `components/ai-contexts.ts`.

```ts
import { CreatorAIPlugin } from "survey-creator-core/ai";
import "survey-creator-core/ai.css";

const ai = new CreatorAIPlugin(creator, { serviceUrl: "/api/ai" }); // registers itself: creator.getPlugin("ai")
ai.onRequestSending.add((_, o) => { o.headers["X-Demo-Client"] = "ai-assistant-proto"; });
ai.updateOptions({ tabs: ["designer"] });  // every AI button re-evaluates at once
ai.dispose();                              // or creator.removePlugin("ai"): no AI button, toolbar action or panel left
```

**The four option forms** (the "AI setup" bar above the creator switches between them; `?ai=all|survey|designer|choices|off`):

| Option | Forms | Example |
|---|---|---|
| `contexts` | `true`, or context names / context types | `["survey"]`, `["property"]`, `["element", "property:itemvalues"]` |
| `tabs` | tab names (default designer, logic, translation, preview) | `["designer"]` |
| `elements` | class names (descendants count; `"survey"` = the survey's own properties), or `(element) => boolean` | `["dropdown", "checkbox", "radiogroup"]` |
| `properties` | `{ className: [propertyNames] }`, or `(obj, propertyName) => boolean` | `{ selectbase: ["choices"] }` |

**Events** (on the plugin): `onContextButtonShowing` (the last word on every AI button), `onChatOpening` (suggestions,
placeholder; operations can only narrow; `allow = false`), `onRequestSending` (headers, cancel), `onRequestRestrictions`
(narrow only). This app hides the AI button of texts except title and description, adds a company suggestion to page
conversations, and keeps the survey assistant from removing elements on the designer tab.

**Add or modify a context** (`components/ai-contexts.ts`) — no server change: a new context talks to one of the
server's four context types; its `instructions` reach the server as `context.instructions` (appended after the bundle's
instructions, max 2000 characters).

```ts
ai.contexts.register({
  name: "property:sliderRange", contextType: "property", propertyKind: "sliderRange", entryPoints: ["propertyTitle"],
  fits: t => t.element?.getType() === "slider" && ["min", "max", "step"].indexOf(t.propertyName) > -1,
  suggestions: () => ["0 to 100 by 5"],
  operations: () => ["setProperty", "select"],
  instructions: "The value is { min, max, step }; min < max; step > 0 and divides the range.",
  getValue: (creator, t) => ({ min: t.obj.min, max: t.obj.max, step: t.obj.step }),
  check: (creator, t, v) => ({ ok: v.min < v.max && v.step > 0, findings: [], rows: [], value: v }),
  // one undo step; max first when the new range starts above the old max (survey-core clamps min to max)
  write: (creator, t, v) => { if (v.min >= t.obj.max) { t.obj.max = v.max; t.obj.min = v.min; } else { t.obj.min = v.min; t.obj.max = v.max; } t.obj.step = v.step; },
});
const builtIn = ai.contexts.get("element").suggestions;
ai.contexts.modify("element", {
  suggestions: t => (t.element.getType() === "matrixdynamic" ? ["Add a totals row"] : []).concat(builtIn(t)),
});
```
The mock model answers `sliderRange` ("0 to 100 by 5" → `{ min: 0, max: 100, step: 5 }`) and asks back for any other
kind it does not know.

## Run

```sh
# after changing a SurveyJS branch: rebuild what the app links to (siblings of this folder)
cd ../survey-library/packages/survey-core && npm run build
cd ../survey-react-ui && npm run build
cd ../../../survey-creator/packages/survey-creator-core && npm run build   # main + the AI plugin bundle
cd ../survey-creator-react && npm run build
cd ../../../survey-ai-server && npm run build

cd ../ai-assistant-proto
npm install --no-package-lock
SURVEYJS_AI_PROVIDER=mock SURVEYJS_AI_SIGNING_KEY=dev npm run dev   # http://localhost:3010 (delete .next and restart after rebuilding)
```

Click the AI button in the toolbar (survey assistant), or select a question, open **Conditions** and click the AI button
next to an expression editor. The sample survey (`components/sample-survey.json`) has logic of every kind to work
with. Browser console: `resetSurvey()` restores it.

## Model provider (`.env.local`)

| `SURVEYJS_AI_PROVIDER` | Needs | Notes |
|---|---|---|
| `anthropic` | `ANTHROPIC_API_KEY` | `claude-opus-5-5` by default (`SURVEYJS_AI_MODEL` to change), server-side refusal fallback on |
| `openai` | `OPENAI_API_KEY` | `gpt-4.1-mini` by default; for a reasoning model such as `gpt-5.4-mini`, `SURVEYJS_AI_REASONING_EFFORT` (`low`, `medium`, `high`) switches to the Responses API, where the model thinks before it calls a tool |
| `mock` | nothing | deterministic demo model (below) |

Without `SURVEYJS_AI_PROVIDER` the route picks anthropic, then openai, then mock, by which key is set.
`SURVEYJS_AI_SIGNING_KEY` is required (any long random string).

**`.env.local` is set to `mock` right now**: the OpenAI key copied from `ai-expression-test` has no credits left
(`credit_balance_exhausted`), and there is no Anthropic key on this machine. Add a key and change the provider
to see a real model; restart `npm run dev` after editing `.env.local`.

### The mock model
The mock model of `survey-ai-server` (`survey-ai-server/providers/mock`) answers only through the protocol's tools, so everything except the language understanding is
real: signing, `load_instructions` (it loads `explain` before explaining), validation and the automatic fix,
`ask_user`, refusals. It understands phrases like: "18 or older", "lives in Germany or France", "income above 50000"
(asks which income question), "is a student", "unless None is selected in pets", "sum of the amount column of the
expenses matrix", "explain this expression", "write me a cover letter" (refusal), "make it required" (out of scope).
Add **"demo retry"** to a request to make its first suggestion misspell a name: the window shows the automatic fix.

Its survey part is the survey assistant's demo model. Phrases: "add an e-mail question after age",
"add a rating question about overall satisfaction", "add a dropdown question about size with options S, M, L",
"add a page Contact with name, email and phone", "create a customer satisfaction survey", "make income and
householdIncome required", "make all questions on About you required", "show comments only if pets is Dog",
"hide income when employment is Student", "show kidName only if kidAge is above 2", "complete the survey early if
country is Other", "move comments after country", "rename hasKids to hasChildren", "remove petDetails",
"translate the survey into German" (a small dictionary; unknown texts are marked `[de]`), "explain the logic of this
survey", "why is petDetails hidden?". "demo retry" works here too.

## Checks

```sh
node scripts/live-check.mjs        # 28 scenarios (10 expression, 14 survey, 4 filter): real Creator client stack (Node + jsdom) against the running server
node scripts/knowledge-check.mjs   # 8 survey scenarios that need SurveyJS property knowledge (masks, Other item, slider, rating, totals, file types, skip)
node scripts/ui-check.mjs          # drives the page in Chromium, saves screenshots/01..16-*.png
node scripts/ui-check-strong.mjs   # the strong contexts (property kinds, element), screenshots/strong
node scripts/ui-check-plugin.mjs   # the plugin: presets, events, sliderRange, modified context, plugin off/on, screenshots/plugin
```

The server's own tests live in survey-ai-server (npm test there).
