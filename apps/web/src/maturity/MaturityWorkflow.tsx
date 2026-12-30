import type { ReactNode } from "react";

export function ResponseProgress({ answered, total }: { answered: number; total: number }) {
  return <div className="min-w-0 space-y-1.5">
    <p className="text-sm font-semibold tabular-nums" aria-live="polite">{answered} de {total} comportamientos respondidos</p>
    <progress aria-label="Avance de respuestas" value={answered} max={total || 1} className="block h-2 w-full overflow-hidden rounded-full accent-emerald-700"/>
  </div>;
}

export function MaturitySteps({ steps, active }: { steps: readonly string[]; active: number }) {
  return <ol aria-label="Pasos del proceso" className="grid gap-2 sm:grid-flow-col sm:auto-cols-fr">
    {steps.map((step, index) => <li key={step} aria-current={index === active ? "step" : undefined}
      className={`min-w-0 rounded-lg border px-3 py-2 text-sm font-semibold ${index === active ? "border-emerald-200 bg-emerald-50 text-emerald-950" : "border-slate-200 bg-white text-slate-600"}`}>
      <span className="mr-2 tabular-nums">{index + 1}.</span>{step}
    </li>)}
  </ol>;
}

export function AssessmentAction({ children }: { children: ReactNode }) {
  return <div className="grid min-w-0 gap-3 rounded-xl border border-slate-200 bg-white p-4 sm:grid-cols-[minmax(0,1fr)_auto] sm:items-center">{children}</div>;
}
