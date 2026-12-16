"use client";

import dynamic from "next/dynamic";

const Creator = dynamic(() => import("@/components/Creator"), { ssr: false });

export default function Page() {
  return (
    <>
      <div style={{ padding: "8px 16px", fontSize: 13, borderBottom: "1px solid #ddd", background: "#fafafa" }}>
        <b>AI assistant PROTO</b> — the AI button in the toolbar opens the survey assistant (add, change, remove, logic,
        translations; Designer, Logic, Translations and Preview tabs). The AI button next to an expression editor
        (<i>Conditions</i>) writes one expression. The AI assistant is a plugin (<code>CreatorAIPlugin</code>): the bar below switches its options live. Console: <code>resetSurvey()</code> restores the sample survey; <code>aiPlugin</code> is the plugin.
        {" "}<b>Prompt</b> (the bar): <i>Server</i> - the AI server's route builds the prompt (<code>survey-ai-server</code>);
        {" "}<i>Local</i> - the browser builds it from the same bundles and <code>onPrompt</code> sends it to <code>/api/llm</code> (development only).
        {" "}<i>Raw</i> - the browser also translates it to the model API (<code>survey-core/ai/adapters</code>) and <code>/api/llm-raw</code> only adds the key (development only).
      </div>
      <div style={{ flex: "1 1 auto", minHeight: 0 }}>
        <Creator />
      </div>
    </>
  );
}
