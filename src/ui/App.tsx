import { useSyncExternalStore, type ComponentType } from "react";
import { en } from "./i18n/en";
import { DbSpike } from "./screens/DbSpike";
import { LivePitch } from "./screens/LivePitch";
import { MicCheck } from "./screens/MicCheck";
import { appMicSettings } from "./mic-settings";

/** Tasks 8–10 replace `appMicSettings` with `useRepo().settings`. */
function MicCheckRoute() {
  return <MicCheck settings={appMicSettings} />;
}

/** Placeholder until the warm-up screen lands; the mic check's Continue leads here. */
function WarmupStub() {
  return <h2>{en.warmupTitle}</h2>;
}

const routes: Record<string, ComponentType> = {
  "#/": LivePitch,
  "#/spike/db": DbSpike,
  "#/mic-check": MicCheckRoute,
  "#/warmup": WarmupStub,
};

function subscribeToHash(onChange: () => void) {
  window.addEventListener("hashchange", onChange);
  return () => window.removeEventListener("hashchange", onChange);
}

export function App() {
  const hash = useSyncExternalStore(subscribeToHash, () => window.location.hash);
  const Screen = routes[hash] ?? LivePitch;

  return (
    <>
      <h1>{en.appTitle}</h1>
      <main>
        <Screen />
      </main>
    </>
  );
}
