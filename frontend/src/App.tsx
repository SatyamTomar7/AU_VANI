import { useState } from "react";
import { Headphones, LayoutDashboard } from "lucide-react";
import { CallerPage } from "./pages/CallerPage";
import { SupervisorPage } from "./pages/SupervisorPage";

type View = "caller" | "supervisor";

export default function App() {
  const [view, setView] = useState<View>("caller");

  return (
    <div className="min-h-screen">
      <header className="border-b border-white/7 bg-[#090e18]/75 backdrop-blur-xl">
        <div className="mx-auto flex max-w-6xl items-center justify-between px-4 py-4 sm:px-7">
          <a
            className="flex items-center gap-3"
            href="#home"
            onClick={() => setView("caller")}
          >
            <span className="brand-mark"><Headphones size={18} /></span>
            <span>
              <span className="block text-sm font-semibold tracking-wide text-white">
                AU Vaani
              </span>
              <span className="mt-0.5 block text-[10px] tracking-wide text-slate-500">
                VOICE BANKING ASSISTANT
              </span>
            </span>
          </a>
          <nav aria-label="Main navigation" className="flex gap-1 rounded-xl border border-white/7 bg-white/[0.025] p-1">
            <button
              aria-current={view === "caller" ? "page" : undefined}
              className={`nav-tab ${view === "caller" ? "nav-tab-active" : ""}`}
              onClick={() => setView("caller")}
              type="button"
            >
              <Headphones size={15} /> Caller
            </button>
            <button
              aria-current={view === "supervisor" ? "page" : undefined}
              className={`nav-tab ${view === "supervisor" ? "nav-tab-active" : ""}`}
              onClick={() => setView("supervisor")}
              type="button"
            >
              <LayoutDashboard size={15} /> Supervisor
            </button>
          </nav>
        </div>
      </header>
      {view === "caller" ? <CallerPage /> : <SupervisorPage />}
      <footer className="mx-auto max-w-6xl px-4 pb-7 text-center text-[10px] tracking-wide text-slate-600 sm:px-7">
        AU VAANI · SIMULATED BANK INTEGRATION · PRIVACY-FIRST SUPPORT
      </footer>
    </div>
  );
}
