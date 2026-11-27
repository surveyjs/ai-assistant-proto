"use client";

import { useEffect, useState } from "react";
import { SurveyCreator, SurveyCreatorComponent } from "survey-creator-react";
import "survey-core/survey-core.css";
import "survey-creator-core/survey-creator-core.css";
import { sampleSurvey } from "./sample-survey";

const STORAGE_KEY = "ai-assistant-proto-survey";

function createCreator(): SurveyCreator {
  const creator = new SurveyCreator({
    showTranslationTab: true,
    showLogicTab: true,
    // the only option that switches the AI chat window on: the protocol endpoint of this app
    aiServiceUrl: "/api/ai",
    aiFixAttempts: 1,
  });
  const saved = typeof window !== "undefined" ? window.localStorage.getItem(STORAGE_KEY) : null;
  creator.JSON = saved ? JSON.parse(saved) : sampleSurvey;
  creator.saveSurveyFunc = (no: number, callback: (no: number, ok: boolean) => void) => {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(creator.JSON));
    callback(no, true);
  };
  creator.autoSaveEnabled = true;
  // where a host adds auth headers or redacts the context (PROTO event)
  creator.onAIRequestSending.add((_, options) => {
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
