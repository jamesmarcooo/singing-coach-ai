import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { audioEngine } from "./audio/engine-instance";
import { measurePipelineLatency } from "./audio/latency-probe";
import { createToneGenerator } from "./audio/tone";
import { getAppDb } from "./db/db-instance";
import { isDebugMode } from "./debug";
import { App } from "./ui/App";
import "./ui/styles.css";

if (isDebugMode()) {
  window.__scai = {
    engine: audioEngine,
    measureLatency: () => measurePipelineLatency(audioEngine),
    tone: createToneGenerator(audioEngine),
  };
  // A failed open is reported on screen by RepoProvider.
  getAppDb().then(
    ({ repo, client }) => {
      window.__scai!.sql = async (query, params) => (await client.query(query, params)).rows;
      window.__scai!.repo = repo;
    },
    () => {},
  );
}

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
