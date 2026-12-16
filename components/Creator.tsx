"use client";

import { useEffect, useState } from "react";
import { SurveyCreator, SurveyCreatorComponent } from "survey-creator-react";
import { CreatorAIPlugin, aiDefaultTabs } from "survey-creator-core/ai";
import type { ICreatorAIPluginOptions } from "survey-creator-core/ai";
import { surveyCorePrompts } from "survey-core/ai/prompts";
import { creatorPrompts } from "survey-creator-core/ai/prompts";
import "survey-core/survey-core.css";
import "survey-creator-core/survey-creator-core.css";
// the AI plugin's own styles (its own bundle, like collaboration)
import "survey-creator-core/ai.css";
import { sampleSurvey } from "./sample-survey";
import { setupAIContexts } from "./ai-contexts";
import { absentText, chromeModelStatus, onChromeReport, prepareChromeModel, sendPromptToChromeModel, unavailableText } from "./chrome-prompt";
import type { ChromeModelStatus } from "./chrome-prompt";
import { rawPrompts, sendPromptToChatbot } from "./raw-prompt";
import RawPromptDialog from "./RawPromptDialog";

// The two prompt assemblies of one API. Server: the AI server (/api/ai, the survey-ai-server container) builds the
// prompts; the plugin's steps and the Filter Controls of its Preview go there. Local: the browser builds them from the
// same bundles, and onPrompt has them answered - by Chrome's built-in model, or (Raw) by a person with any chatbot.
const serviceUrl = "/api/ai";
const aiPrompts = [surveyCorePrompts, creatorPrompts];
// the model call of the local assembly: the prompt to Chrome's built-in model (chrome-prompt.ts), or (raw) the prompt
// as text for a person to copy into any chatbot and its answer pasted back (RawPromptDialog); the Prompt switch sets
// it, onPrompt reads it
const transport = { raw: false };

const STORAGE_KEY = "ai-assistant-proto-survey";
const PRESET_KEY = "ai-assistant-proto-ai-preset";
const LOCAL_KEY = "ai-assistant-proto-ai-local";
const RAW_KEY = "ai-assistant-proto-ai-raw";

// The presets of the "AI setup" bar: each is one ai.updateOptions(...) call. Every preset sets every option, so
// switching between them never keeps a value of the previous one.
const allOptions: ICreatorAIPluginOptions = { contexts: true, tabs: aiDefaultTabs, elements: undefined, properties: undefined };
export const aiPresets: Array<{ id: string, title: string, options: ICreatorAIPluginOptions }> = [
  { id: "all", title: "All contexts", options: allOptions },
  { id: "survey", title: "Survey assistant only", options: { ...allOptions, contexts: ["survey"] } },
  { id: "designer", title: "Designer tab only", options: { ...allOptions, tabs: ["designer"] } },
  { id: "choices", title: "Choice questions only", options: { ...allOptions, elements: ["dropdown", "checkbox", "radiogroup"], properties: { selectbase: ["choices"] } } },
];

function createCreator(): SurveyCreator {
  const creator = new SurveyCreator({
    showTranslationTab: true,
    showLogicTab: true,
    aiFixAttempts: 1,
  });
  const saved = typeof window !== "undefined" ? window.localStorage.getItem(STORAGE_KEY) : null;
  creator.JSON = saved ? JSON.parse(saved) : sampleSurvey;
  creator.saveSurveyFunc = (no: number, callback: (no: number, ok: boolean) => void) => {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(creator.JSON));
    callback(no, true);
  };
  creator.autoSaveEnabled = true;
  return creator;
}

// The AI assistant is a plugin: the creator itself has no AI option. Off = ai.dispose(); on = a new plugin.
function createAIPlugin(creator: SurveyCreator, preset: string, local: boolean): CreatorAIPlugin {
  const options = (aiPresets.find(p => p.id === preset) || aiPresets[0]).options;
  const ai = new CreatorAIPlugin(creator, { ...options, serviceUrl, prompts: local ? aiPrompts : undefined });
  // the local assembly's model call is the application's; the plugin raises onPrompt only when it has prompts
  ai.onPrompt.add((_, o) => { if (transport.raw) sendPromptToChatbot(o); else void sendPromptToChromeModel(o); });
  // where a host adds auth headers or redacts the context
  ai.onRequestSending.add((_, o) => {
    o.headers["X-Demo-Client"] = "ai-assistant-proto";
  });
  setupAIContexts(ai);
  return ai;
}

// the preset from the URL (?ai=survey, ?ai=off) wins over the stored one, so a check can open a preset directly
function initialPreset(): string {
  if (typeof window === "undefined") return "all";
  const fromUrl = new URLSearchParams(window.location.search).get("ai");
  const value = fromUrl || window.localStorage.getItem(PRESET_KEY) || "all";
  return value === "off" || aiPresets.some(p => p.id === value) ? value : "all";
}
function storePreset(value: string): void {
  window.localStorage.setItem(PRESET_KEY, value);
  const url = new URL(window.location.href);
  url.searchParams.set("ai", value);
  window.history.replaceState(null, "", url.toString());
}
// the assembly from the URL (?local=1 or 0) wins over the stored one
function initialLocal(): boolean {
  if (typeof window === "undefined") return false;
  const fromUrl = new URLSearchParams(window.location.search).get("local");
  return (fromUrl !== null ? fromUrl : window.localStorage.getItem(LOCAL_KEY)) === "1";
}
function storeLocal(value: boolean): void {
  window.localStorage.setItem(LOCAL_KEY, value ? "1" : "0");
  const url = new URL(window.location.href);
  url.searchParams.set("local", value ? "1" : "0");
  window.history.replaceState(null, "", url.toString());
}
// the raw variant of the local assembly (?raw=1: the prompt as text for a chatbot; else Chrome's built-in model)
function initialRaw(): boolean {
  if (typeof window === "undefined") return false;
  const fromUrl = new URLSearchParams(window.location.search).get("raw");
  return (fromUrl !== null ? fromUrl : window.localStorage.getItem(RAW_KEY)) === "1";
}
function storeRaw(value: boolean): void {
  window.localStorage.setItem(RAW_KEY, value ? "1" : "");
  const url = new URL(window.location.href);
  if (value) url.searchParams.set("raw", "1"); else url.searchParams.delete("raw");
  window.history.replaceState(null, "", url.toString());
}

// The Prompt bar's Chrome: unknown until checked; absent or unavailable cannot be chosen; a click on a model to
// download starts the download (it needs the click) and shows its progress
function chromeTitle(status: ChromeModelStatus | undefined): string {
  if (status === "absent") return absentText;
  if (status === "unavailable") return unavailableText;
  if (status === "downloadable") return "The browser builds the prompt; Chrome's built-in model answers it. A click downloads the model.";
  if (status === "downloading") return "Chrome's built-in model is downloading.";
  return "The browser builds the prompt; Chrome's built-in model answers it on this device.";
}

function AISetupBar(props: { preset: string, lastPreset: string, onPreset: (id: string) => void, onToggle: () => void, local: boolean, raw: boolean, onMode: (local: boolean, raw: boolean) => void,
  chrome: ChromeModelStatus | undefined, chromeProgress: number | undefined, chromeError: string, onChrome: () => void }) {
  const off = props.preset === "off";
  const chromeOff = props.chrome === "absent" || props.chrome === "unavailable";
  const button = (active: boolean): React.CSSProperties => ({
    padding: "3px 10px", border: "1px solid " + (active ? "#19b394" : "#ccc"), borderRadius: 4, cursor: "pointer",
    background: active ? "#19b394" : "#fff", color: active ? "#fff" : "#333", fontSize: 12,
  });
  return (
    <div className="demo-ai-setup" style={{ display: "flex", gap: 6, alignItems: "center", padding: "6px 16px", borderBottom: "1px solid #ddd", fontSize: 12 }}>
      <b style={{ marginRight: 4 }}>AI setup</b>
      {aiPresets.map(p => (
        <button key={p.id} data-preset={p.id} disabled={off} style={{ ...button(!off && props.preset === p.id), opacity: off ? 0.5 : 1 }}
          onClick={() => props.onPreset(p.id)}>{p.title}</button>
      ))}
      <span style={{ flex: "1 1 auto" }}></span>
      {!!props.chromeError && props.local && !props.raw &&
        <span data-chrome-error title={props.chromeError} style={{ color: "#e60a3e", maxWidth: 420, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{props.chromeError}</span>}
      <b style={{ marginRight: 4 }}>Prompt</b>
      <button data-mode="server" style={button(!props.local)} onClick={() => props.onMode(false, false)}>Server</button>
      <button data-mode="chrome" disabled={chromeOff} title={chromeTitle(props.chrome)} style={{ ...button(props.local && !props.raw), opacity: chromeOff ? 0.5 : 1 }}
        onClick={props.onChrome}>{props.chromeProgress !== undefined ? `Chrome ${Math.round(props.chromeProgress * 100)}%` : "Chrome"}</button>
      <button data-mode="raw" style={button(props.local && props.raw)} onClick={() => props.onMode(true, true)}>Raw</button>
      <span style={{ width: 12 }}></span>
      <button data-preset="toggle" style={button(false)} onClick={props.onToggle}>{off ? "Plugin off - turn on" : "Plugin on - turn off"}</button>
    </div>
  );
}

export default function Creator() {
  const [creator] = useState(createCreator);
  const [preset, setPreset] = useState<string>(initialPreset);
  const [lastPreset, setLastPreset] = useState<string>(() => { const p = initialPreset(); return p === "off" ? "all" : p; });
  const [ai, setAI] = useState<CreatorAIPlugin | undefined>(undefined);
  const [local, setLocal] = useState<boolean>(initialLocal);
  const [raw, setRaw] = useState<boolean>(initialRaw);
  useEffect(() => { transport.raw = local && raw; }, [local, raw]);
  const [chrome, setChrome] = useState<ChromeModelStatus | undefined>(undefined);
  const [chromeProgress, setChromeProgress] = useState<number | undefined>(undefined);
  // the reason of the built-in model's last error: the chat shows its own text
  const [chromeError, setChromeError] = useState<string>("");
  useEffect(() => {
    chromeModelStatus().then(setChrome);
    onChromeReport(setChromeError);
    return () => onChromeReport(undefined);
  }, []);
  // the plugin follows the preset: created once, updated in place, disposed when switched off
  useEffect(() => {
    if (preset === "off") {
      if (!!ai) { ai.dispose(); setAI(undefined); }
      return;
    }
    if (!ai || ai.isDisposed) { setAI(createAIPlugin(creator, preset, local)); return; }
    ai.updateOptions((aiPresets.find(p => p.id === preset) || aiPresets[0]).options);
  }, [preset, ai, creator]);
  // the assembly follows the switch in place: prompts on (local) or off (the AI server); Preview takes it when it opens next.
  // To the AI server, a conversation that has turns starts again: the server takes only the turns it signed, and the
  // turns built in the browser are not signed
  useEffect(() => {
    if (!ai || ai.isDisposed || ai.isLocal === local) return;
    ai.updateOptions({ prompts: local ? aiPrompts : null });
    const panel = ai.panel;
    const chat = panel.chat;
    if (local || !chat || chat.isDisposed || !chat.hasMessages) return;
    const visible = panel.visible;
    if (!!panel.startSurveyConversation()) {
      panel.visible = visible;
    } else {
      // no survey conversation here (the contexts option): the old one goes, the toolbar or an AI button starts the next
      panel.close();
      chat.dispose();
    }
  }, [local, ai]);
  useEffect(() => {
    // console / UI-check helpers (set here: StrictMode runs the useState initializer twice)
    (window as any).creator = creator;
    (window as any).aiPlugin = ai;
    // the prompts waiting for a chatbot's answer (Prompt: Raw)
    (window as any).rawPrompts = rawPrompts;
    (window as any).resetSurvey = () => { window.localStorage.removeItem(STORAGE_KEY); creator.JSON = sampleSurvey; };
  }, [creator, ai]);
  const choose = (id: string) => { setPreset(id); setLastPreset(id); storePreset(id); };
  const chooseMode = (value: boolean, rawText: boolean) => { setLocal(value); storeLocal(value); setRaw(rawText); storeRaw(rawText); };
  const chooseChrome = () => {
    chooseMode(true, false);
    if (chrome !== "downloadable" && chrome !== "downloading") return;
    setChromeProgress(0);
    // create() runs in this click: the download needs the user's activation
    prepareChromeModel(setChromeProgress).then(
      () => { setChromeProgress(undefined); setChrome("available"); },
      (e: Error) => { setChromeProgress(undefined); console.error("[chrome]", e); chromeModelStatus().then(setChrome); });
  };
  const toggle = () => {
    const next = preset === "off" ? lastPreset : "off";
    setPreset(next);
    storePreset(next);
  };
  return (
    <div style={{ display: "flex", flexDirection: "column", height: "100%" }}>
      <AISetupBar preset={preset} lastPreset={lastPreset} onPreset={choose} onToggle={toggle} local={local} raw={raw} onMode={chooseMode}
        chrome={chrome} chromeProgress={chromeProgress} chromeError={chromeError} onChrome={chooseChrome} />
      <div style={{ flex: "1 1 auto", minHeight: 0 }}>
        <SurveyCreatorComponent creator={creator} />
      </div>
      <RawPromptDialog />
    </div>
  );
}
