import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { audioEngine } from "./audio/engine-instance";
import { measurePipelineLatency } from "./audio/latency-probe";
import { createToneGenerator } from "./audio/tone";
import { isDebugMode } from "./debug";
import { App } from "./ui/App";
import { appMicSettings } from "./ui/mic-settings";

if (isDebugMode()) {
  window.__scai = {
    engine: audioEngine,
    measureLatency: () => measurePipelineLatency(audioEngine),
    tone: createToneGenerator(audioEngine),
    settings: appMicSettings,
  };
}

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
