import fs from "node:fs";
import path from "node:path";
import { describe, expect, test } from "vitest";
import { createAIHandler, type AIProvider } from "./handler";
import { answerProperty } from "./mock-property";

// P8 E2: the server side of the AI plugin's protocol change (context.instructions, custom property kinds)
const bundlePath = path.join(process.cwd(), "node_modules", "survey-creator-core", "ai", "bundle");
const manifest = JSON.parse(fs.readFileSync(path.join(bundlePath, "manifest.json"), "utf8"));
const rootText = fs.readFileSync(path.join(bundlePath, "contexts", "property", "root.md"), "utf8").split("\n")[0];
const itemvaluesText = fs.readFileSync(path.join(bundlePath, "contexts", "property", "itemvalues.md"), "utf8").split("\n")[0];

async function runStep(context: any): Promise<{ status: number, system: string, events: string, logs: Array<any>, data: string }> {
  let system = "";
  let data = "";
  const logs: Array<any> = [];
  const provider: AIProvider = async (input) => {
    system = input.system;
    data = input.messages.map((m: any) => m.content || "").join("\n");
    return { toolCalls: [{ id: "r1", name: "reply", args: { kind: "info", text: "ok" } }], usage: { inputTokens: 0, outputTokens: 0 } };
  };
  const handler = createAIHandler({ provider, signingKey: "test-key", bundlePath, log: e => logs.push(e) });
  const body = {
    protocol: manifest.protocol[0], creatorVersion: manifest.bundleVersion.split("+")[0], bundleVersion: manifest.bundleVersion,
    contextType: "property", mode: "propose", requestId: "q1", conversationId: "c1", step: 0, locale: { ui: "en", editing: "" },
    messages: [{ role: "user", text: "0 to 100 by 5", context }],
  };
  const res = await handler(new Request("http://x/api/ai", { method: "POST", body: JSON.stringify(body) }));
  const events = await res.text();
  return { status: res.status, system, events, logs, data };
}
const propertyContext = (extra: any) => Object.assign({
  kind: "property", propertyKind: "itemvalues", creatorTab: "designer",
  target: { address: { kind: "element", name: "budget" }, type: "slider", name: "budget", propertyName: "max", propertyType: "number", currentValue: { min: 0, max: 10, step: 1 } },
  locales: { creator: "en", survey: "en", editing: "", used: [] }, budget: { contextTokens: 6000, used: 10 },
}, extra);
const heading = "Instructions of this context (from the application)";

describe("server: context.instructions", () => {
  test("appended after the bundle's texts (below the shared safety text), logged by length only", async () => {
    const r = await runStep(propertyContext({ instructions: "Keep min below max." }));
    expect(r.status).toBe(200);
    const at = r.system.indexOf(heading);
    expect(at).toBeGreaterThan(-1);
    expect(r.system.indexOf("Keep min below max.")).toBeGreaterThan(at);
    expect(r.system.indexOf(rootText)).toBeLessThan(at);
    expect(r.system.lastIndexOf("---")).toBeLessThan(at + 1);
    const log = r.logs.find(l => l.event === "context_instructions");
    expect(log).toEqual({ event: "context_instructions", length: 19 });
    expect(JSON.stringify(r.logs)).not.toContain("Keep min below max.");
  });
  test("not repeated (uncut) in the context data the model reads", async () => {
    const r = await runStep(propertyContext({ instructions: "Keep min below max. " + "y".repeat(3000) }));
    expect(r.data).toContain("currentValue");
    expect(r.data).not.toContain("Keep min below max.");
  });
  test("cut to 2000 characters", async () => {
    const r = await runStep(propertyContext({ instructions: "x".repeat(2600) }));
    const part = r.system.substring(r.system.indexOf(heading) + heading.length);
    expect((part.match(/x/g) || []).length).toBe(2000);
    expect(r.logs.find(l => l.event === "context_instructions").length).toBe(2000);
  });
  test("absent when empty or missing", async () => {
    expect((await runStep(propertyContext({ instructions: "" }))).system).not.toContain(heading);
    expect((await runStep(propertyContext({ instructions: "   " }))).system).not.toContain(heading);
    expect((await runStep(propertyContext({}))).system).not.toContain(heading);
  });
});

describe("server: an unknown propertyKind", () => {
  test("is not an error: the property root instructions + context.instructions", async () => {
    const r = await runStep(propertyContext({ propertyKind: "sliderRange", instructions: "The value is { min, max, step }." }));
    expect(r.status).toBe(200);
    expect(r.events).not.toContain("event: error");
    expect(r.system).toContain(rootText);
    expect(r.system).not.toContain(itemvaluesText);
    expect(r.system).toContain("The value is { min, max, step }.");
  });
  test("a known kind keeps its variant", async () => {
    const r = await runStep(propertyContext({ propertyKind: "itemvalues" }));
    expect(r.system).toContain(itemvaluesText);
  });
});

const asData = (v: any) => "<survey_data>\n" + JSON.stringify(v) + "\n</survey_data>";
const ask = (text: string, ctx: any) => answerProperty([{ role: "user", content: asData({ text, context: ctx }) }], ctx);

describe("mock: sliderRange", () => {
  test("proposes { min, max, step } parsed from the text", () => {
    const calls = ask("0 to 100 by 5", propertyContext({ propertyKind: "sliderRange" }));
    expect(calls[0].name).toBe("propose_value");
    expect(calls[0].args.value).toEqual({ min: 0, max: 100, step: 5 });
    expect(calls[0].args.summary).toContain("0");
  });
  test("other phrasings: from/to/step, negative numbers", () => {
    expect(ask("from -10 to 10 step 2", propertyContext({ propertyKind: "sliderRange" }))[0].args.value).toEqual({ min: -10, max: 10, step: 2 });
    expect(ask("range 1-1000 in steps of 50", propertyContext({ propertyKind: "sliderRange" }))[0].args.value).toEqual({ min: 1, max: 1000, step: 50 });
  });
  test("the answer to its question is read (no loop)", () => {
    const ctx = propertyContext({ propertyKind: "sliderRange" });
    const first = ask("Use a finer step", ctx);
    expect(first[0].name).toBe("ask_user");
    const calls = answerProperty([
      { role: "user", content: asData({ text: "Use a finer step", context: ctx }) },
      { role: "assistant", toolCalls: first },
      { role: "user", content: asData({ text: "0 to 100 by 5", answerTo: { toolCallId: first[0].id } }) },
    ], ctx);
    expect(calls[0].name).toBe("propose_value");
    expect(calls[0].args.value).toEqual({ min: 0, max: 100, step: 5 });
  });
  test("no numbers: asks; any other unknown kind: asks too", () => {
    expect(ask("make it nicer", propertyContext({ propertyKind: "sliderRange" }))[0].name).toBe("ask_user");
    const other = ask("do something", propertyContext({ propertyKind: "colorScheme" }));
    expect(other[0].name).toBe("ask_user");
    expect(other[0].args.question).toContain("colorScheme");
  });
});

describe("server: a discarded tool call", () => {
  test("the retry names the schema errors, so the model can fix the call", async () => {
    const asked: string[] = [];
    let calls = 0;
    const provider: AIProvider = async (input) => {
      calls++;
      asked.push(String((input.messages[input.messages.length - 1] as any).content || ""));
      const address = calls === 1 ? { kind: "question", name: "budget" } : { kind: "element", name: "budget" };
      return { toolCalls: [{ id: "a" + calls, name: "ask_user", args: { question: "Which one?", options: [{ id: "budget", label: "budget", address }] } }], usage: { inputTokens: 0, outputTokens: 0 } };
    };
    const logs: Array<any> = [];
    const handler = createAIHandler({ provider, signingKey: "test-key", bundlePath, log: e => logs.push(e) });
    const body = {
      protocol: manifest.protocol[0], creatorVersion: manifest.bundleVersion.split("+")[0], bundleVersion: manifest.bundleVersion,
      contextType: "property", mode: "propose", requestId: "q1", conversationId: "c1", step: 0, locale: { ui: "en", editing: "" },
      messages: [{ role: "user", text: "make it nicer", context: propertyContext({}) }],
    };
    const events = await (await handler(new Request("http://x/api/ai", { method: "POST", body: JSON.stringify(body) }))).text();
    expect(calls).toBe(2);
    expect(asked[1]).toContain("Your previous answer was discarded: ask_user: ");
    expect(asked[1]).toContain("address.kind");
    expect(logs).toContainEqual({ code: "DROPPED", tool: "ask_user", why: "schema" });
    expect(events).toContain("ask_user");
  });
});
