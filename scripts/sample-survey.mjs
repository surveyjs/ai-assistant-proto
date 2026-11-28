// The demo survey for the Node scripts: the same JSON the app loads (components/sample-survey.json).
import fs from "node:fs";

export const sampleSurvey = JSON.parse(fs.readFileSync(new URL("../components/sample-survey.json", import.meta.url), "utf8"));
