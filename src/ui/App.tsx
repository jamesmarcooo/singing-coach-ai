import { useSyncExternalStore, type ComponentType } from "react";
import { en } from "./i18n/en";
import { DbSpike } from "./screens/DbSpike";
import { LivePitch } from "./screens/LivePitch";

const routes: Record<string, ComponentType> = {
  "#/": LivePitch,
  "#/spike/db": DbSpike,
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
