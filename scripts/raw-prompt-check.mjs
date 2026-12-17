// The raw variant's text (Prompt: Raw): the prompt as text for a chatbot, the calls read back from a chatbot's answer,
// and the waiting prompts (an answer, a cancel, a stop). No server, no browser: Node strips the types of
// lib/raw-prompt.ts and lib/prompt-text.ts themselves.
// Usage: node scripts/raw-prompt-check.mjs
const { toTextPrompt, sendPromptToChatbot, rawPrompts, cancelledText } = await import("../lib/raw-prompt.ts");
const { fromTextAnswer, noCallsText } = await import("../lib/prompt-text.ts");

const results = [];
const check = (name, ok, detail) => { results.push(ok); console.log(`${ok ? "PASS" : "FAIL"}  ${name}${!ok && detail ? "  " + detail : ""}`); };
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

const prompt = {
  system: "You edit SurveyJS surveys.\n\n# Rules\nUse ```json``` in the reply text only.",
  tools: [
    { name: "add_question", description: "Adds a question.", parameters: { type: "object", properties: { name: { type: "string" } }, required: ["name"] } },
    { name: "reply", description: "Answers the user.", parameters: { type: "object", properties: { text: { type: "string" } }, required: ["text"] } },
  ],
  messages: [
    { role: "user", content: "add an e-mail question after age" },
    { role: "assistant", toolCalls: [{ id: "call_1", name: "add_question", args: { name: "email" } }] },
    { role: "tool", toolCallId: "call_1", content: "{\"ok\":true,\"note\":\"```\"}" },
  ],
};

// the text
const text = toTextPrompt(prompt);
check("text: the system prompt", text.includes("You edit SurveyJS surveys.") && text.includes("<instructions>"));
check("text: every tool with its schema", text.includes("<tool name=\"add_question\">") && text.includes("<tool name=\"reply\">") && text.includes("\"required\": [\n    \"name\"\n  ]"));
check("text: the user's message", text.includes("<user>\nadd an e-mail question after age\n</user>"));
check("text: the assistant's calls", text.includes("<assistant>") && text.includes("\"id\": \"call_1\""));
check("text: the tool result with its call id", text.includes("<tool_result id=\"call_1\">") && text.includes("\"note\":\"```\""));
check("text: the answer format comes last", text.lastIndexOf("<answer_format>") > text.lastIndexOf("</conversation>") && text.trimEnd().endsWith("</answer_format>"));

// the answers
const one = [{ name: "add_question", args: { name: "email" } }];
check("answer: a JSON block in prose", same(fromTextAnswer("Sure! Here you go:\n\n```json\n{\"toolCalls\": [{\"name\": \"add_question\", \"args\": {\"name\": \"email\"}}]}\n```\n\nAnything else?"), { toolCalls: one }));
check("answer: a bare array", same(fromTextAnswer("[{\"name\": \"add_question\", \"args\": {\"name\": \"email\"}}]"), { toolCalls: one }));
check("answer: one call", same(fromTextAnswer("{\"name\": \"add_question\", \"args\": {\"name\": \"email\"}}"), { toolCalls: one }));
check("answer: JSON in prose with no block", same(fromTextAnswer("The calls: {\"toolCalls\": [{\"name\": \"add_question\", \"args\": {\"name\": \"email\"}}]} - done."), { toolCalls: one }));
check("answer: arguments as JSON text, an id kept", same(fromTextAnswer("```\n[{\"id\": \"c7\", \"name\": \"add_question\", \"arguments\": \"{\\\"name\\\": \\\"email\\\"}\"}]\n```"), { toolCalls: [{ name: "add_question", args: "{\"name\": \"email\"}", id: "c7" }] }));
check("answer: input instead of args", same(fromTextAnswer("{\"name\": \"add_question\", \"input\": {\"name\": \"email\"}}"), { toolCalls: one }));
check("answer: an OpenAI-style call", same(fromTextAnswer("{\"tool_calls\": [{\"id\": \"c1\", \"function\": {\"name\": \"add_question\", \"arguments\": {\"name\": \"email\"}}}]}"), { toolCalls: [{ name: "add_question", args: { name: "email" }, id: "c1" }] }));
check("answer: no args is {}", same(fromTextAnswer("{\"name\": \"reply\"}"), { toolCalls: [{ name: "reply", args: {} }] }));
check("answer: the last valid block wins", same(fromTextAnswer("First:\n```json\n{\"name\": \"reply\", \"args\": {\"text\": \"a\"}}\n```\nFixed:\n```json\n{\"name\": \"add_question\", \"args\": {\"name\": \"email\"}}\n```"), { toolCalls: one }));
check("answer: a broken last block falls back to an earlier one", same(fromTextAnswer("```json\n{\"name\": \"add_question\", \"args\": {\"name\": \"email\"}}\n```\n```json\n{\"name\": \n```"), { toolCalls: one }));
check("answer: two calls", fromTextAnswer("```json\n{\"toolCalls\": [{\"name\": \"add_question\", \"args\": {}}, {\"name\": \"reply\", \"args\": {\"text\": \"ok\"}}]}\n```").toolCalls?.length === 2);
check("answer: plain text is an error", same(fromTextAnswer("Sorry, I can't help with that."), { error: noCallsText }));
check("answer: empty is an error", "error" in fromTextAnswer("   "));
check("answer: a call without a name is an error", "error" in fromTextAnswer("{\"toolCalls\": [{\"args\": {}}]}"));
check("answer: no calls is an error", "error" in fromTextAnswer("{\"toolCalls\": []}"));
check("answer: JSON that is not a call is an error", "error" in fromTextAnswer("{\"survey\": {\"pages\": []}}"));

// the waiting prompts
function event() {
  const controller = new AbortController();
  const answers = [];
  return { controller, answers, options: { prompt, contextType: "survey", request: { step: 0 }, signal: controller.signal, callback: a => answers.push(a) } };
}
{
  const e = event();
  sendPromptToChatbot(e.options);
  check("queue: the prompt waits with its text", rawPrompts.length === 1 && rawPrompts[0].text === text && rawPrompts[0].contextType === "survey");
  const why = rawPrompts[0].answer("I think you should add a question.");
  check("queue: an answer with no calls stays and says why", why === noCallsText && rawPrompts.length === 1 && e.answers.length === 0);
  const request = rawPrompts[0];
  check("queue: an answer with calls goes to the callback", request.answer("```json\n[{\"name\": \"add_question\", \"args\": {\"name\": \"email\"}}]\n```") === "" && same(e.answers, [{ toolCalls: one }]) && rawPrompts.length === 0);
  request.cancel();
  request.answer("{\"name\": \"reply\"}");
  check("queue: a settled prompt takes nothing more", e.answers.length === 1);
}
{
  const e = event();
  sendPromptToChatbot(e.options);
  rawPrompts[0].cancel();
  check("queue: cancel is an error the user sees", same(e.answers, [{ error: cancelledText }]) && rawPrompts.length === 0);
}
{
  const a = event();
  const b = event();
  sendPromptToChatbot(a.options);
  sendPromptToChatbot(b.options);
  check("queue: two prompts wait in order", rawPrompts.length === 2 && rawPrompts[0].id < rawPrompts[1].id);
  a.controller.abort();
  check("queue: a stop takes its prompt away with no callback", rawPrompts.length === 1 && a.answers.length === 0);
  rawPrompts[0].cancel();
  check("queue: the other one still answers", b.answers.length === 1 && rawPrompts.length === 0);
}
{
  const e = event();
  e.controller.abort();
  sendPromptToChatbot(e.options);
  check("queue: a prompt stopped before it came does not wait", rawPrompts.length === 0 && e.answers.length === 0);
}

const passed = results.filter(Boolean).length;
console.log(`\n${passed}/${results.length} checks passed`);
process.exit(passed === results.length ? 0 : 1);
