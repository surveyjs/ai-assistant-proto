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
        {" "}<b>Prompt</b> (the bar): <i>Server</i> - the AI server builds the prompt (the <code>survey-ai-server</code> container behind <code>/api/ai</code>);
        {" "}<i>Chrome</i> - the browser builds it from the same bundles and Chrome&apos;s built-in model answers it on this device (desktop Chrome 148+, no key).
        {" "}<i>Raw</i> - the browser builds it and shows it as text: copy it into any chatbot and paste the chatbot&apos;s answer back (no model endpoint, no key).
      </div>
      <div style={{ flex: "1 1 auto", minHeight: 0 }}>
        <Creator />
      </div>
    </>
  );
}
