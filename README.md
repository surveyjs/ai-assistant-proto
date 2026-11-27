# Survey Creator AI assistant - PROTO

Next.js app that runs Survey Creator (local build of the `feature/ai-assistant-proto` branch of
`C:\survey.js\LibAI2\survey-creator`) with the **Creator AI protocol 1.0** (`promts/ai-assistant-proto/PROTOCOL.md`):
the AI button of an expression property opens the AI chat window, which talks to `/api/ai/step` in this app.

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

Select a question, open **Conditions** (or any expression property) and click the AI button next to the editor.
Browser console: `resetSurvey()` restores the sample survey.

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

## Checks

```sh
node scripts/live-check.mjs        # 10 scenarios: real Creator client stack (Node + jsdom) against the running server
node scripts/ui-check.mjs          # drives the page in Chromium, saves screenshots/01..08-*.png
```
