import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { audioEngine } from "./audio/engine-instance";
import { measurePipelineLatency } from "./audio/latency-probe";
import { toneGenerator } from "./audio/tone-instance";
import { debugQuery, getAppDb } from "./db/db-instance";
import { isDebugMode, isFakeSinger } from "./debug";
import { installFakeSinger } from "./debug/fake-singer";
import { App } from "./ui/App";
import "./ui/styles.css";

if (isDebugMode()) {
  window.__scai = {
    engine: audioEngine,
    measureLatency: () => measurePipelineLatency(audioEngine),
    tone: toneGenerator,
  };
  const singer = isFakeSinger();
  // Before the first render, so no screen can open the mic first.
  if (singer) window.__scai.singer = installFakeSinger(audioEngine, singer);
  // A failed open is reported on screen by RepoProvider.
  getAppDb().then(
    ({ repo }) => {
      window.__scai!.sql = debugQuery;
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
