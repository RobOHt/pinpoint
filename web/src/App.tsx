import { Component, lazy, Suspense, useEffect, useRef, type ReactNode } from "react";
import { Footer, Header } from "./components/Layout.tsx";
import { ErrorState, Loading } from "./components/states.tsx";
import { useRoute } from "./lib/router.ts";
import Overview from "./pages/Overview.tsx";

const pages = {
  charts: () => import("./pages/Charts.tsx"),
  faults: () => import("./pages/Faults.tsx"),
  evals: () => import("./pages/Evals.tsx"),
  try: () => import("./pages/TryIt.tsx"),
  method: () => import("./pages/Method.tsx"),
  skill: () => import("./pages/Skill.tsx"),
};

const Charts = lazy(pages.charts);
const Faults = lazy(pages.faults);
const Evals = lazy(pages.evals);
const TryIt = lazy(pages.try);
const Method = lazy(pages.method);
const Skill = lazy(pages.skill);

const TITLES: Record<string, string> = {
  "": "Pinpoint · Patent claim charts with every citation checked twice",
  charts: "Charts · Pinpoint",
  faults: "Faults · Pinpoint",
  evals: "Evals · Pinpoint",
  try: "Try it · Pinpoint",
  method: "Method · Pinpoint",
  skill: "Skill · Pinpoint",
};

class Boundary extends Component<{ children: ReactNode; resetKey: string }, { error: Error | null }> {
  state = { error: null as Error | null };
  static getDerivedStateFromError(error: Error) {
    return { error };
  }
  componentDidUpdate(prev: { resetKey: string }) {
    if (prev.resetKey !== this.props.resetKey && this.state.error) this.setState({ error: null });
  }
  render() {
    if (this.state.error) {
      return (
        <div className="wrap page">
          <ErrorState
            title="This page could not be shown"
            error={this.state.error.message}
            onRetry={() => window.location.reload()}
          />
        </div>
      );
    }
    return this.props.children;
  }
}

function NotFound() {
  return (
    <div className="wrap page">
      <h1 className="page__title" tabIndex={-1} data-page-heading>
        Page not found
      </h1>
      <p>
        There is no page at this address. <a href="#/">Go to the overview</a>.
      </p>
    </div>
  );
}

export default function App() {
  const route = useRoute();
  const section = route.path[0] ?? "";
  const pathKey = route.path.join("/");
  const first = useRef(true);
  const lastSection = useRef(section);

  // Page title, scroll position and focus on navigation between pages.
  useEffect(() => {
    document.title = TITLES[section] ?? "Pinpoint";
  }, [section]);

  useEffect(() => {
    if (first.current) {
      first.current = false;
      return;
    }
    const changedSection = lastSection.current !== section;
    lastSection.current = section;
    if (!changedSection) return;
    window.scrollTo(0, 0);
    // Move focus to the new page's heading once it renders, so screen readers announce it.
    const t = window.setTimeout(() => {
      document.querySelector<HTMLElement>("[data-page-heading]")?.focus({ preventScroll: true });
    }, 60);
    return () => window.clearTimeout(t);
  }, [section, pathKey]);

  // Fetch the other pages' code when the browser is idle, so later navigation is instant.
  useEffect(() => {
    const idle = (cb: () => void) =>
      typeof window.requestIdleCallback === "function"
        ? window.requestIdleCallback(cb, { timeout: 3000 })
        : globalThis.setTimeout(cb, 1500);
    idle(() => {
      void pages.charts();
      void pages.evals();
      void pages.faults();
    });
  }, []);

  let page: ReactNode;
  switch (section) {
    case "":
      page = <Overview />;
      break;
    case "charts":
      page = <Charts />;
      break;
    case "faults":
      page = <Faults />;
      break;
    case "evals":
      page = <Evals />;
      break;
    case "try":
      page = <TryIt />;
      break;
    case "method":
      page = <Method />;
      break;
    case "skill":
      page = <Skill />;
      break;
    default:
      page = <NotFound />;
  }

  return (
    <div className="app">
      <Header />
      <main id="main" tabIndex={-1}>
        <Boundary resetKey={section}>
          <Suspense
            fallback={
              <div className="wrap page">
                <Loading label="Loading the page" lines={6} />
              </div>
            }
          >
            {page}
          </Suspense>
        </Boundary>
      </main>
      <Footer />
    </div>
  );
}
