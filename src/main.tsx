import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { audioEngine } from "./audio/engine-instance";
import { isDebugMode } from "./debug";
import { App } from "./ui/App";

if (isDebugMode()) window.__scai = { engine: audioEngine };

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
