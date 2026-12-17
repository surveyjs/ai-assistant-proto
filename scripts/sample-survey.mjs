// The demo survey for the Node scripts: the same JSON the app loads (lib/sample-survey.json).
import fs from "node:fs";

export const sampleSurvey = JSON.parse(fs.readFileSync(new URL("../lib/sample-survey.json", import.meta.url), "utf8"));
