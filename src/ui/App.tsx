import { useSyncExternalStore, type ComponentType } from "react";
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

export function App() {
  const hash = useSyncExternalStore(subscribeToHash, () => window.location.hash);
  const Screen = routes[hash] ?? Home;

  return (
    <>
      <h1>{en.appTitle}</h1>
      <main>
        <Screen />
      </main>
    </>
  );
}
