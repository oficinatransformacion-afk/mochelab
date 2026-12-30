import { DeleteTransaction } from "../components/TransactionDeletion";
import { ChevronRight, Plus } from "lucide-react";
import { displayKeyResults, type KeyResult } from "./keyResultGroups";

const numbers = new Intl.NumberFormat("es-PE", { maximumFractionDigits: 6 });
const displayValue = (value: number | null, suffix = "") => value === null ? "—" : `${numbers.format(value)}${suffix}`;

function ResultValues({ target, actual, achievement, unit }: Pick<KeyResult, "target" | "actual" | "achievement" | "unit">) {
  const suffix = unit?.code === "PORCENTAJE" ? "%" : unit?.code === "PUNTOS_PORCENTUALES" ? " pp" : "";
  return <dl className="grid grid-cols-3 gap-2 text-xs text-slate-600 sm:gap-4">
    <div><dt>Meta</dt><dd className="font-semibold tabular-nums text-slate-900">{displayValue(target, suffix)}</dd></div>
    <div><dt>Ejecutado</dt><dd className="font-semibold tabular-nums text-slate-900">{displayValue(actual, suffix)}</dd></div>
    <div><dt>Cumplimiento</dt><dd className="font-semibold tabular-nums text-slate-900">{achievement === null ? "Sin cálculo" : `${displayValue(achievement)}%`}</dd></div>
  </dl>;
}

function ResultRow({ result, canEdit, edit , refresh}: { refresh?: () => Promise<void>; result: KeyResult; canEdit: boolean; edit: (result: KeyResult) => void }) {
  return <article className="grid gap-3 rounded-lg border bg-white p-3 sm:grid-cols-[minmax(0,1fr)_minmax(12rem,0.8fr)_auto] sm:items-start">
    <div className="min-w-0">
      <div className="flex flex-wrap items-center gap-2">
        <span className="rounded-full bg-sky-50 px-2 py-1 text-xs font-bold text-sky-800">{result.cycle.name}</span>
        <span className="text-xs font-semibold text-slate-600">KR #{result.sourceId}</span>
      </div>
      <p className="mt-2 break-words text-sm font-semibold text-slate-900">{result.keyResult}</p>
      <p className="mt-1 text-xs text-slate-600">Línea base {displayValue(result.baseline)}{result.unit ? ` · ${result.unit.name}` : ""}</p>
    </div>
    <ResultValues target={result.target} actual={result.actual} achievement={result.achievement} unit={result.unit}/>
    <button type="button" disabled={!canEdit} onClick={() => edit(result)} aria-label={`Editar KR ${result.sourceId}`}
      className="justify-self-start rounded-md px-2 py-1 text-xs font-bold text-emerald-700 disabled:opacity-40">Editar</button>{refresh && <DeleteTransaction kind="key-results" id={result.id} name={result.keyResult} refresh={refresh}/>}
  </article>;
}

type ListProps = {
  refresh?: () => Promise<void>;
  results: KeyResult[];
  cycleFilter: string;
  canEdit: boolean;
  edit: (result: KeyResult) => void;
  add?: () => void;
  canCreate?: boolean;
};

export function ObjectiveKeyResults({ results, cycleFilter, canEdit, edit, add, canCreate, refresh }: ListProps) {
  const rows = displayKeyResults(results, cycleFilter);
  return <section>
    <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
      <h3 className="text-sm font-bold text-slate-900">Resultados clave</h3>
      {add && <button type="button" disabled={!canCreate} onClick={add}
        className="inline-flex items-center gap-2 rounded-lg bg-slate-950 px-3 py-2 text-sm font-bold text-white disabled:opacity-40">
        <Plus size={15} aria-hidden="true"/>Agregar KR
      </button>}
    </div>
    {rows.length === 0 && <p className="rounded-lg border border-dashed bg-white p-4 text-center text-sm text-slate-600">
      Sin resultados clave{cycleFilter ? " para el ciclo seleccionado" : ""}.
    </p>}
    <div className="space-y-3">
      {rows.map(row => {
        if ("individual" in row) return <ResultRow refresh={refresh} key={row.key} result={row.individual} canEdit={canEdit} edit={edit}/>;
        const { quarters, accumulated } = row;
        const label = !accumulated ? "Sin avance reportado" : accumulated.method === "latest"
          ? `Último valor al ${accumulated.through}` : `Acumulado al ${accumulated.through}`;

        return <details key={row.key} open className="group overflow-hidden rounded-lg border border-slate-200 bg-white">
          <summary className="flex cursor-pointer list-none items-start gap-2 p-3 [&::-webkit-details-marker]:hidden">
            <ChevronRight size={16} aria-hidden="true" className="mt-0.5 shrink-0 text-slate-500 group-open:rotate-90"/>
            <div className="grid min-w-0 flex-1 gap-3 sm:grid-cols-[minmax(0,1fr)_minmax(12rem,0.8fr)] sm:items-center">
              <div className="min-w-0">
                <p className="break-words text-sm font-bold text-slate-950">{row.title}</p>
                <p className="mt-1 text-xs font-semibold text-slate-600">{label}</p>
              </div>
              <ResultValues target={accumulated?.target ?? null} actual={accumulated?.actual ?? null} achievement={accumulated?.achievement ?? null} unit={row.unit}/>
            </div>
          </summary>
          <div className="space-y-2 border-t border-slate-200 bg-slate-50 p-2 sm:p-3">
            {quarters.map(result => <ResultRow refresh={refresh} key={result.id} result={result} canEdit={canEdit} edit={edit}/>)}
          </div>
        </details>;
      })}
    </div>
  </section>;
}
