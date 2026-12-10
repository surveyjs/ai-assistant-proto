"use client";

import { useEffect, useState } from "react";
import { SurveyCreator, SurveyCreatorComponent } from "survey-creator-react";
import { CreatorAIPlugin, aiDefaultTabs } from "survey-creator-core/ai";
import { settings } from "survey-core";
import type { ICreatorAIPluginOptions } from "survey-creator-core/ai";
import "survey-core/survey-core.css";
import "survey-creator-core/survey-creator-core.css";
// the AI plugin's own styles (its own bundle, like collaboration)
import "survey-creator-core/ai.css";
import { sampleSurvey } from "./sample-survey";
import { setupAIContexts } from "./ai-contexts";

// one AI server for the whole page: the Filter Control's AI filter (Preview) and the AI plugin, which takes it by default
settings.ai.serviceUrl = "/api/ai";

const STORAGE_KEY = "ai-assistant-proto-survey";
const PRESET_KEY = "ai-assistant-proto-ai-preset";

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
function createAIPlugin(creator: SurveyCreator, preset: string): CreatorAIPlugin {
  const options = (aiPresets.find(p => p.id === preset) || aiPresets[0]).options;
  const ai = new CreatorAIPlugin(creator, { ...options });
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

function AISetupBar(props: { preset: string, lastPreset: string, onPreset: (id: string) => void, onToggle: () => void }) {
  const off = props.preset === "off";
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
      <button data-preset="toggle" style={button(false)} onClick={props.onToggle}>{off ? "Plugin off - turn on" : "Plugin on - turn off"}</button>
    </div>
  );
}

export default function Creator() {
  const [creator] = useState(createCreator);
  const [preset, setPreset] = useState<string>(initialPreset);
  const [lastPreset, setLastPreset] = useState<string>(() => { const p = initialPreset(); return p === "off" ? "all" : p; });
  const [ai, setAI] = useState<CreatorAIPlugin | undefined>(undefined);
  // the plugin follows the preset: created once, updated in place, disposed when switched off
  useEffect(() => {
    if (preset === "off") {
      if (!!ai) { ai.dispose(); setAI(undefined); }
      return;
    }
    if (!ai || ai.isDisposed) { setAI(createAIPlugin(creator, preset)); return; }
    ai.updateOptions((aiPresets.find(p => p.id === preset) || aiPresets[0]).options);
  }, [preset, ai, creator]);
  useEffect(() => {
    // console / UI-check helpers (set here: StrictMode runs the useState initializer twice)
    (window as any).creator = creator;
    (window as any).aiPlugin = ai;
    (window as any).resetSurvey = () => { window.localStorage.removeItem(STORAGE_KEY); creator.JSON = sampleSurvey; };
  }, [creator, ai]);
  const choose = (id: string) => { setPreset(id); setLastPreset(id); storePreset(id); };
  const toggle = () => {
    const next = preset === "off" ? lastPreset : "off";
    setPreset(next);
    storePreset(next);
  };
  return (
    <div style={{ display: "flex", flexDirection: "column", height: "100%" }}>
      <AISetupBar preset={preset} lastPreset={lastPreset} onPreset={choose} onToggle={toggle} />
      <div style={{ flex: "1 1 auto", minHeight: 0 }}>
        <SurveyCreatorComponent creator={creator} />
      </div>
    </div>
  );
}
