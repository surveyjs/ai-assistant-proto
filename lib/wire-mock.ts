import type { AIProvider } from "survey-ai-server";

// A test double for /api/llm-raw without a model key: it reads a model API's request back into the neutral prompt (the
// inverse of survey-core/ai/adapters' to*Request), lets the mock model answer, and writes the answer as that API would.
// It proves the wiring - browser -> adapter -> endpoint -> adapter -> plugin - not the API formats: survey-core's
// fixtures and a run with a key do that.
export async function answerAsAPI(api: string, body: any, provider: AIProvider, signal: AbortSignal): Promise<any> {
  const answer = await provider({ ...readRequest(api, body), signal });
  return writeAnswer(api, answer.toolCalls, answer.usage || { inputTokens: 0, outputTokens: 0 });
}

function readRequest(api: string, body: any): { system: string, messages: Array<any>, tools: Array<any> } {
  if (api === "anthropic") {
    return {
      system: body.system,
      tools: body.tools.map((t: any) => ({ name: t.name, description: t.description, parameters: t.input_schema })),
      messages: body.messages.flatMap((turn: any) => turn.role === "assistant"
        ? [{ role: "assistant", toolCalls: turn.content.filter((b: any) => b.type === "tool_use").map((b: any) => ({ id: b.id, name: b.name, args: b.input })) }]
        : turn.content.map((b: any) => b.type === "tool_result" ? { role: "tool", toolCallId: b.tool_use_id, content: b.content } : { role: "user", content: b.text })),
    };
  }
  if (api === "openai-chat") {
    return {
      system: body.messages[0].content,
      tools: body.tools.map((t: any) => ({ name: t.function.name, description: t.function.description, parameters: t.function.parameters })),
      messages: body.messages.slice(1).map((m: any) => m.role === "assistant"
        ? { role: "assistant", toolCalls: m.tool_calls.map((c: any) => ({ id: c.id, name: c.function.name, args: JSON.parse(c.function.arguments) })) }
        : m.role === "tool" ? { role: "tool", toolCallId: m.tool_call_id, content: m.content } : { role: "user", content: m.content }),
    };
  }
  const messages: Array<any> = [];
  body.input.forEach((item: any) => {
    if (item.type === "function_call") {
      const call = { id: item.call_id, name: item.name, args: JSON.parse(item.arguments) };
      const last = messages[messages.length - 1];
      if (!!last && last.role === "assistant") last.toolCalls.push(call); else messages.push({ role: "assistant", toolCalls: [call] });
    } else if (item.type === "function_call_output") {
      messages.push({ role: "tool", toolCallId: item.call_id, content: item.output });
    } else {
      messages.push({ role: "user", content: item.content });
    }
  });
  return { system: body.instructions, tools: body.tools.map((t: any) => ({ name: t.name, description: t.description, parameters: t.parameters })), messages };
}

function writeAnswer(api: string, calls: Array<{ id: string, name: string, args: any }>, usage: { inputTokens: number, outputTokens: number }): any {
  if (api === "anthropic") {
    return { id: "msg_mock", type: "message", role: "assistant", model: "mock", stop_reason: calls.length > 0 ? "tool_use" : "end_turn",
      content: calls.map(c => ({ type: "tool_use", id: c.id, name: c.name, input: c.args })),
      usage: { input_tokens: usage.inputTokens, output_tokens: usage.outputTokens } };
  }
  if (api === "openai-chat") {
    return { id: "chatcmpl-mock", object: "chat.completion", model: "mock",
      choices: [{ index: 0, finish_reason: calls.length > 0 ? "tool_calls" : "stop", message: { role: "assistant", content: null, refusal: null,
        tool_calls: calls.map(c => ({ id: c.id, type: "function", function: { name: c.name, arguments: JSON.stringify(c.args) } })) } }],
      usage: { prompt_tokens: usage.inputTokens, completion_tokens: usage.outputTokens } };
  }
  return { id: "resp_mock", object: "response", status: "completed", error: null, model: "mock",
    output: calls.map(c => ({ type: "function_call", id: "fc_" + c.id, call_id: c.id, name: c.name, arguments: JSON.stringify(c.args), status: "completed" })),
    usage: { input_tokens: usage.inputTokens, output_tokens: usage.outputTokens } };
}
