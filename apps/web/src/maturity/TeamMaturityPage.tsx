import { useEffect, useRef, useState, type ReactNode } from "react";
import { AlertTriangle, CheckCircle2, ClipboardList, SlidersHorizontal, Trophy, UserRound, X } from "lucide-react";
import { EmptyState, ErrorState, LoadingState } from "../components/AsyncState";
import { MultiSelect } from "../components/MultiSelect";
import { apiUrl, demoHeaders } from "../directory/DirectoryShell";
import { useCapabilities } from "../access/CapabilitiesContext";
import { downloadCsv } from "../utils/csv";
import { defaultRoleFilterIds } from "../utils/defaultRoleFilters";
import { compareRoleThenPerson } from "../utils/ordering";
import {
  average, entryStatus, isCalibrated, isFinal, levelKey, levelName, matchesRoleView, maturityLevels,
  normalize, periodRoleEntries, periodStatusLabel, roleScore, scoreText,
  type MaturityOption, type MaturityPeriod, type PeriodParticipant, type PeriodPopulation, type RoleResult, type RoleView, type TeamResult,
} from "./maturityResults";

const tabs = [
  ["summary", "Resumen"], ["teams", "Equipos"], ["roles", "Personas y roles"], ["history", "Historial"],
] as const;
type Tab = typeof tabs[number][0];
const roleViews: [RoleView, string][] = [
  ["ALL", "Todos"], ["MISSING", "Sin autoevaluación"], ["REVIEWS", "Evaluaciones asignadas pendientes"],
  ["READY", "Pendientes de calibración"], ["CALIBRATED", "Calibrados"], ["SIGNIFICANT", "Ajuste significativo"],
];
const levels = maturityLevels;
const maturityLevelOptions = levels.map(level => ({ id: level, label: levelName(level) }));
const tableTeamHeaders = ["Equipo", "Programa", "Puntaje consolidado", "Nivel", "Estado"];
const tableRoleHeaders = ["Persona", "Rol", "Equipos vinculados", "Puntaje", "Nivel", "Estado"];
const historyHeaders = ["Tipo", "Entidad", "Rol / Programa", "Período", "Puntaje final", "Nivel", "Fecha", "Origen"];
type Cell = string | { value: string; node: ReactNode };
type Table = { headers: string[]; rows: { id: string; cells: Cell[] }[] };

function badge(label: string, tone: "amber" | "green" | "blue" | "slate" = "slate") {
  const tones = { amber: "bg-amber-50 text-amber-950", green: "bg-emerald-50 text-emerald-900", blue: "bg-sky-50 text-sky-900", slate: "bg-slate-100 text-slate-700" };
  return { value: label, node: <span className={`inline-flex rounded-full px-2.5 py-1 text-xs font-semibold ${tones[tone]}`}>{label}</span> };
}

function dateText(value: string) {
  const [year, month, day] = value.slice(0, 10).split("-");
  return `${day}/${month}/${year}`;
}

type Filters = { search: string; teamIds: string[]; roleIds: string[]; levelIds: string[] };
const emptyFilters: Filters = { search: "", teamIds: [], roleIds: [], levelIds: [] };

function CompactMaturityFilters({ open, setOpen, filters, setFilters, roleOptions, teams }: {
  open: boolean; setOpen: (value: boolean) => void; filters: Filters; setFilters: (value: Filters) => void;
  roleOptions: MaturityOption[]; teams: MaturityOption[];
}) {
  const { search, teamIds, roleIds, levelIds } = filters;
  const count = Number(Boolean(search)) + teamIds.length + roleIds.length + levelIds.length;
  function chips(ids: string[], options: MaturityOption[], key: "teamIds" | "roleIds" | "levelIds") {
    return ids.map(id => <MaturityChip key={id} label={options.find(option => option.id === id)?.label ?? id}
      clear={() => setFilters({ ...filters, [key]: ids.filter(item => item !== id) })}/>);
  }
  return <div className="mt-4 border-t border-slate-200 pt-4">
    <div className="flex flex-wrap items-center gap-2">
      <button type="button" aria-expanded={open} aria-controls="maturity-result-filters" onClick={() => setOpen(!open)}
        className="inline-flex items-center gap-2 rounded-xl border border-slate-300 bg-white px-4 py-2 text-sm font-semibold">
        <SlidersHorizontal size={16}/>Filtros {count > 0 && <span className="rounded-full bg-red-50 px-2 py-0.5 text-xs text-red-700">{count}</span>}
      </button>
      {search && <MaturityChip label={`Búsqueda · ${search}`} clear={() => setFilters({ ...filters, search: "" })}/>}
      {chips(teamIds, teams, "teamIds")}{chips(roleIds, roleOptions, "roleIds")}{chips(levelIds, maturityLevelOptions, "levelIds")}
      {count > 0 && <button type="button" onClick={() => setFilters(emptyFilters)} className="text-sm font-bold text-red-700">Limpiar filtros</button>}
    </div>
    {open && <div id="maturity-result-filters" className="mt-4 grid min-w-0 gap-3 md:grid-cols-2 xl:grid-cols-4">
      <label className="text-sm font-semibold">Buscar<input value={search} onChange={event => setFilters({ ...filters, search: event.target.value })}
        placeholder="Persona, equipo o rol" className="control mt-1 block w-full"/></label>
      <MultiSelect label="Equipos" emptyLabel="Todos los equipos" value={teamIds} onChange={value => setFilters({ ...filters, teamIds: value })} options={teams}/>
      <MultiSelect label="Roles" emptyLabel="Todos los roles" value={roleIds} onChange={value => setFilters({ ...filters, roleIds: value })} options={roleOptions}/>
      <MultiSelect label="Niveles de madurez" emptyLabel="Todos los niveles" value={levelIds} onChange={value => setFilters({ ...filters, levelIds: value })} options={maturityLevelOptions}/>
    </div>}
  </div>;
}

function MaturityChip({ label, clear }: { label: string; clear: () => void }) {
  return <span className="inline-flex max-w-[15rem] items-center gap-1 rounded-full bg-slate-100 px-3 py-1 text-xs font-semibold text-slate-700">
    <span className="truncate" title={label}>{label}</span><button type="button" onClick={clear} aria-label={`Quitar ${label}`} className="shrink-0 text-slate-600"><X size={13}/></button>
  </span>;
}

async function getJson<T>(path: string, signal?: AbortSignal): Promise<T> {
  const response = await fetch(`${apiUrl}/api/${path}`, { headers: demoHeaders, signal });
  if (!response.ok) throw new Error("No se pudo cargar la información de madurez.");
  return response.json() as Promise<T>;
}

function ResultsTable({ table }: { table: Table }) {
  if (!table.rows.length) return <div className="p-4"><EmptyState title="Sin resultados para esta vista" detail="Cambia el período o los filtros para ampliar la consulta."/></div>;
  return <>
    <div className="divide-y md:hidden">
      {table.rows.map(row => <article key={row.id} className="p-4"><dl className="grid grid-cols-2 gap-3">
        {row.cells.map((cell, index) => <div key={table.headers[index]} className={index < 2 ? "col-span-2 min-w-0" : "min-w-0"}>
          <dt className="text-xs font-bold text-slate-600">{table.headers[index]}</dt>
          <dd className="mt-1 text-sm [overflow-wrap:anywhere]">{typeof cell === "string" ? cell : cell.node}</dd>
        </div>)}
      </dl></article>)}
    </div>
    <div className="hidden overflow-x-auto md:block"><table className="w-full min-w-[730px] text-left text-sm">
      <thead><tr>{table.headers.map(header => <th key={header} scope="col" className="px-4 py-3">{header}</th>)}</tr></thead>
      <tbody>{table.rows.map(row => <tr key={row.id} className="border-t">{row.cells.map((cell, index) =>
        <td key={table.headers[index]} className="px-4 py-3 [overflow-wrap:anywhere]">{typeof cell === "string" ? cell : cell.node}</td>)}</tr>)}</tbody>
    </table></div>
  </>;
}

function TeamConsolidation({ period, teams, onSaved }: {
  period: MaturityPeriod; teams: MaturityOption[]; onSaved: (result: TeamResult) => void;
}) {
  const [open, setOpen] = useState(false);
  const [teamId, setTeamId] = useState("");
  const [score, setScore] = useState("");
  const [comments, setComments] = useState("");
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  const valid = teamId && score.trim() && Number(score) >= 0 && Number(score) <= 2;

  async function save() {
    if (!valid || busy) return;
    setBusy(true);
    setError("");
    setMessage("");
    try {
      const response = await fetch(`${apiUrl}/api/maturity/admin/team-maturities`, {
        method: "POST", headers: { ...demoHeaders, "Content-Type": "application/json" },
        body: JSON.stringify({ teamId, periodId: period.id, score: Number(score), comments }),
      });
      const body = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(body.message ?? "No se pudo guardar la madurez del equipo.");
      setOpen(false); setTeamId(""); setScore(""); setComments("");
      setMessage("Madurez del equipo guardada.");
      onSaved({
        id: body.id, teamId: body.teamId, team: body.team.sourceId, program: body.team.name,
        period: body.period.name, periodId: body.periodId, score: Number(body.score), level: body.level.name,
        evaluatedAt: body.evaluatedAt, comments: body.comments,
      });
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "No se pudo guardar la madurez del equipo.");
    } finally {
      setBusy(false);
    }
  }

  return <div className="space-y-3">
    <button type="button" aria-expanded={open} onClick={() => { setOpen(!open); setError(""); setMessage(""); }}
      className="brand-action rounded-lg px-4 py-2 text-sm font-bold">Consolidar madurez de equipo</button>
    {message && <p role="status" className="text-sm font-semibold text-emerald-900">{message}</p>}
    {open && <form onSubmit={event => { event.preventDefault(); void save(); }} className="space-y-3 rounded-xl border bg-white p-4">
      <p className="text-sm font-semibold [overflow-wrap:anywhere]">Período · {period.label}</p>
      <div className="grid gap-3 sm:grid-cols-2">
        <label className="text-sm font-semibold">Equipo<select value={teamId} onChange={event => setTeamId(event.target.value)} className="control mt-1 block w-full">
          <option value="">Selecciona equipo</option>{teams.map(team => <option key={team.id} value={team.id}>{team.label}</option>)}
        </select></label>
        <label className="text-sm font-semibold">Puntaje de 0 a 2<input type="number" min="0" max="2" step=".01" value={score} onChange={event => setScore(event.target.value)} className="control mt-1 block w-full"/></label>
        <label className="text-sm font-semibold sm:col-span-2">Comentarios (opcional)<textarea value={comments} onChange={event => setComments(event.target.value)} rows={2} className="control mt-1 block w-full"/></label>
      </div>
      {error && <p role="alert" className="text-sm font-semibold text-rose-800">{error}</p>}
      <button type="submit" disabled={!valid || busy} className="brand-action rounded-lg px-4 py-2 text-sm font-bold disabled:opacity-40">{busy ? "Guardando…" : "Guardar consolidación"}</button>
    </form>}
  </div>;
}


export function TeamMaturityPage() {
  const { access } = useCapabilities();
  const canManageMaturity = access?.profile === "SYSTEM";
  const query = new URLSearchParams(location.search);
  const split = (key: string) => query.get(key)?.split(",").filter(Boolean) ?? [];
  const [tab, setTab] = useState<Tab>(() => tabs.find(([id]) => id === query.get("tab"))?.[0] ?? "summary");
  const [roleView, setRoleView] = useState<RoleView>(() => roleViews.find(([id]) => id === query.get("estado"))?.[0] ?? "ALL");
  const [periodIds, setPeriodIds] = useState<string[]>(() => split("periods"));
  const [filters, setFilters] = useState<Filters>(() => ({ search: query.get("q") ?? "", teamIds: split("teams"), roleIds: split("roles"), levelIds: split("levels") }));
  const [filtersOpen, setFiltersOpen] = useState(false);
  const [options, setOptions] = useState<{ teams: MaturityOption[]; periods: MaturityPeriod[] }>({ teams: [], periods: [] });
  const [teams, setTeams] = useState<TeamResult[]>([]);
  const [roles, setRoles] = useState<RoleResult[]>([]);
  const [roleOptions, setRoleOptions] = useState<MaturityOption[]>([]);
  const [types, setTypes] = useState<Map<string, string>>(() => new Map());
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [revision, setRevision] = useState(0);
  const [population, setPopulation] = useState<{ periodId: string; result: PeriodPopulation } | null>(null);
  const [populationError, setPopulationError] = useState("");
  const [populationRevision, setPopulationRevision] = useState(0);
  const defaultsApplied = useRef(query.has("roles"));

  useEffect(() => {
    const controller = new AbortController();
    setLoading(true);
    setError("");
    const signal = controller.signal;
    Promise.all([
      getJson<{ teams: TeamResult[]; roles: RoleResult[] }>("maturity/overview/history", signal),
      getJson<{ teams: MaturityOption[]; periods: MaturityPeriod[] }>("maturity/overview/options", signal),
      getJson<{ id: string; name: string; type: string }[]>("academy/roles", signal).catch(() => []),
    ]).then(([history, next, academy]) => {
      if (signal.aborted) return;
      setTeams(history.teams);
      setRoles(history.roles);
      setOptions(next);
      setTypes(new Map(academy.map(role => [role.id, role.type || "Sin tipo"])));
      const available = new Map(academy.map(role => [role.id, { id: role.id, label: role.name }]));
      for (const row of history.roles) if (!available.has(row.roleId)) available.set(row.roleId, { id: row.roleId, label: row.role });
      const items = [...available.values()].sort((a, b) => a.label.localeCompare(b.label, "es"));
      setRoleOptions(items);
      if (!defaultsApplied.current && items.length) {
        defaultsApplied.current = true;
        setFilters(current => ({ ...current, roleIds: defaultRoleFilterIds(items, item => item.id, item => item.label) }));
      }
    }).catch((cause: Error) => { if (!signal.aborted) setError(cause.message); })
      .finally(() => { if (!signal.aborted) setLoading(false); });
    return () => controller.abort();
  }, [revision]);

  const selectedPeriods = options.periods.filter(period => periodIds.includes(period.id));
  const currentPeriod = options.periods.find(period => period.id === periodIds[0])
    ?? options.periods.find(period => period.active && (period.status === "AUTOEVALUACION" || period.status === "CALIBRACION"))
    ?? options.periods.find(period => period.status === "CERRADO")
    ?? options.periods[0];
  const currentId = currentPeriod?.id;
  const needsPopulation = tab === "summary" || tab === "roles";

  useEffect(() => {
    if (!needsPopulation || !currentId) return;
    const controller = new AbortController();
    const signal = controller.signal;
    setPopulationError("");
    getJson<PeriodPopulation>(`maturity/overview/population?periodId=${encodeURIComponent(currentId)}`, signal).then(result => {
      if (!signal.aborted) setPopulation({ periodId: currentId, result });
    }).catch((cause: Error) => { if (!signal.aborted) setPopulationError(cause.message); });
    return () => controller.abort();
  }, [currentId, needsPopulation, populationRevision]);

  useEffect(() => {
    const next = new URLSearchParams();
    if (filters.search) next.set("q", filters.search);
    if (periodIds.length) next.set("periods", periodIds.join(","));
    if (filters.teamIds.length) next.set("teams", filters.teamIds.join(","));
    if (filters.roleIds.length || defaultsApplied.current) next.set("roles", filters.roleIds.join(","));
    if (filters.levelIds.length) next.set("levels", filters.levelIds.join(","));
    if (tab !== "summary") next.set("tab", tab);
    if (tab === "roles" && roleView !== "ALL") next.set("estado", roleView);
    history.replaceState(null, "", `${location.pathname}${next.size ? `?${next}` : ""}`);
  }, [filters, periodIds, tab, roleView]);

  const activePopulation = population?.periodId === currentId ? population?.result : undefined;
  const term = normalize(filters.search);
  const teamMatches = (ids: string[]) => !filters.teamIds.length || ids.some(id => filters.teamIds.includes(id));
  const matchesLevel = (value?: string) => !filters.levelIds.length || filters.levelIds.includes(levelKey(value));
  const matchesRole = (entry: PeriodParticipant, level?: string) =>
    teamMatches(entry.teamIds) && (!filters.roleIds.length || filters.roleIds.includes(entry.roleId)) && matchesLevel(level) &&
    normalize(`${entry.person} ${entry.personDni} ${entry.role} ${entry.team}`).includes(term);
  const matchingTeams = teams.filter(item => teamMatches([item.teamId]) && matchesLevel(item.level) && normalize(`${item.team} ${item.program}`).includes(term));
  const rolesInPeriod = roles.filter(item => item.periodId === currentId);
  const entries = periodRoleEntries(activePopulation?.cases ?? [], rolesInPeriod).filter(entry => matchesRole(entry, entry.result?.level))
    .sort(compareRoleThenPerson(item => item.role, item => item.person));
  const visibleEntries = entries.filter(entry => matchesRoleView(entry, roleView));
  const scopedCaseKeys = new Set(activePopulation?.cases.map(item => item.personId + ":" + item.roleId));
  const roster = entries.filter(item => scopedCaseKeys.has(item.personId + ":" + item.roleId));
  const knownRoster = Boolean(activePopulation && activePopulation.roster !== "UNAVAILABLE");
  const sent = roster.filter(item => item.selfSubmitted).length;
  const pending = roster.length - sent;
  const assignedPending = entries.reduce((total, item) => total + item.reviewersPending, 0);
  const affected = entries.filter(item => item.reviewersPending > 0).length;
  const ready = entries.filter(item => matchesRoleView(item, "READY")).length;
  const calibrated = entries.filter(item => isCalibrated(item.result));
  const officialAverage = average(calibrated.flatMap(item => item.result?.calibratedScore ?? []));

  const sourceDescription = activePopulation?.roster === "PARTIAL"
    ? "Padrón parcial · cobertura de los casos fijados al abrir el período."
    : knownRoster ? "Padrón fijado al abrir el período." : "Este período no conserva un padrón que permita calcular la cobertura.";
  const metrics = [
    { label: "Cobertura de autoevaluación", value: knownRoster && roster.length ? `${Math.round(sent / roster.length * 100)}%` : "—",
      detail: knownRoster ? `${sent} de ${roster.length} casos del padrón filtrado` : "Padrón del período no disponible", icon: <CheckCircle2/>, view: "ALL" },
    { label: "Autoevaluaciones pendientes", value: knownRoster ? pending : "—",
      detail: knownRoster ? "Casos del padrón sin autoevaluación enviada" : "Padrón del período no disponible", icon: <UserRound/>, view: "MISSING" },
    { label: "Evaluaciones asignadas pendientes", value: assignedPending,
      detail: `${affected} ${affected === 1 ? "caso con evaluaciones por enviar" : "casos con evaluaciones por enviar"}`, icon: <ClipboardList/>, view: "REVIEWS" },
    { label: "Pendientes de calibración", value: ready, detail: "Autoevaluación y evaluaciones asignadas completas", icon: <AlertTriangle/>, view: "READY" },
    { label: "Promedio oficial", value: scoreText(officialAverage), detail: `${calibrated.length} ${calibrated.length === 1 ? "resultado calibrado" : "resultados calibrados"}`, icon: <Trophy/>, view: "CALIBRATED" },
  ] as const;

  const teamsForPeriod = new Map(teams.filter(item => item.periodId === currentId).map(team => [team.teamId, team]));
  const periodTeamOptions = options.teams.filter(team => !currentPeriod?.teamIds || currentPeriod.teamIds.includes(team.id));
  const displayedTeams = periodTeamOptions.filter(team => {
    const result = teamsForPeriod.get(team.id);
    return teamMatches([team.id]) && matchesLevel(result?.level) && normalize(`${team.label} ${result?.program ?? ""}`).includes(term);
  });
  const knownTeamIds = new Set(displayedTeams.map(team => team.id));
  for (const team of matchingTeams) if (team.periodId === currentId && !periodTeamOptions.some(option => option.id === team.teamId) && !knownTeamIds.has(team.teamId)) {
    displayedTeams.push({ id: team.teamId, label: team.team });
    knownTeamIds.add(team.teamId);
  }
  const teamTable: Table = {
    headers: tableTeamHeaders,
    rows: displayedTeams.map(option => {
      const result = teamsForPeriod.get(option.id);
      return { id: option.id, cells: [result?.team ?? option.label, result?.program ?? "—", scoreText(result?.score ?? null),
        result ? levelName(result.level) : "—", badge(result ? "Consolidado" : "Pendiente de consolidar", result ? "green" : "amber")] };
    }),
  };
  const roleTable: Table = {
    headers: canManageMaturity ? [...tableRoleHeaders, "Acción"] : tableRoleHeaders,
    rows: visibleEntries.map(entry => {
      const result = entry.result;
      const status = entryStatus(entry);
      const cells: Cell[] = [
        { value: entry.person, node: <><strong>{entry.person}</strong><small className="block text-slate-600">DNI {entry.personDni}</small></> },
        entry.role, entry.team, result && !isFinal(result) ? `${scoreText(roleScore(result))} preliminar` : scoreText(roleScore(result)),
        result ? levelName(result.level) : "—",
        badge(status, isCalibrated(result) ? "green" : result?.legacyRecord ? "slate" : "amber"),
      ];
      if (canManageMaturity) cells.push(result ? {
        value: "",
        node: <a href={`/madurez/calibracion?id=${result.id}`} className="font-bold text-emerald-800 underline">
          {currentPeriod?.status === "CALIBRACION" && matchesRoleView(entry, "READY") ? "Calibrar" : "Ver detalle"}
        </a>,
      } : "—");
      return { id: entry.personId + ":" + entry.roleId, cells };
    }),
  };
  const historyIds = new Set((selectedPeriods.length ? selectedPeriods : options.periods).map(period => period.id));
  const historyTable: Table = {
    headers: historyHeaders,
    rows: [
      ...roles.filter(row => historyIds.has(row.periodId) && isFinal(row) && matchesRole(row, row.level)).map(row => ({
        id: row.id, cells: ["Persona / Rol", row.person, row.role, row.period, {
          value: scoreText(row.calibratedScore ?? row.score), node: <strong>{scoreText(row.calibratedScore ?? row.score)}</strong>,
        }, levelName(row.level), dateText(row.calibratedAt ?? row.evaluatedAt), row.legacyRecord && !isCalibrated(row) ? "Resultado histórico" : "Calibración final"],
      })),
      ...matchingTeams.filter(row => historyIds.has(row.periodId)).map(row => ({
        id: row.id, cells: ["Equipo", row.team, row.program, row.period, { value: scoreText(row.score), node: <strong>{scoreText(row.score)}</strong> },
          levelName(row.level), dateText(row.evaluatedAt), "Consolidación de equipo"],
      })),
    ],
  };

  const progressByRole = new Map<string, { role: string; type: string; counts: Record<string, number> }>();
  for (const entry of entries) {
    const type = types.get(entry.roleId) ?? "Sin tipo";
    const key = type + ":" + entry.role;
    const row = progressByRole.get(key) ?? { role: entry.role, type, counts: Object.fromEntries(levels.map(level => [level, 0])) };
    const level = entry.result && isFinal(entry.result) ? levelKey(entry.result.level) : "SIN EVALUACIÓN";
    row.counts[level]++;
    progressByRole.set(key, row);
  }
  const matrixLevels = levels.map(level => level === "SIN EVALUACIÓN" ? "Sin resultado final" : levelName(level));
  const matrix: Table = {
    headers: ["Tipo", "Rol", ...matrixLevels, "Total"],
    rows: [...progressByRole].map(([key, row]) => ({
      id: key, cells: [row.type, row.role, ...levels.map(level => String(row.counts[level])), String(Object.values(row.counts).reduce((sum, value) => sum + value, 0))],
    })),
  };

  const index = options.periods.findIndex(period => period.id === currentId);
  const chartPeriods = index < 0 ? [] : options.periods.slice(index, index + 4).reverse();
  const chartLevels = [...levels.slice(0, 4)].reverse();
  const roleTrend = chartPeriods.map(period => {
    const finalEntries = periodRoleEntries([], roles.filter(row => row.periodId === period.id && isFinal(row) && matchesRole(row, row.level)));
    return { periodId: period.id, label: period.label, total: finalEntries.length, levels: chartLevels.map(level => {
      const count = finalEntries.filter(entry => levelKey(entry.result?.level) === level).length;
      return { level, count, percent: finalEntries.length ? count / finalEntries.length * 100 : 0 };
    }) };
  });
  const teamTrend = chartPeriods.map(period => {
    const rows = matchingTeams.filter(team => team.periodId === period.id);
    return { periodId: period.id, label: period.label, count: rows.length, score: average(rows.map(team => team.score)) };
  });
  const currentTeamResults = matchingTeams.filter(team => team.periodId === currentId);
  const teamDistribution = chartLevels.map(level => ({ level, count: currentTeamResults.filter(team => levelKey(team.level) === level).length }));

  const selectedTable = tab === "teams" ? teamTable : tab === "roles" ? roleTable : historyTable;
  const reportBlocked = loading || Boolean(error) || (needsPopulation && !activePopulation);
  const canExport = !reportBlocked && (tab === "summary" ? Boolean(currentPeriod) : selectedTable.rows.length > 0);

  function exportView() {
    if (!canExport) return;
    if (tab === "summary") {
      const label = currentPeriod?.label ?? "";
      downloadCsv("madurez-resumen.csv", ["Sección", "Período", "Indicador", "Valor", "Detalle"], [
        ...metrics.map(metric => ["Avance", label, metric.label, metric.value, metric.detail]),
        ...[...progressByRole.values()].flatMap(row => levels.map((level, index) => ["Distribución por rol", label, row.role, row.counts[level], matrixLevels[index]])),
        ...roleTrend.flatMap(row => row.levels.map(level => ["Evolución por roles", row.label, levelName(level.level), level.count, `${level.percent.toFixed(1)}%`])),
        ...teamTrend.map(row => ["Evolución por equipos", row.label, "Promedio consolidado", scoreText(row.score), `${row.count} equipos`]),
      ]);
      return;
    }
    const withPeriod = tab !== "history";
    const columns = selectedTable.headers.filter(header => header !== "Acción");
    downloadCsv(`madurez-${tab === "roles" ? "personas-y-roles" : tab === "teams" ? "equipos" : "historial"}.csv`,
      withPeriod ? ["Período", ...columns] : columns, selectedTable.rows.map(row => {
        const values = row.cells.slice(0, columns.length).map(cell => typeof cell === "string" ? cell : cell.value);
        return withPeriod ? [currentPeriod?.label ?? "", ...values] : values;
      }));
  }

  function showRoleFilter(view: RoleView) {
    setRoleView(view);
    setTab("roles");
  }


  return <main className="min-h-screen bg-slate-100 text-slate-800">
    <div className="mx-auto max-w-[1480px] space-y-5 px-4 py-6 sm:px-6">
      <section className="min-w-0 rounded-xl border bg-white p-4 sm:p-5" aria-labelledby="results-title">
        <header className="flex flex-wrap items-start justify-between gap-3">
          <div><h1 id="results-title" className="text-xl font-bold sm:text-2xl">Resultados de madurez</h1>
            <p className="mt-1 text-sm text-slate-600">{tab === "history" ? "Consulta los resultados finales por período." : "Revisa el avance y los resultados del período seleccionado."}</p></div>
          <button type="button" onClick={exportView} disabled={!canExport} className="rounded-lg border border-slate-300 bg-white px-4 py-2 text-sm font-semibold disabled:opacity-40">Exportar vista</button>
        </header>
        {options.periods.length > 0 && <section aria-label="Alcance de los resultados" className="mt-4 grid min-w-0 items-start gap-3 rounded-lg border border-slate-200 bg-slate-50 p-3 md:grid-cols-[minmax(0,1fr)_minmax(0,21rem)]">
          {tab === "history" ? <>
            <div className="min-w-0"><p className="text-sm font-semibold">Períodos del historial</p>
              {selectedPeriods.length ? <ul className="mt-1 space-y-1">{selectedPeriods.map(item => <li key={item.id} className="flex min-w-0 flex-wrap items-center gap-2 text-sm">
                <strong className="min-w-0 [overflow-wrap:anywhere]">{item.label}</strong>{badge(periodStatusLabel(item)).node}
              </li>)}</ul> : <p className="mt-1 text-sm text-slate-700">Todos los períodos</p>}
            </div>
            <MultiSelect label="Filtrar períodos del historial" emptyLabel="Todos los períodos" value={periodIds} onChange={setPeriodIds} options={options.periods}/>
          </> : currentPeriod && <>
            <div className="min-w-0"><p className="text-sm font-semibold text-slate-600">Período consultado</p>
              <p className="mt-1 text-lg font-bold [overflow-wrap:anywhere]">{currentPeriod.label}</p>
              <div className="mt-2 flex flex-wrap items-center gap-2">
                {badge(periodStatusLabel(currentPeriod), currentPeriod.status === "CERRADO" ? "green" : currentPeriod.active ? "blue" : "slate").node}
                <span className="text-xs text-slate-600">{currentPeriod.code}</span>
              </div>
            </div>
            <label className="min-w-0 text-sm font-semibold">Cambiar período
              <select className="control mt-1 block w-full" value={currentId} onChange={event => setPeriodIds([event.target.value])}>
                {options.periods.map(period => <option key={period.id} value={period.id}>{period.label} · {periodStatusLabel(period)}</option>)}
              </select>
            </label>
          </>}
        </section>}
        <CompactMaturityFilters open={filtersOpen} setOpen={setFiltersOpen} filters={filters} setFilters={setFilters} roleOptions={roleOptions} teams={options.teams}/>
      </section>

      <nav className="flex flex-wrap gap-1 border-b border-slate-200" aria-label="Vistas de resultados">
        {tabs.map(([id, label]) => <button key={id} type="button" aria-pressed={tab === id} onClick={() => setTab(id)}
          className={`rounded-t-lg border-b-2 px-3 py-2 text-sm font-semibold sm:px-4 ${tab === id ? "border-slate-900 bg-white text-slate-950" : "border-transparent text-slate-600"}`}>{label}</button>)}
      </nav>

      {loading ? <LoadingState label="Cargando resultados de madurez…"/> : error ? <ErrorState message={error} onRetry={() => setRevision(value => value + 1)}/>
        : needsPopulation && currentId && !activePopulation ? populationError
          ? <ErrorState message={populationError} onRetry={() => setPopulationRevision(value => value + 1)}/>
          : <LoadingState label="Cargando el padrón del período…"/>
        : <>
          {tab === "summary" && <>
            <section aria-labelledby="overview-title" className="space-y-3">
              <h2 id="overview-title" className="text-lg font-bold">Avance del período</h2>
              <p className="text-sm text-slate-600">{sourceDescription}</p>
              <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3 2xl:grid-cols-5">
                {metrics.map(metric => <Kpi key={metric.label} icon={metric.icon} label={metric.label} value={metric.value} detail={metric.detail}
                  onClick={metric.value === "—" ? undefined : () => showRoleFilter(metric.view)}/>)}
              </div>
            </section>
            <Card title="Distribución por rol" subtitle="Los resultados finales y los casos pendientes del período, según los filtros.">
              <ResultsTable table={matrix}/>
            </Card>
            {chartPeriods.length > 0 && <section className="grid min-w-0 gap-4 2xl:grid-cols-2" aria-label="Evolución de la madurez">
              <RoleMaturityEvolution data={roleTrend} current={roleTrend.at(-1)}/>
              <TeamMaturityEvolution data={teamTrend} distribution={teamDistribution} evaluated={currentTeamResults.length} total={displayedTeams.length}/>
            </section>}
          </>}

          {tab === "teams" && <>
            {canManageMaturity && currentPeriod && <TeamConsolidation key={currentPeriod.id} period={currentPeriod} teams={periodTeamOptions}
              onSaved={result => setTeams(current => [...current.filter(row => row.id !== result.id), result])}/>}
            <Card title="Madurez por equipo" subtitle="Puntajes consolidados del período consultado.">
              <ResultsTable table={teamTable}/>
            </Card>
          </>}

          {tab === "roles" && <>
            <div className="flex flex-wrap gap-2" aria-label="Filtrar por estado del resultado">
              {roleViews.map(([id, label]) => <button type="button" key={id} aria-pressed={roleView === id} onClick={() => setRoleView(id)}
                className={`rounded-lg px-3 py-2 text-sm font-semibold ${roleView === id ? "bg-slate-950 text-white" : "bg-white text-slate-700"}`}>{label}</button>)}
            </div>
            <Card title="Madurez por persona y rol" subtitle="Los equipos dan contexto al resultado de cada persona y rol.">
              <ResultsTable table={roleTable}/>
            </Card>
          </>}

          {tab === "history" && <Card title="Historial de madurez" subtitle="Resultados calibrados, registros históricos y consolidaciones de equipo de los períodos seleccionados.">
            <ResultsTable table={historyTable}/>
          </Card>}
        </>}
    </div>
  </main>;
}

function Card({title,subtitle,extra,children}:{title:string;subtitle:string;extra?:string;children:ReactNode}){return <section className="mt-5 overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm"><div className="flex items-start justify-between gap-4 border-b px-5 py-4"><div className="min-w-0"><h2 className="text-base font-bold">{title}</h2><p className="mt-1 text-xs text-slate-400">{subtitle}</p></div>{extra&&<span className="shrink-0 rounded-full bg-slate-50 px-3 py-1 text-xs text-slate-500">{extra}</span>}</div>{children}</section>}
function Kpi({icon,label,value,detail,alert=false,onClick}:{icon:ReactNode;label:string;value:string|number;detail:string;alert?:boolean;onClick?:()=>void}){const content=<><div className="flex items-center gap-3 text-sm font-semibold text-slate-400"><span className={`grid h-9 w-9 place-items-center rounded-xl [&>svg]:h-5 [&>svg]:w-5 ${alert?"bg-rose-50 text-rose-600":"bg-cyan-50 text-cyan-600"}`}>{icon}</span>{label}</div><strong className={`mt-4 block text-3xl ${alert?"text-red-600":"text-slate-800"}`}>{value}</strong><small className="mt-2 block text-slate-400">{detail}</small>{onClick&&<span className="mt-4 block text-xs font-bold text-emerald-700">Ver detalle →</span>}</>;return onClick?<button type="button" onClick={onClick} className="rounded-2xl border border-slate-200 bg-white p-5 text-left shadow-sm transition hover:-translate-y-0.5 hover:border-emerald-300 hover:shadow-md">{content}</button>:<article className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">{content}</article>}

type MaturityLevelDatum={level:string;count:number;percent:number};
type RolePeriodDatum={periodId:string;label:string;total:number;levels:MaturityLevelDatum[]};
const maturityPalette=["#cfeaf7","#cfeecf","#fde1bd","#dfc2d1"];
const maturityNames=["Postulante","Principiante","Oficial","Maestro"];
const maturityName=(level:string)=>level.includes(". ")?level.split(". ").at(-1)??level:level;

function RoleMaturityEvolution({data,current}:{data:RolePeriodDatum[];current?:RolePeriodDatum}){return <section className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm"><header className="border-b border-slate-100 px-5 py-4"><h2 className="text-lg font-extrabold text-[#351516]">Madurez por roles</h2><p className="mt-1 text-xs text-slate-500">Evolución de resultados finales e históricos por período.</p></header><div className="p-5"><div className="overflow-x-auto pb-2"><div className="min-w-[620px]"><div className="space-y-4">{data.map((period,index)=><div key={period.periodId} className="grid grid-cols-[150px_minmax(0,1fr)] items-center gap-4"><div className="text-right text-xs font-semibold text-slate-600"><span className="block">{period.label}</span>{index===data.length-1&&<span className="mt-1 inline-flex rounded-full bg-red-600 px-2 py-0.5 text-[10px] font-bold text-white">seleccionado</span>}</div><div className="flex h-12 overflow-hidden rounded-md border border-white bg-slate-50" aria-label={`${period.label}: ${period.total} roles evaluados`}>{period.levels.map((item,levelIndex)=><div key={item.level} title={`${maturityName(item.level)}: ${item.percent.toFixed(1)}% (${item.count})`} className="grid min-w-0 place-items-center border-r border-white text-xs font-extrabold text-slate-800 last:border-r-0" style={{width:`${item.percent}%`,backgroundColor:maturityPalette[levelIndex]}}>{item.percent>=7&&<span>{Math.round(item.percent)}%</span>}</div>)}</div></div>)}</div><div className="ml-[166px] mt-2 flex justify-between border-t border-slate-300 pt-2 text-[10px] text-slate-500">{[0,20,40,60,80,100].map(value=><span key={value}>{value}%</span>)}</div><p className="ml-[166px] mt-1 text-center text-[11px] text-slate-500">Porcentaje de evaluados</p></div></div><h3 className="mt-4 text-sm font-extrabold text-[#351516]">Distribución de roles <span className="font-semibold">(período consultado)</span></h3><div className="mt-3 overflow-hidden rounded-xl border border-slate-200"><div className="grid grid-cols-[1fr_90px_90px] bg-slate-50 px-3 py-2 text-[11px] font-bold text-slate-500"><span>Nivel</span><span className="text-right">Cantidad</span><span className="text-right">Porcentaje</span></div>{current?.levels.map((item,index)=><div key={item.level} className="grid grid-cols-[1fr_90px_90px] items-center border-t px-3 py-2 text-xs"><span className="flex items-center gap-2 font-semibold"><i className="h-3 w-3 rounded-sm" style={{backgroundColor:maturityPalette[index]}}/>{maturityName(item.level)}</span><span className="text-right">{item.count}</span><span className="text-right font-bold">{item.percent.toFixed(1)}%</span></div>)}</div></div></section>}


function TeamMaturityEvolution({data,distribution,evaluated,total}:{data:{periodId:string;label:string;count:number;score:number|null}[];distribution:{level:string;count:number}[];evaluated:number;total:number}){const width=620,height=300,left=52,right=20,top=28,bottom=82,chartWidth=width-left-right,chartHeight=height-top-bottom,x=(index:number)=>left+(data.length===1?chartWidth/2:index*chartWidth/Math.max(1,data.length-1)),y=(value:number)=>top+(2-Math.max(0,Math.min(2,value)))/2*chartHeight,points=data.map((item,index)=>item.score===null?null:{x:x(index),y:y(item.score),score:item.score,label:item.label}).filter((item):item is NonNullable<typeof item>=>item!==null),coverage=total?evaluated/total*100:0,pending=Math.max(0,total-evaluated);return <section className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm"><header className="border-b border-slate-100 px-5 py-4"><h2 className="text-lg font-extrabold text-[#351516]">Madurez por equipos</h2><p className="mt-1 text-xs text-slate-500">Puntaje promedio consolidado por período.</p></header><div className="p-5"><div className="overflow-x-auto pb-2"><svg viewBox={`0 0 ${width} ${height}`} className="min-w-[620px] w-full" role="img" aria-label="Evolución del puntaje promedio de madurez por equipos"><rect x={left} y={y(1)} width={chartWidth} height={y(0)-y(1)} fill="#e8f4fb"/><rect x={left} y={y(1.5)} width={chartWidth} height={y(1)-y(1.5)} fill="#e9f7e8"/><rect x={left} y={y(2)} width={chartWidth} height={y(1.5)-y(2)} fill="#fff0df"/>{[0,.5,1,1.5,2].map(value=><g key={value}><line x1={left} y1={y(value)} x2={width-right} y2={y(value)} stroke="#cbd5e1" strokeWidth="1"/><text x={left-10} y={y(value)+4} textAnchor="end" fontSize="10" fill="#64748b">{value.toFixed(1)}</text></g>)}<text x={left+10} y={y(.38)} fontSize="11" fontWeight="700" fill="#334155">Postulante</text><text x={left+10} y={y(1.22)} fontSize="11" fontWeight="700" fill="#334155">Principiante</text><text x={left+10} y={y(1.75)} fontSize="11" fontWeight="700" fill="#334155">Oficial</text>{points.length>1&&<polyline points={points.map(point=>`${point.x},${point.y}`).join(" ")} fill="none" stroke="#d71920" strokeWidth="3"/>}{points.map((point,index)=><g key={`${point.label}-${index}`}><circle cx={point.x} cy={point.y} r="5" fill="white" stroke="#d71920" strokeWidth="3"/><text x={point.x} y={point.y-12} textAnchor="middle" fontSize="11" fontWeight="800" fill="#351516">{point.score.toFixed(2)}{index===points.length-1?` · ${point.score>=1.5?"Oficial":point.score>=1?"Principiante":"Postulante"}`:""}</text></g>)}{data.map((item,index)=><foreignObject key={item.periodId} x={x(index)-66} y={height-bottom+16} width="132" height="58"><div className="text-center text-[10px] font-semibold leading-tight text-slate-600">{item.label}{index===data.length-1&&<span className="mx-auto mt-1 block w-fit rounded-full bg-red-600 px-2 py-0.5 text-[9px] text-white">seleccionado</span>}</div></foreignObject>)}</svg></div><h3 className="mt-2 text-sm font-extrabold text-[#351516]">Distribución de equipos <span className="font-semibold">(período consultado)</span></h3><div className="mt-3 overflow-hidden rounded-xl border border-slate-200">{distribution.map((item,index)=><div key={item.level} className="grid grid-cols-[1fr_80px] items-center border-t px-3 py-2 text-xs first:border-t-0"><span className="flex items-center gap-2 font-semibold"><i className="h-3 w-3 rounded-sm" style={{backgroundColor:maturityPalette[index]}}/>{maturityName(item.level)}</span><span className="text-right font-bold">{item.count}</span></div>)}</div><div className="mt-4 flex flex-wrap items-center justify-between gap-3 text-xs"><strong>{evaluated} evaluados de {total}</strong><span className="text-slate-500">{pending} pendientes</span><span className="font-bold text-red-700">{coverage.toFixed(1)}% cobertura</span></div></div></section>}
