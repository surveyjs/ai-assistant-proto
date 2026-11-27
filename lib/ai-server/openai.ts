// The one provider of the PROTO: OpenAI Chat Completions with forced tool use. Another provider is a
// function with the same signature (map the tools, force a tool call, return the calls).
import type { AIProvider, ProviderMessage, ProviderTool } from "./handler";

export function createOpenAIProvider(apiKey: string, model: string): AIProvider {
  return async ({ system, messages, tools, signal }) => {
    const body = {
      model,
      temperature: 0.2,
      tool_choice: "required",
      parallel_tool_calls: true,
      tools: tools.map((t: ProviderTool) => ({ type: "function", function: { name: t.name, description: t.description, parameters: t.parameters } })),
      messages: [{ role: "system", content: system }, ...messages.map(toOpenAI)],
    };
    const res = await fetch("https://api.openai.com/v1/chat/completions", {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${apiKey}` },
      body: JSON.stringify(body),
      signal,
    });
    const data: any = await res.json().catch(() => ({}));
    if (!res.ok) throw Object.assign(new Error(data?.error?.message || `OpenAI HTTP ${res.status}`), { status: res.status });
    const msg = data.choices?.[0]?.message || {};
    const calls = (msg.tool_calls || []).map((c: any) => {
      let args: any;
      try { args = JSON.parse(c.function?.arguments || "{}"); } catch { args = undefined; }
      return { id: c.id, name: c.function?.name, args };
    });
    return {
      toolCalls: calls,
      usage: { inputTokens: data.usage?.prompt_tokens || 0, outputTokens: data.usage?.completion_tokens || 0 },
    };
  };
}

function toOpenAI(m: ProviderMessage): any {
  if (m.role === "assistant") {
    return { role: "assistant", content: null, tool_calls: m.toolCalls.map(c => ({ id: c.id, type: "function", function: { name: c.name, arguments: JSON.stringify(c.args ?? {}) } })) };
  }
  if (m.role === "tool") return { role: "tool", tool_call_id: m.toolCallId, content: m.content };
  return { role: "user", content: m.content };
}
