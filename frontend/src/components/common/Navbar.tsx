import { Headphones } from "lucide-react";
import { IntegrationBadge } from "./IntegrationBadge";

export type AppView = "caller" | "supervisor" | "split";

export interface NavbarProps {
  activeView: AppView;
  onSelectView(view: AppView): void;
}

const views: { id: AppView; label: string }[] = [
  { id: "caller", label: "Caller" },
  { id: "supervisor", label: "Supervisor" },
  { id: "split", label: "Split demo" },
];

export function Navbar({ activeView, onSelectView }: NavbarProps) {
  return (
    <header className="border-b border-white/7 bg-[#090e18]/75 backdrop-blur-xl">
      <div className="mx-auto flex max-w-6xl flex-wrap items-center justify-between gap-3 px-4 py-4 sm:px-7">
        <a className="flex items-center gap-3" href="#caller">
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
        <nav aria-label="Main views" className="order-3 flex w-full flex-wrap gap-1 sm:order-none sm:w-auto">
          {views.map((view) => (
            <button
              aria-current={activeView === view.id ? "page" : undefined}
              className={`nav-tab ${activeView === view.id ? "nav-tab-active" : ""}`}
              key={view.id}
              onClick={() => onSelectView(view.id)}
              type="button"
            >
              {view.label}
            </button>
          ))}
        </nav>
        <IntegrationBadge />
      </div>
    </header>
  );
}
