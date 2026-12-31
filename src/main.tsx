import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { audioEngine } from "./audio/engine-instance";
import { isDebugMode } from "./debug";
import { App } from "./ui/App";

const debug = isDebugMode();
if (debug) window.__scai = { engine: audioEngine };

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <App debug={debug} />
  </StrictMode>,
);
