import { useEffect, useMemo, useState } from "react";
import { ArrowLeft, Building2, ChevronRight, Crosshair, Layers3, Network, Search, X } from "lucide-react";
import { EmptyState, ErrorState, LoadingState } from "../components/AsyncState";
import { apiUrl, demoHeaders } from "../directory/DirectoryShell";
import { buildOrgChart, corporate, describeBranch, unlinked, type OrgLabel, type OrgObjective } from "./okrOrgChart";

const currentYear = () => String(new Date().getFullYear());
const validYear = (year: string) => /^\d{4}$/.test(year) && Number(year) >= 2000 && Number(year) <= 2100;
const countObjectives = (count: number) => `${count} ${count === 1 ? "objetivo" : "objetivos"}`;
const amounts = new Intl.NumberFormat("es-PE", { maximumFractionDigits: 4 });
const value = (amount: number | null) => amount == null ? "—" : amounts.format(amount);

async function request<T>(endpoint: string, signal: AbortSignal): Promise<T> {
  const response = await fetch(`${apiUrl}/api/annual-objectives${endpoint}`, { headers: demoHeaders, signal });
  if (!response.ok) {
    const payload = await response.json().catch(() => null);
    throw new Error(typeof payload?.message === "string" ? payload.message : "No se pudo cargar el organigrama.");
  }
  return response.json() as Promise<T>;
}

export function OkrOrgChartPage() {
  const [year, setYear] = useState(() => {
    const year = new URLSearchParams(window.location.search).get("anio") ?? "";
    return validYear(year) ? year : currentYear();
  });
  const [search, setSearch] = useState("");
  const [selectedId, setSelectedId] = useState<string>();
  const [attempt, setAttempt] = useState(0);
  const [state, setState] = useState<{
    year?: string;
    objectives: OrgObjective[];
    companies: OrgLabel[];
    error?: string;
  }>({ objectives: [], companies: [] });

  useEffect(() => {
    if (!validYear(year)) return;
    const controller = new AbortController();
    Promise.all([
      request<OrgObjective[]>(`?years=${year}`, controller.signal),
      request<{ companies?: OrgLabel[] }>("/options", controller.signal),
    ]).then(([objectives, config]) => {
      if (!controller.signal.aborted) setState({ year, objectives, companies: config.companies ?? [] });
    }).catch(error => {
      if (!controller.signal.aborted) setState({ year, objectives: [], companies: [], error: (error as Error).message });
    });
    return () => controller.abort();
  }, [year, attempt]);

  const chart = useMemo(() => buildOrgChart(state.objectives, state.companies, search), [state.objectives, state.companies, search]);
  const company = chart.companies.find(branch => branch.company.id === selectedId)
    ?? chart.companies.find(branch => branch.objectives.length > 0);
  const showingCorporate = chart.corporateItems.length > 0 && (selectedId === corporate.id || !company);
  const activeCompany = showingCorporate ? undefined : company ?? chart.companies[0];
  const selectedObjectives = showingCorporate ? chart.corporateItems : activeCompany?.objectives ?? [];
  const groups = useMemo(() => describeBranch(selectedObjectives), [selectedObjectives]);
  const objectiveCount = chart.corporateItems.length + chart.companies.reduce((total, branch) => total + branch.objectives.length, 0);
  const searching = Boolean(search.trim());

  return <main className="min-h-screen bg-slate-50">
    <div className="mx-auto max-w-screen-2xl px-4 py-6 sm:px-8">
      <a href="/objetivos" className="inline-flex items-center gap-2 text-sm font-semibold text-slate-600 hover:text-slate-950">
        <ArrowLeft size={17} aria-hidden="true" /> Volver a Objetivos y KR
      </a>
      <header className="mb-6 mt-4">
        <h1 className="text-3xl font-black tracking-tight text-slate-950 sm:text-4xl">Organigrama de OKRs</h1>
        <p className="mt-2 text-sm text-slate-600">Explora cómo se organizan los objetivos y resultados clave del Grupo Danper.</p>
      </header>

      <div className="flex flex-wrap items-end gap-3 rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
        <label className="w-28 text-sm font-semibold text-slate-700">
          Año
          <input type="number" min={2000} max={2100} value={year} onChange={event => {
            setYear(event.target.value);
            setSelectedId(undefined);
          }} className="control mt-1 w-full" />
        </label>
        <label className="min-w-[12rem] flex-1 text-sm font-semibold text-slate-700">
          Buscar en el organigrama
          <span className="relative mt-1 block">
            <Search size={17} aria-hidden="true" className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-slate-500" />
            <input type="search" value={search} onChange={event => { setSearch(event.target.value); setSelectedId(undefined); }}
              placeholder="Empresa, área, programa, negocio, objetivo o KR" className="control w-full !pl-9" />
          </span>
        </label>
        {searching && <button type="button" onClick={() => { setSearch(""); setSelectedId(undefined); }}
          className="inline-flex items-center gap-1 rounded-lg px-3 py-2 text-sm font-semibold text-slate-600 hover:bg-slate-100">
          <X size={16} aria-hidden="true" /> Limpiar
        </button>}
      </div>

      <div className="mt-5">
        {!validYear(year) ? <EmptyState detail="Ingresa un año entre 2000 y 2100." />
          : state.year !== year ? <LoadingState label="Cargando el organigrama…" />
          : state.error ? <ErrorState message={state.error} onRetry={() => {
            setState({ objectives: [], companies: [] });
            setAttempt(value => value + 1);
          }} />
          : searching && !objectiveCount && !chart.companies.length ? <EmptyState detail="No hay coincidencias para esta búsqueda." />
          : !objectiveCount && !chart.companies.length ? <EmptyState detail="Aún no hay objetivos disponibles para este año." />
          : <>
            <div className="overflow-hidden rounded-3xl border border-slate-200 bg-white shadow-sm">
              <div className="mx-auto max-w-sm px-4 pt-6">
                <div className="flex items-center gap-4 rounded-2xl border-b-4 border-red-600 bg-slate-950 px-5 py-4 text-white shadow-md">
                  <Network size={24} aria-hidden="true" className="shrink-0 text-red-200" />
                  <div>
                    <p className="text-xs font-semibold text-slate-300">Grupo corporativo · {year}</p>
                    <h2 className="mt-1 text-xl font-bold">Grupo Danper</h2>
                    <p className="mt-1 text-sm text-slate-300" aria-live="polite">{countObjectives(objectiveCount)}{searching ? " en la búsqueda" : ""}</p>
                  </div>
                </div>
              </div>
              <div aria-hidden="true" className="mx-auto h-5 w-px bg-slate-300" />
              <div className="overflow-x-auto px-4 pb-5 sm:px-6" aria-label="Ramas del organigrama">
                <div className="relative mx-auto flex w-max gap-3 border-t border-slate-200 pt-4">
                  {chart.corporateItems.length > 0 && <BranchButton label={corporate} count={chart.corporateItems.length}
                    active={showingCorporate} onSelect={() => setSelectedId(corporate.id)} />}
                  {chart.companies.map(branch => <BranchButton key={branch.company.id} label={branch.company}
                    count={branch.objectives.length} active={activeCompany?.company.id === branch.company.id}
                    onSelect={() => setSelectedId(branch.company.id)} />)}
                </div>
              </div>
            </div>

            <section className="mt-5 rounded-3xl border border-slate-200 bg-white p-4 sm:p-6" aria-labelledby="org-branch-title">
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 pb-4">
                <h2 id="org-branch-title" className="text-xl font-bold text-slate-950">
                  {showingCorporate ? corporate.name : activeCompany?.company.name}
                </h2>
                <span className="text-sm text-slate-600">{countObjectives(selectedObjectives.length)}</span>
              </div>
              {!selectedObjectives.length ? <p className="pt-4 text-sm text-slate-600">
                {searching ? "Esta rama no contiene objetivos que coincidan con la búsqueda." : "Esta empresa todavía no tiene objetivos vinculados para este año."}
              </p>
                : showingCorporate ? <div className="pt-4"><Objectives items={selectedObjectives} searching={searching} /></div>
                : <div className="grid gap-4 pt-4 lg:grid-cols-2">
                  {groups.areas.length > 0 && <GroupColumn title="Áreas de enfoque y programas" groups={groups.areas} searching={searching} />}
                  {groups.businesses.length > 0 && <GroupColumn title="Negocios y áreas" groups={groups.businesses} searching={searching} />}
                </div>}
            </section>
          </>}
      </div>
    </div>
  </main>;
}

function BranchButton({ label, count, active, onSelect }: { label: OrgLabel; count: number; active: boolean; onSelect: () => void }) {
  const Icon = label.id === corporate.id ? Crosshair : label.id === unlinked.id ? Layers3 : Building2;
  return <button type="button" onClick={onSelect} aria-pressed={active}
    className={`relative flex w-44 shrink-0 items-start gap-2 rounded-xl border p-3 text-left text-sm before:absolute before:-top-[17px] before:left-1/2 before:h-4 before:w-px before:bg-slate-200 ${active ? "border-red-300 bg-red-50 text-red-950" : "border-slate-200 bg-white text-slate-700 hover:bg-slate-50"}`}>
    <Icon size={16} aria-hidden="true" className="mt-0.5 shrink-0" />
    <span className="min-w-0">
      <span className="block break-words font-bold">{label.name}</span>
      <span className="mt-1 block text-xs text-slate-600">{countObjectives(count)}</span>
    </span>
  </button>;
}

type Groups = ReturnType<typeof describeBranch>["areas"];

function GroupColumn({ title, groups, searching }: { title: string; groups: Groups; searching: boolean }) {
  return <div className="min-w-0 rounded-2xl bg-slate-50 p-3 sm:p-4">
    <h3 className="mb-3 text-sm font-bold text-slate-800">{title}</h3>
    <div className="space-y-2">
      {groups.map(group => <details key={group.label.id} open={searching || undefined} className="rounded-xl border border-slate-200 bg-white [&[open]>summary>svg]:rotate-90">
        <Summary label={group.label.name} detail={countObjectives(group.objectives.length)} />
        <div className="ml-4 space-y-2 border-l border-slate-200 py-2 pl-3 pr-2">
          {group.children.map(child => <details key={child.label.id} open={searching || undefined} className="[&[open]>summary>svg]:rotate-90">
            <Summary label={child.label.name} detail={countObjectives(child.objectives.length)} />
            <Objectives items={child.objectives} searching={searching} />
          </details>)}
        </div>
      </details>)}
    </div>
  </div>;
}

function Summary({ label, detail }: { label: string; detail: string }) {
  return <summary className="flex cursor-pointer list-none items-start gap-2 rounded-lg p-2.5 text-sm [&::marker]:hidden [&::-webkit-details-marker]:hidden">
    <ChevronRight size={16} aria-hidden="true" className="mt-0.5 shrink-0 text-slate-500" />
    <span className="min-w-0 flex-1 break-words font-semibold text-slate-900">{label}</span>
    <span className="shrink-0 text-xs text-slate-600">{detail}</span>
  </summary>;
}

function Objectives({ items, searching }: { items: OrgObjective[]; searching: boolean }) {
  return <div className="space-y-2">
    {items.map(item => <details key={item.id} open={searching || undefined} className="rounded-lg border border-slate-200 bg-white [&[open]>summary>svg]:rotate-90">
      <Summary label={`#${item.sourceId} · ${item.objective}`} detail={`${item.keyResults.length} KR`} />
      <div className="border-t border-slate-100 p-3">
        {item.keyResults.length ? <ul className="space-y-2">
          {item.keyResults.map(kr => <li key={kr.id} className="rounded-lg bg-slate-50 p-2 text-sm">
            <p className="font-semibold text-slate-900">{kr.keyResult}</p>
            <p className="mt-1 text-xs text-slate-600">
              {kr.cycle.name} · Meta {value(kr.target)} · Actual {value(kr.actual)}
              {kr.achievement == null ? "" : ` · ${value(kr.achievement)}%`}
            </p>
          </li>)}
        </ul> : <p className="text-sm text-slate-600">Este objetivo aún no tiene KR.</p>}
      </div>
    </details>)}
  </div>;
}
