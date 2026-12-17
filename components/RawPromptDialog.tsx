"use client";

import { useRef, useState, useSyncExternalStore } from "react";
import { fromTextAnswer } from "@/lib/prompt-text";
import { rawPromptsSnapshot, subscribeRawPrompts } from "@/lib/raw-prompt";
import type { RawPromptRequest } from "@/lib/raw-prompt";

// The raw variant's dialog (Prompt: Raw): the first prompt waiting for a chatbot - its text to copy, the chatbot's
// answer to paste back. The data-raw-* attributes are for scripts/ui-check-modes.mjs.
export default function RawPromptDialog() {
  const pending = useSyncExternalStore(subscribeRawPrompts, rawPromptsSnapshot, rawPromptsSnapshot);
  if (pending.length === 0) return null;
  // a new prompt is a new panel: its answer, copy mark and error start empty
  return <RawPromptPanel key={pending[0].id} request={pending[0]} waiting={pending.length - 1} />;
}

const button = (primary: boolean, disabled = false): React.CSSProperties => ({
  padding: "5px 14px", border: "1px solid " + (primary ? "#19b394" : "#ccc"), borderRadius: 4, fontSize: 13,
  background: primary ? "#19b394" : "#fff", color: primary ? "#fff" : "#333", cursor: disabled ? "default" : "pointer", opacity: disabled ? 0.5 : 1,
});
const area: React.CSSProperties = {
  width: "100%", boxSizing: "border-box", fontFamily: "Consolas, Menlo, monospace", fontSize: 12, padding: 8,
  border: "1px solid #ccc", borderRadius: 4, resize: "vertical",
};

function RawPromptPanel(props: { request: RawPromptRequest, waiting: number }) {
  const { request } = props;
  const textRef = useRef<HTMLTextAreaElement>(null);
  const [answer, setAnswer] = useState("");
  const [copied, setCopied] = useState(false);
  const [error, setError] = useState("");
  const parsed = answer.trim() ? fromTextAnswer(answer) : undefined;
  const calls = !!parsed && "toolCalls" in parsed ? parsed.toolCalls : undefined;
  const shownError = error || (!!parsed && "error" in parsed ? parsed.error : "");

  const copy = () => {
    const fallback = () => {
      textRef.current?.select();
      document.execCommand("copy");
      setCopied(true);
    };
    if (navigator.clipboard && window.isSecureContext) navigator.clipboard.writeText(request.text).then(() => setCopied(true), fallback);
    else fallback();
  };
  const send = () => {
    const why = request.answer(answer);
    if (why) setError(why);
  };

  return (
    <div data-raw-prompt={request.id} style={{ position: "fixed", inset: 0, zIndex: 10000, background: "rgba(0, 0, 0, 0.35)", display: "flex", alignItems: "center", justifyContent: "center" }}>
      <div role="dialog" aria-label="Raw prompt" style={{ width: "min(960px, 92vw)", maxHeight: "92vh", overflow: "auto", background: "#fff", borderRadius: 6, padding: 16, boxShadow: "0 8px 32px rgba(0, 0, 0, 0.25)", fontSize: 13, display: "flex", flexDirection: "column", gap: 10 }}>
        <div style={{ display: "flex", alignItems: "baseline", gap: 8 }}>
          <b style={{ fontSize: 15 }}>Raw prompt: {request.contextType}</b>
          {props.waiting > 0 && <span style={{ color: "#888" }}>+{props.waiting} waiting</span>}
        </div>
        <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
          <b>1.</b><span style={{ flex: "1 1 auto" }}>Copy the prompt into a new chat of any chatbot ({request.text.length.toLocaleString("en-US")} characters).</span>
          <button data-raw-copy style={button(!copied)} onClick={copy}>{copied ? "Copied" : "Copy"}</button>
        </div>
        <textarea data-raw-text ref={textRef} readOnly value={request.text} style={{ ...area, height: "38vh", background: "#fafafa" }} />
        <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
          <b>2.</b><span>Paste the chatbot&apos;s answer: its JSON block of tool calls.</span>
        </div>
        <textarea data-raw-answer value={answer} placeholder={"```json\n{\"toolCalls\": [{\"name\": \"...\", \"args\": {...}}]}\n```"}
          onChange={e => { setAnswer(e.target.value); setError(""); }} style={{ ...area, height: 140 }} />
        <div style={{ minHeight: 18 }}>
          {!!calls && <span data-raw-calls style={{ color: "#19b394" }}>Calls found: {calls.map(c => c.name).join(", ")}</span>}
          {!calls && !!shownError && <span data-raw-error style={{ color: "#e60a3e" }}>{shownError}</span>}
        </div>
        <div style={{ display: "flex", justifyContent: "flex-end", gap: 8 }}>
          <button data-raw-cancel style={button(false)} onClick={() => request.cancel()}>Cancel</button>
          <button data-raw-send style={button(true, !calls)} disabled={!calls} onClick={send}>Send</button>
        </div>
      </div>
    </div>
  );
}
