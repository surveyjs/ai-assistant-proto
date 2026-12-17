# Survey Creator AI assistant - PROTO

Next.js app that runs Survey Creator (local builds of the `feature/ai-server-protocol` branches of survey-library and
survey-creator, checked out next to this folder) with the **SurveyJS AI protocol 1.0** (`survey-ai-server`'s
`PROTOCOL.md`): two AI entry points, whose prompts the AI server (survey-ai-server's container behind `/api/ai/step`)
or the browser builds (see "Prompt assemblies"). The app itself calls no model: everything AI is the libraries'
(`survey-core/ai`, `survey-creator-core/ai` and their prompt bundles) and survey-ai-server's.

- **The survey assistant** - the AI button in the Creator toolbar opens a docked panel that builds and changes the
  whole survey: add, change, move and remove pages, panels and questions, logic (conditions, expressions, triggers,
  calculated values, validators), texts and translations, and explanations. It works in the Designer, Logic,
  Translations and Preview tabs and stays open when you switch between them. Changes go into the survey at once
  (protocol `contextType: "survey"`, `mode: "apply"`); one request is one undo step, and its card has **Undo**.
- **The expression assistant** - the AI button next to an expression editor (Conditions) opens the same panel with a
  new conversation about that one property (the chip's x goes back to the whole survey). It writes or explains the
  expression and proposes it; nothing changes before **Accept** (`contextType: "expression"`, `mode: "propose"`).

The AI server is survey-ai-server's container (its branch `feature/container`, checked out next to this folder;
`compose.yaml` here builds it): with the prompt bundles of `survey-core/ai/prompts` and `survey-creator-core/ai/prompts`
it builds the prompts, checks the protocol version and the signatures, calls the model, validates the model's tool
calls and streams SSE. The app's route `app/api/ai/step/route.ts` is the backend in front of it (survey-ai-server's
README, "Run in a container"): it forwards each step with the service token and the user's id - "demo" here; a real
application authorizes the user and limits the rate there - and streams the answer back. All survey logic (context,
tools, validation, retries, Accept/undo) runs in the browser: survey-creator-core for Survey Creator, survey-core for
the Filter Control's AI filter. `new CreatorAIPlugin(creator, { serviceUrl: "/api/ai" })` (components/Creator.tsx)
points the plugin at the route; the Filter Controls of its Preview get the same AI server.

## The AI assistant is a plugin (`survey-creator-core/ai`)

The creator has no AI option or event: everything comes from `CreatorAIPlugin` (its own bundle and CSS, like the
collaboration plugin). See `components/Creator.tsx` and `lib/ai-contexts.ts`.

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

**Add or modify a context** (`lib/ai-contexts.ts`) — no server change: a new context talks to one of the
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

## Prompt assemblies (the **Prompt** switch)

The same plugin, contexts and checks; only the place where the prompt is built differs. The **Prompt** switch of the
"AI setup" bar changes it live (`?prompt=server|chrome|raw`); the Preview takes it when it opens next.
Switching to Server starts a new conversation when the current one has turns: the AI server takes only the turns it
signed.

- **Server** (`CreatorAIPlugin({ serviceUrl: "/api/ai" })`): the browser sends its contexts; the AI server in the
  container builds the prompt and calls the model.
- **Chrome** (`CreatorAIPlugin({ prompts: [surveyCorePrompts, creatorPrompts] })` and `onPrompt`): the browser builds
  the prompt from the same bundles, and Chrome's built-in model answers it on the device (below). No model endpoint,
  no key: the app has no model code. The turns are not signed: the history never leaves the browser.
- **Raw** (the browser's prompt with a person and any chatbot as the model; `?prompt=raw`): no model endpoint and no
  key. The browser shows each prompt as text in a dialog (`components/RawPromptDialog.tsx`): the instructions, the
  tools with their JSON Schemas, the conversation and the answer format (`toTextPrompt` in `lib/raw-prompt.ts`).
  Copy it into a new chat of any chatbot (the text is the whole prompt), paste the chatbot's answer back and Send:
  `fromTextAnswer` (`lib/prompt-text.ts`, shared with Chrome) finds its JSON calls (a ```` ```json ```` block in
  prose, a bare array or one call; `args`, `arguments` or `input`) and passes them to `callback`, and the step core
  checks them as it checks a model's. A wrong call gets the core's retry, which is one more prompt to copy; one message
  of the author can take several prompts (instructions to load, a retry, the next step after the calls ran). Cancel is
  an error the user sees.

### Chrome's built-in model

`lib/chrome-prompt.ts` sends the browser's prompt to the Prompt API's `LanguageModel` (Gemini Nano;
developer.chrome.com/docs/ai/prompt-api): desktop Chrome 148 or later on Windows 10/11, macOS 13+, Linux or a Chromebook
Plus, with 22 GB free on the profile's disk and a GPU with more than 4 GB of VRAM or 16 GB of RAM and 4 cores.

- The instructions and the tools (their JSON Schemas as text, on one line) are the session's system prompt, one session
  per system prompt, cloned for each step of a request; the conversation is the prompt. The Prompt API's own tool use is not
  stable, so the answer is JSON held to a schema of the tools' calls (`responseConstraint`, each call to its tool's
  arguments; a looser one, the tools' names only, where Chrome cannot take it), not repeated as input.
- The bar's **Chrome** is off, with the reason in its tooltip, without the API or with a model the device cannot run;
  when the model is still to download, the click downloads it and the button shows the progress.
- A prompt larger than the session's context window is not sent: the call fails, the chat shows its own error, and the
  bar shows the reason with both numbers. The console logs `[chrome] <context>: <tokens> / <window> tokens` for every
  call. Server takes any size.
- The survey assistant's prompt is small: its context is a summary of the survey (title, counts, page names), not its
  JSON, and the first prompt offers only the reads, `ask_user`, `reply` and `load_instructions`. The model reads what a
  request needs (`search_elements`, `get_outline`, `get_element`) and loads a skill - `add`, `change`, `move-remove`,
  `logic` or `translate` - whose instructions and write tools come into the prompt from its next call on. In Chrome the
  app sets the plugin's `contextTokens` to 1500 (`ai.updateOptions`), so a read returns at most that much; Server and
  Raw keep 6000.
- The sizes of the system prompt in Chrome, at about 4 characters a token: the survey assistant about 2,100 tokens, a
  skill 800-1,400 more; the element assistant about 1,850; an expression about 3,700; a Filter Control about 4,200.
  Whether a request fits the model of a given Chrome, and how well a small model on the device calls the tools, is to
  measure in that Chrome (the console line).

## Run

```sh
# the SurveyJS branches next to this folder: survey-library and survey-creator on feature/ai-server-protocol,
# survey-ai-server on feature/container. After changing one, rebuild what the app and the AI server link to:
cd ../survey-library/packages/survey-core && npm run build && npm run build:ai && npm run build:ai:prompts && npm run build:ai:adapters
cd ../survey-react-ui && npm run build
cd ../../../survey-creator/packages/survey-creator-core && npm run build   # main, the AI plugin and its prompts
cd ../survey-creator-react && npm run build
cd ../../../survey-ai-server && npm install && npm run build                 # the mock model of the checks

cd ../ai-assistant-proto
npm install --no-package-lock
cp .env.example .env.local     # the two secrets (openssl rand -base64 48); SURVEYJS_AI_PROVIDER=mock runs without a model
npm run ai:up                  # packs the library builds into survey-ai-server/vendor, builds and starts the container
npm run dev                    # http://localhost:3010 (delete .next and restart after rebuilding)
```

`npm run ai:up` again after rebuilding a library (the container's prompts must be the browser's) or editing
`.env.local`; `npm run ai:logs` follows the container's JSON log lines (one `usage` line per step, never the user's
text), `npm run ai:down` stops it.

Click the AI button in the toolbar (survey assistant), or select a question, open **Conditions** and click the AI button
next to an expression editor. The sample survey (`lib/sample-survey.json`) has logic of every kind to work
with. Browser console: `resetSurvey()` restores it.

## The AI server's model (`.env.local`)

One file for both sides: `next dev` reads it, and `compose.yaml` gives it to the container.

| Variable | |
|---|---|
| `SURVEYJS_AI_SERVICE_TOKEN` | the app and the container, at least 32 characters: the route sends `Authorization: Bearer <token>` |
| `SURVEYJS_AI_URL` | the app: the container's step, `http://127.0.0.1:8080/step` by default |
| `SURVEYJS_AI_SIGNING_KEY` | the container, at least 32 characters: signs the assistant turns |
| `SURVEYJS_AI_PROVIDER` | the container, required: `anthropic` (`ANTHROPIC_API_KEY`; `claude-opus-5-5` by default), `openai` (`OPENAI_API_KEY` and `SURVEYJS_AI_MODEL`, e.g. `gpt-4.1-mini`) or `mock` (below) |
| `SURVEYJS_AI_MODEL` | the container: the model of the provider |
| `SURVEYJS_AI_OPENAI_REASONING_EFFORT` | the container, openai reasoning models such as `gpt-5.4-mini` (`low`, `medium`, `high`): the Responses API, where the model thinks before it calls a tool |

The container starts only with a complete configuration and lists every problem otherwise (`npm run ai:logs`).
Without the token the route answers 500, without a running container 502, both with `LLM_UNAVAILABLE`: the chat says
the assistant is not available and offers Retry, and the answer's message (the network tab) says what to do.

### The mock model
The mock model of `survey-ai-server` (`survey-ai-server/providers/mock`; the container's `SURVEYJS_AI_PROVIDER=mock`, and in Node for the checks) answers only through the protocol's tools, so everything except the language understanding is
real: signing, `load_instructions` (it loads `explain` before explaining an expression), validation and the automatic fix,
`ask_user`, refusals. It understands phrases like: "18 or older", "lives in Germany or France", "income above 50000"
(asks which income question), "is a student", "unless None is selected in pets", "sum of the amount column of the
expenses matrix", "explain this expression", "write me a cover letter" (refusal), "make it required" (out of scope).
Add **"demo retry"** to a request to make its first suggestion misspell a name: the window shows the automatic fix.

Its survey part is the survey assistant's demo model. Like a real model it reads the survey first (`get_element` of
the survey and of each page the context's summary names), then loads the skill that brings the write tool it needs
(`add`, `change`, `move-remove`, `logic`, `translate`), then writes: a request takes two steps. Phrases: "add an e-mail question after age",
"add a rating question about overall satisfaction", "add a dropdown question about size with options S, M, L",
"add a page Contact with name, email and phone", "create a customer satisfaction survey", "make income and
householdIncome required", "make all questions on About you required", "show comments only if pets is Dog",
"hide income when employment is Student", "show kidName only if kidAge is above 2", "complete the survey early if
country is Other", "move comments after country", "rename hasKids to hasChildren", "remove petDetails",
"translate the survey into German" (a small dictionary; unknown texts are marked `[de]`), "explain the logic of this
survey", "why is petDetails hidden?". "demo retry" works here too.

## Checks

```sh
node scripts/live-check.mjs          # 28 scenarios (10 expression, 14 survey, 4 filter): the real client stacks (Node + jsdom) against the running app and container
node scripts/live-check.mjs --local  # the same 28 with the prompts built in this process and the mock model in Node (no server)
node scripts/raw-prompt-check.mjs    # the Raw text: the prompt as text, the calls read back from a chatbot's answer, the waiting prompts (no server)
node scripts/chrome-prompt-check.mjs # the Chrome prompt: system prompt and schema, the window, the answer, calls at once, no model, a stop - with a stand-in LanguageModel (no server)
node scripts/route-check.mjs         # the route /api/ai/step against a stand-in container: what it forwards, the stream, its errors (no server)
node scripts/knowledge-check.mjs     # 8 survey scenarios that need SurveyJS property knowledge (masks, Other item, slider, rating, totals, file types, skip): a real model in the container
node scripts/ui-check.mjs            # drives the page in Chromium, saves screenshots/01..16-*.png
node scripts/ui-check-strong.mjs     # the strong contexts (property kinds, element), screenshots/strong
node scripts/ui-check-plugin.mjs     # the plugin: presets, events, sliderRange, modified context, plugin off/on, screenshots/plugin
node scripts/ui-check-modes.mjs      # all three prompt modes (Server; Chrome with a stand-in LanguageModel answered by the mock; Raw - the script plays the chatbot with the mock): the survey assistant, a Filter Control in Preview, the Raw dialog's no-calls answer and Cancel, Chrome's download, window and absence, the switch, screenshots/modes
```

The checks against the running app need the container with the mock (`SURVEYJS_AI_PROVIDER=mock`), except knowledge-check. The ui-check scripts take Playwright from `PLAYWRIGHT_PATH` (for example the sibling survey-creator checkout's `node_modules/playwright`); all of them take `--url` for an app on another port.

The AI server's own tests live in survey-ai-server (npm test there).
