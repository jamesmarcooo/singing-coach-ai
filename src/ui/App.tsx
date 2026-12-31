import { useSyncExternalStore, type ComponentType } from "react";
import { audioEngine } from "../audio/engine-instance";
import { en } from "./i18n/en";

function Home() {
  return null;
}

const routes: Record<string, ComponentType> = {
  "#/": Home,
};

function subscribeToHash(onChange: () => void) {
  window.addEventListener("hashchange", onChange);
  return () => window.removeEventListener("hashchange", onChange);
}

/** Temporary (Task 7): starts the shared engine from a click. Task 8 replaces it. */
function DebugStart() {
  return (
    <button
      type="button"
      data-testid="debug-start"
      onClick={() => {
        audioEngine.start().catch((err: unknown) => console.error(err));
      }}
    >
      {en.debugStart}
    </button>
  );
}

export function App({ debug = false }: { debug?: boolean }) {
  const hash = useSyncExternalStore(subscribeToHash, () => window.location.hash);
  const Screen = routes[hash] ?? Home;

  return (
    <>
      <h1>{en.appTitle}</h1>
      <main>
        {debug && <DebugStart />}
        <Screen />
      </main>
    </>
  );
}
