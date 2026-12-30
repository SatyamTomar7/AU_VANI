import { CallerPage } from "./CallerPage";
import { SupervisorPage } from "./SupervisorPage";

export function SplitDemoPage() {
  return (
    <main className="mx-auto grid w-full max-w-[1600px] grid-cols-1 items-start gap-5 px-4 pb-10 pt-6 sm:px-7 lg:grid-cols-2">
      <section
        aria-label="Live caller view"
        className="min-w-0 [&>main]:!max-w-none [&>main]:!grid-cols-1 [&>main]:!px-0 [&>main]:!pb-0 [&>main]:!pt-0"
      >
        <CallerPage />
      </section>
      <section aria-label="Live supervisor view" className="min-w-0">
        <SupervisorPage compact />
      </section>
    </main>
  );
}
