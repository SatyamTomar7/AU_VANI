import { useEffect, useState } from "react";
import { CallerPage } from "./pages/CallerPage";
import { SupervisorPage } from "./pages/SupervisorPage";
import { SplitDemoPage } from "./pages/SplitDemoPage";
import { Navbar } from "./components/common/Navbar";
import type { AppView } from "./components/common/Navbar";

function viewFromHash(): AppView {
  const hash = window.location.hash.slice(1);
  return hash === "supervisor" || hash === "split" ? hash : "caller";
}

export default function App() {
  const [view, setView] = useState<AppView>(viewFromHash);

  useEffect(() => {
    const syncView = () => setView(viewFromHash());
    window.addEventListener("hashchange", syncView);
    if (!["#caller", "#supervisor", "#split"].includes(window.location.hash)) {
      window.location.hash = "caller";
    }
    return () => window.removeEventListener("hashchange", syncView);
  }, []);

  const selectView = (nextView: AppView) => {
    setView(nextView);
    if (window.location.hash !== `#${nextView}`) {
      window.location.hash = nextView;
    }
  };

  return (
    <div className="min-h-screen">
      <Navbar activeView={view} onSelectView={selectView} />
      {view === "caller" && <CallerPage />}
      {view === "supervisor" && <SupervisorPage />}
      {view === "split" && <SplitDemoPage />}
      <footer className="mx-auto max-w-6xl px-4 pb-7 text-center text-[10px] tracking-wide text-slate-600 sm:px-7">
        AU VAANI · SIMULATED BANK INTEGRATION · PRIVACY-FIRST SUPPORT
      </footer>
    </div>
  );
}
