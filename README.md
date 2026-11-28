# Survey Creator AI assistant - PROTO

Next.js app that runs Survey Creator (local build of the `feature/ai-assistant-proto` branch of
`C:\survey.js\LibAI2\survey-creator`) with the **Creator AI protocol 1.0** (`promts/ai-assistant-proto/PROTOCOL.md`):
two AI entry points talk to `/api/ai/step` in this app:

- **The survey assistant** - the AI button in the Creator toolbar opens a docked panel that builds and changes the
  whole survey: add, change, move and remove pages, panels and questions, logic (conditions, expressions, triggers,
  calculated values, validators), texts and translations, and explanations. It works in the Designer, Logic,
  Translations and Preview tabs and stays open when you switch between them. Changes go into the survey at once
  (protocol `contextType: "survey"`, `mode: "apply"`); one request is one undo step, and its card has **Undo**.
- **The expression assistant** - the AI button next to an expression editor (Conditions) opens the same panel with a
  new conversation about that one property (the chip's x goes back to the whole survey). It writes or explains the
  expression and proposes it; nothing changes before **Accept** (`contextType: "expression"`, `mode: "propose"`).

The server is one route plus a small handler (`lib/ai-server/`): it loads the instruction bundle that ships in
`survey-creator-core/ai-bundle`, checks versions and signatures, calls the model with forced tool use, validates the
model's tool calls, and streams SSE. All survey logic (context, tools, validation, retries, Accept/undo) runs in the
browser, in survey-creator-core.

## Run

```sh
# after changing the creator branch: rebuild what the app links to
cd C:/survey.js/LibAI2/survey-creator/packages/survey-creator-core && npm run build:main
cd ../survey-creator-react && npm run build

cd C:/survey.js/Examples/ai-assistant-proto
npm install
npm run dev            # http://localhost:3010 (restart it after rebuilding the creator packages)
```

Click the AI button in the toolbar (survey assistant), or select a question, open **Conditions** and click the AI button
next to an expression editor. The sample survey (`components/sample-survey.json`) has logic of every kind to work
with. Browser console: `resetSurvey()` restores it.

## Model provider (`.env.local`)

| `SURVEYJS_AI_PROVIDER` | Needs | Notes |
|---|---|---|
| `anthropic` | `ANTHROPIC_API_KEY` | `claude-opus-5-5` by default (`SURVEYJS_AI_MODEL` to change), server-side refusal fallback on |
| `openai` | `OPENAI_API_KEY` | `gpt-4.1-mini` by default |
| `mock` | nothing | deterministic demo model (below) |

Without `SURVEYJS_AI_PROVIDER` the route picks anthropic, then openai, then mock, by which key is set.
`SURVEYJS_AI_SIGNING_KEY` is required (any long random string).

**`.env.local` is set to `mock` right now**: the OpenAI key copied from `ai-expression-test` has no credits left
(`credit_balance_exhausted`), and there is no Anthropic key on this machine. Add a key and change the provider
to see a real model; restart `npm run dev` after editing `.env.local`.

### The mock model
`lib/ai-server/mock.ts` answers only through the protocol's tools, so everything except the language understanding is
real: signing, `load_instructions` (it loads `explain` before explaining), validation and the automatic fix,
`ask_user`, refusals. It understands phrases like: "18 or older", "lives in Germany or France", "income above 50000"
(asks which income question), "is a student", "unless None is selected in pets", "sum of the amount column of the
expenses matrix", "explain this expression", "write me a cover letter" (refusal), "make it required" (out of scope).
Add **"demo retry"** to a request to make its first suggestion misspell a name: the window shows the automatic fix.

`lib/ai-server/mock-survey.ts` is the survey assistant's demo model. Phrases: "add an e-mail question after age",
"add a rating question about overall satisfaction", "add a dropdown question about size with options S, M, L",
"add a page Contact with name, email and phone", "create a customer satisfaction survey", "make income and
householdIncome required", "make all questions on About you required", "show comments only if pets is Dog",
"hide income when employment is Student", "show kidName only if kidAge is above 2", "complete the survey early if
country is Other", "move comments after country", "rename hasKids to hasChildren", "remove petDetails",
"translate the survey into German" (a small dictionary; unknown texts are marked `[de]`), "explain the logic of this
survey", "why is petDetails hidden?". "demo retry" works here too.

## Checks

```sh
node scripts/live-check.mjs        # 24 scenarios (10 expression, 14 survey): real Creator client stack (Node + jsdom) against the running server
node scripts/ui-check.mjs          # drives the page in Chromium, saves screenshots/01..16-*.png
```
