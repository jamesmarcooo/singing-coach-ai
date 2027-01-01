import {
  lazy,
  Suspense,
  useEffect,
  useState,
  useSyncExternalStore,
  type ComponentType,
  type ReactNode,
} from "react";
import { en } from "../i18n/en";
import { redirect } from "./navigate";
import { RepoProvider, useRepo } from "./RepoProvider";
import { Baseline } from "./screens/Baseline";
import { BaselineResult } from "./screens/BaselineResult";
import { Home } from "./screens/Home";
import { LivePitch } from "./screens/LivePitch";
import { MicCheck } from "./screens/MicCheck";
import { RangeResult } from "./screens/RangeResult";
import { RangeTest } from "./screens/RangeTest";
import { Settings } from "./screens/Settings";
import { Warmup } from "./screens/Warmup";
import { Welcome } from "./screens/Welcome";

// Lazy, so the storage spike stays out of the main bundle (ADR-0001).
const DbSpike = lazy(() => import("./screens/DbSpike").then((m) => ({ default: m.DbSpike })));

function MicCheckRoute() {
  return <MicCheck settings={useRepo().settings} />;
}

/** The range test's warm-up: done or skipped, it goes on to the range test. */
function RangeWarmupRoute() {
  return <Warmup next="#/range" />;
}

const routes: Record<string, ComponentType> = {
  "#/": Home,
  "#/welcome": Welcome,
  "#/practice": LivePitch,
  "#/settings": Settings,
  "#/mic-check": MicCheckRoute,
  "#/warmup": Warmup,
  "#/warmup/range": RangeWarmupRoute,
  "#/range": RangeTest,
  "#/range/result": RangeResult,
  "#/baseline": Baseline,
  "#/baseline/result": BaselineResult,
  "#/spike/db": DbSpike,
};

/** Routes that send a learner who hasn't done the first run to the welcome screen. */
const NEEDS_FIRST_RUN = new Set(["#/", "#/practice", "#/range", "#/range/result"]);

function FirstRunGate({ children }: { children: ReactNode }) {
  const repo = useRepo();
  const [state, setState] = useState<"checking" | "done" | "failed">("checking");

  useEffect(() => {
    let active = true;
    repo.settings.get("firstRunDoneAt").then(
      (doneAt) => {
        if (!active) return;
        if (doneAt) setState("done");
        else redirect("#/welcome");
      },
      () => {
        if (active) setState("failed");
      },
    );
    return () => {
      active = false;
    };
  }, [repo]);

  if (state === "failed") return <p role="alert">{en.dbError}</p>;
  return state === "done" ? children : null;
}

function subscribeToHash(onChange: () => void) {
  window.addEventListener("hashchange", onChange);
  return () => window.removeEventListener("hashchange", onChange);
}

export function App() {
  const hash = useSyncExternalStore(subscribeToHash, () => window.location.hash);
  const route = hash in routes ? hash : "#/";
  const Screen = routes[route]!;

  return (
    <>
      <h1>{en.appTitle}</h1>
      <main>
        <RepoProvider>
          <Suspense fallback={null}>
            {NEEDS_FIRST_RUN.has(route) ? (
              <FirstRunGate key={route}>
                <Screen />
              </FirstRunGate>
            ) : (
              <Screen />
            )}
          </Suspense>
        </RepoProvider>
      </main>
    </>
  );
}
