"use client";

import dynamic from "next/dynamic";

const Creator = dynamic(() => import("@/components/Creator"), { ssr: false });

export default function Page() {
  return (
    <>
      <div style={{ padding: "8px 16px", fontSize: 13, borderBottom: "1px solid #ddd", background: "#fafafa" }}>
        <b>AI assistant PROTO</b> — the AI button in the toolbar opens the survey assistant (add, change, remove, logic,
        translations; Designer, Logic, Translations and Preview tabs). The AI button next to an expression editor
        (<i>Conditions</i>) writes one expression. Console: <code>resetSurvey()</code> restores the sample survey.
      </div>
      <div style={{ flex: "1 1 auto", minHeight: 0 }}>
        <Creator />
      </div>
    </>
  );
}
