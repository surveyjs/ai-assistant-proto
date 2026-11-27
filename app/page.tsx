"use client";

import dynamic from "next/dynamic";

const Creator = dynamic(() => import("@/components/Creator"), { ssr: false });

export default function Page() {
  return (
    <>
      <div style={{ padding: "8px 16px", fontSize: 13, borderBottom: "1px solid #ddd", background: "#fafafa" }}>
        <b>AI assistant PROTO</b> — select a question, open <i>Conditions</i> (or any expression property) and click the AI
        button next to the editor. Console: <code>resetSurvey()</code> restores the sample survey.
      </div>
      <div style={{ flex: "1 1 auto", minHeight: 0 }}>
        <Creator />
      </div>
    </>
  );
}
