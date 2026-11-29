"use client";

import { useEffect, useState } from "react";
import { SurveyCreator, SurveyCreatorComponent } from "survey-creator-react";
import { CreatorAIPlugin } from "survey-creator-core/ai";
import "survey-core/survey-core.css";
import "survey-creator-core/survey-creator-core.css";
// the AI plugin's own styles (its own bundle, like collaboration)
import "survey-creator-core/ai.css";
import { sampleSurvey } from "./sample-survey";

const STORAGE_KEY = "ai-assistant-proto-survey";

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
  // the AI assistant is a plugin: the creator itself has no AI option
  const ai = new CreatorAIPlugin(creator, { serviceUrl: "/api/ai" });
  // where a host adds auth headers or redacts the context
  ai.onRequestSending.add((_, options) => {
    options.headers["X-Demo-Client"] = "ai-assistant-proto";
  });
  return creator;
}

export default function Creator() {
  const [creator] = useState(createCreator);
  useEffect(() => {
    // console helpers (set here: StrictMode runs the useState initializer twice)
    (window as any).creator = creator;
    (window as any).resetSurvey = () => { window.localStorage.removeItem(STORAGE_KEY); creator.JSON = sampleSurvey; };
  }, [creator]);
  return <SurveyCreatorComponent creator={creator} />;
}
