import { CalibrationComparison, CalibrationNextStep, CalibrationNotes, baseForCalibration, calibrationInput, type CalibrationReviewContext } from "./CalibrationComparison";
import { useEffect, useMemo, useRef, useState } from "react";
import { ArrowUpDown, BarChart3, CheckCircle2, ChevronLeft, ChevronRight, Scale, Search, X } from "lucide-react";
import { EmptyState, ErrorState, LoadingState } from "../components/AsyncState";
import { CalibrationConfirmation, CalibrationFields, CalibrationScores } from "./CalibrationResult";
import { MultiSelect } from "../components/MultiSelect";
import { apiUrl, demoHeaders } from "../directory/DirectoryShell";
import { compareRoleThenPerson } from "../utils/ordering";

type ReviewStatus = "LISTA" | "ESPERA" | "CALIBRADA";
type PeriodStatus = "PLANIFICADO" | "AUTOEVALUACION" | "CALIBRACION" | "CERRADO" | "CANCELADO";
type Assessment = { id: string; person: string; roleId: string; role: string; team: string; period: string; score: number; submittedAt: string; submittedAtEpoch: number; status: ReviewStatus; periodId: string; periodStatus: PeriodStatus; modelVersion: string | null; awaitingLeader: boolean };
type CalibrationListRow = {
  id: string; person: { names: string }; role: { id: string; name: string }; team: string;
  period: { id: string; name: string; status: { code: PeriodStatus } };
  score: string | number; selfAssessmentScore: string | number | null; evaluatedAt: string; calibratedAt: string | null;
  selfAssessment: { modelVersion: { version: string } | null; requiresLeaderReview: boolean; leaderReview: { submittedAt: string | null } | null;
    teamCase: { reviewers: { submittedAt: string | null }[] } | null };
};
type Period = { id: string; name: string; status: { code: PeriodStatus; name: string } };
type ResponseRow = { behaviorId: string; statement: string; score: number; comments: string | null; dimensionCode: string; dimensionName: string };
type ResultDetail = { scopeType: "SECTION" | "DIMENSION" | "LEVEL" | "TOTAL"; scopeCode: string; scopeName: string; score: number | null };
type CalibrationDetail = CalibrationReviewContext & { personId: string; requiresLeaderReview: boolean; calibrationStrengths: string | null; calibrationOpportunities: string | null; id: string; person: string; role: string; team: string; period: string; periodStatus: PeriodStatus; submission:{mode:"SELF"|"ADMIN_ASSISTED"|"FACILITATOR_ASSISTED";reason:string|null;submittedBy:string|null};model: { id: string; name: string; version: string } | null; integrity: { canCalibrate: boolean; reason: string | null }; calibratedScore: number | null; calibratedAt: string | null; calibrationComments: string | null; level: string; responses: ResponseRow[]; resultDetails: ResultDetail[] };
type DimensionScore = { code: string; name: string; score: number };
type SaveMode = "STAY" | "NEXT";
type SortMode = "ROLE_PERSON" | "PERSON" | "SCORE_ASC" | "SCORE_DESC" | "NEWEST";

function levelFor(score: number): string {
  if (score < 1) return "Postulante";
  if (score < 1.5) return "Principiante";
  return "Oficial";
}

function dimensionTone(score: number) {
  if (score < 1) return "bg-rose-500";
  if (score < 1.5) return "bg-amber-500";
  return "bg-emerald-500";
}

export function nextPendingId(rows: Assessment[], currentId: string): string | null {
  return rows.find((row) => row.id !== currentId && row.status === "LISTA")?.id ?? null;
}

function toAssessment(row: CalibrationListRow): Assessment {
  const reviewers = row.selfAssessment.teamCase?.reviewers;
  const awaitingLeader = reviewers
    ? reviewers.length === 0 || reviewers.some(review => !review.submittedAt)
    : row.selfAssessment.requiresLeaderReview && !row.selfAssessment.leaderReview?.submittedAt;
  const ready = row.period.status.code === "CALIBRACION" && Boolean(row.selfAssessment.modelVersion) && !awaitingLeader;
  return {
    id: row.id, person: row.person.names, roleId: row.role.id, role: row.role.name, team: row.team, period: row.period.name,
    periodId: row.period.id, periodStatus: row.period.status.code, score: Number(row.selfAssessmentScore ?? row.score),
    submittedAt: new Date(row.evaluatedAt).toLocaleDateString("es-PE"), submittedAtEpoch: new Date(row.evaluatedAt).getTime(),
    status: row.calibratedAt ? "CALIBRADA" : ready ? "LISTA" : "ESPERA", modelVersion: row.selfAssessment.modelVersion?.version ?? null,
    awaitingLeader,
  };
}

function statusOf(row: Assessment) {
  if (row.status === "CALIBRADA") return "Calibrada";
  if (row.status === "LISTA") return "Lista para calibrar";
  if (row.awaitingLeader) return "Faltan evaluaciones";
  if (!row.modelVersion) return "Modelo por identificar";
  return row.periodStatus === "AUTOEVALUACION" ? "Esperando la etapa de calibración" : "Período fuera de calibración";
}

function DimensionSummary({ detail }: { detail: CalibrationDetail }) {
  const dimensions = useMemo<DimensionScore[]>(() => {
    const stored = detail.resultDetails
      .filter((item) => item.scopeType === "DIMENSION" && item.score !== null)
      .map((item) => ({ code: item.scopeCode, name: item.scopeName, score: Number(item.score) }));
    if (stored.length) return stored;
    const grouped = new Map<string, { name: string; total: number; count: number }>();
    for (const response of detail.responses) {
      const current = grouped.get(response.dimensionCode) ?? { name: response.dimensionName, total: 0, count: 0 };
      current.total += response.score;
      current.count += 1;
      grouped.set(response.dimensionCode, current);
    }
    return [...grouped.entries()].map(([code, value]) => ({ code, name: value.name, score: value.total / value.count }));
  }, [detail]);

  return <section className="rounded-2xl border border-slate-200 bg-white p-5">
    <div className="flex items-start gap-3">
      <span className="grid h-10 w-10 shrink-0 place-items-center rounded-xl bg-cyan-50 text-cyan-700"><BarChart3 size={20}/></span>
      <div><h3 className="font-bold">Resumen por dimensión</h3><p className="mt-1 text-sm text-slate-500">Resultado enviado; la calibración modifica únicamente el puntaje global.</p></div>
    </div>
    <div className="mt-5 space-y-4">
      {dimensions.map((dimension) => <div key={dimension.code}>
        <div className="mb-1.5 flex items-center justify-between gap-4 text-sm"><span className="font-semibold text-slate-700">{dimension.name}</span><strong className="tabular-nums">{dimension.score.toFixed(2)}</strong></div>
        <div className="relative h-2.5 overflow-hidden rounded-full bg-slate-100"><span className="absolute inset-y-0 left-1/2 z-10 border-l border-dashed border-slate-400"/><span className="absolute inset-y-0 left-3/4 z-10 border-l border-dashed border-slate-400"/><span className={`block h-full rounded-full ${dimensionTone(dimension.score)}`} style={{ width: `${Math.min(Math.max(dimension.score / 2 * 100, 0), 100)}%` }}/></div>
      </div>)}
      {!dimensions.length && <p className="rounded-xl bg-slate-50 p-4 text-sm text-slate-500">Esta evaluación no tiene resultados por dimensión.</p>}
    </div>
  </section>;
}

export function CalibrationQueuePage() {
  const [assessments, setAssessments] = useState<Assessment[]>([]);
  const [periods, setPeriods] = useState<Period[]>([]);
  const [status, setStatus] = useState<"TODAS" | ReviewStatus>("LISTA");
  const [search, setSearch] = useState("");
  const [period, setPeriod] = useState("TODOS");
  const [roleIds, setRoleIds] = useState<string[]>([]);
  const [team, setTeam] = useState("TODOS");
  const [sortMode, setSortMode] = useState<SortMode>("ROLE_PERSON");
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [detail, setDetail] = useState<CalibrationDetail | null>(null);
  const [loadingDetail, setLoadingDetail] = useState(false);
  const [score, setScore] = useState(Number.NaN);
  const [scoreInput, setScoreInput] = useState("");
  const [comments, setComments] = useState("");
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  const [confirming, setConfirming] = useState<SaveMode | null>(null);
  const [saving, setSaving] = useState(false);
  const [strengths,setStrengths]=useState("");
  const [opportunities,setOpportunities]=useState("");
  const [detailRevision,setDetailRevision]=useState(0);
  const [listRevision, setListRevision] = useState(0);
  const [loadingList, setLoadingList] = useState(true);
  const [listError, setListError] = useState("");
  const reviewHeading = useRef<HTMLHeadingElement>(null);
  const lastSelection = useRef<string | null>(null);
  const requestedPeriod = useRef(new URLSearchParams(location.search).get("periodo"));

  useEffect(() => {
    const controller = new AbortController();
    const headers = { headers: demoHeaders, signal: controller.signal };
    setLoadingList(true); setListError("");
    Promise.all([
      fetch(`${apiUrl}/api/maturity/admin/calibrations`, headers),
      fetch(`${apiUrl}/api/maturity/admin/periods`, headers),
    ]).then(async ([calibrationsResponse, periodsResponse]) => {
      if (!calibrationsResponse.ok || !periodsResponse.ok) throw new Error("No se pudo cargar la bandeja de calibración.");
      const calibrationRows = await calibrationsResponse.json() as CalibrationListRow[];
      const availablePeriods = await periodsResponse.json() as Period[];
      if (controller.signal.aborted) return;
      const rows = calibrationRows.map(toAssessment);
      setAssessments(rows);
      setPeriods(availablePeriods);
      const initial = rows.find(row => row.status === "LISTA");
      const requested = availablePeriods.find(item => item.id === requestedPeriod.current);
      setPeriod(requested?.name ?? initial?.period ?? "TODOS");
      if (requested && !rows.some(row => row.periodId === requested.id && row.status === "LISTA")) setStatus("TODAS");
    }).catch((cause: Error) => { if (!controller.signal.aborted) setListError(cause.message); })
      .finally(() => { if (!controller.signal.aborted) setLoadingList(false); });
    return () => controller.abort();
  }, [listRevision]);

  const filtered = useMemo(() => {
    const term = search.trim().toLocaleLowerCase("es");
    const rows = assessments.filter((assessment) => {
      const matchesStatus = status === "TODAS" || assessment.status === status;
      const matchesSearch = !term || [assessment.person, assessment.role, assessment.team].some((value) => value.toLocaleLowerCase("es").includes(term));
      return matchesStatus && matchesSearch && (period === "TODOS" || assessment.period === period) && (!roleIds.length || roleIds.includes(assessment.roleId)) && (team === "TODOS" || assessment.team.split(", ").includes(team));
    });
    if (sortMode === "PERSON") return rows.sort((a, b) => a.person.localeCompare(b.person, "es"));
    if (sortMode === "SCORE_ASC") return rows.sort((a, b) => a.score - b.score || a.person.localeCompare(b.person, "es"));
    if (sortMode === "SCORE_DESC") return rows.sort((a, b) => b.score - a.score || a.person.localeCompare(b.person, "es"));
    if (sortMode === "NEWEST") return rows.sort((a, b) => b.submittedAtEpoch - a.submittedAtEpoch);
    return rows.sort(compareRoleThenPerson((assessment) => assessment.role, (assessment) => assessment.person));
  }, [assessments, period, roleIds, search, sortMode, status, team]);

  useEffect(() => {
    if (!selectedId) { setDetail(null); return; }
    let active = true;
    setLoadingDetail(true); setError("");
    fetch(`${apiUrl}/api/maturity/admin/calibrations/${selectedId}`, { headers: demoHeaders }).then(async (response) => {
      if (!response.ok) throw new Error("No se pudo cargar la calibración seleccionada");
      return response.json() as Promise<CalibrationDetail>;
    }).then((item) => {
      if (!active) return;
      const initialScore = item.calibratedScore ?? baseForCalibration(item);
      setDetail(item); setScore(initialScore ?? Number.NaN); setScoreInput(initialScore===null?"":calibrationInput(initialScore)); setComments(item.calibrationComments ?? "");
      setStrengths(item.calibrationStrengths ?? ""); setOpportunities(item.calibrationOpportunities ?? "");
    }).catch((loadError: Error) => { if (active) setError(loadError.message); }).finally(() => { if (active) setLoadingDetail(false); });
    return () => { active = false; };
  }, [selectedId, detailRevision]);

  useEffect(() => {
    if (!filtered.length) { setSelectedId(null); return; }
    if (!selectedId || !filtered.some((row) => row.id === selectedId)) setSelectedId(filtered[0].id);
  }, [filtered, selectedId]);

  const periodScopedRows = assessments.filter((row) => period === "TODOS" || row.period === period);
  const roleOptions = [...new Map(periodScopedRows.map((row) => [row.roleId, { id: row.roleId, label: row.role }])).values()].sort((a, b) => a.label.localeCompare(b.label, "es"));
  const teamOptions = [...new Set(periodScopedRows.filter((row) => !roleIds.length || roleIds.includes(row.roleId)).flatMap((row) => row.team.split(", ")))].sort((a, b) => a.localeCompare(b, "es"));
  const term = search.trim().toLocaleLowerCase("es");
  const summaryRows = periodScopedRows.filter((row) => (!roleIds.length || roleIds.includes(row.roleId)) && (team === "TODOS" || row.team.split(", ").includes(team)) && (!term || [row.person, row.role, row.team].some((value) => value.toLocaleLowerCase("es").includes(term))));
  const calibrated = summaryRows.filter((row) => row.status === "CALIBRADA").length;
  const ready = summaryRows.filter((row) => row.status === "LISTA").length;
  const waiting = summaryRows.filter((row) => row.status === "ESPERA").length;
  const selectedPeriod = periods.find((item) => item.name === period);
  const readonly = Boolean(detail?.calibratedAt);
  const baseline = detail ? baseForCalibration(detail) : null;
  const changed = Boolean(detail) && Number.isFinite(score) && baseline !== null && Math.abs(score - baseline) > 0.000001;
  const significantAdjustment = baseline !== null && Number.isFinite(score) && Math.abs(score - baseline) > 0.25;
  const valid = Boolean(detail?.integrity.canCalibrate) && !readonly && baseline !== null && Number.isFinite(score) && score >= 0 && score <= 2 && (!changed || Boolean(comments.trim()));
  const finalLevel = readonly && detail?.level === "MAESTRO" ? "Maestro" : Number.isFinite(score) ? levelFor(score) : "—";
  const selectedIndex = detail ? filtered.findIndex((row) => row.id === detail.id) : -1;
  const selectedRow = assessments.find(row => row.id === detail?.id);
  const comparableRows = selectedRow ? assessments.filter(row => row.periodId === selectedRow.periodId && row.roleId === selectedRow.roleId) : [];
  const roleAverage = comparableRows.length ? comparableRows.reduce((total, row) => total + row.score, 0) / comparableRows.length : null;
  const roleDifference = detail && roleAverage !== null ? detail.originalScore - roleAverage : null;

  async function save(mode: SaveMode) {
    if (!detail || !valid || saving) return;
    setSaving(true); setError("");
    try {
      const response = await fetch(`${apiUrl}/api/maturity/admin/calibrations/${detail.id}`, { method: "PATCH", headers: { ...demoHeaders, "Content-Type": "application/json" }, body: JSON.stringify({ calibratedScore: score, comments: comments.trim() || undefined, strengths, opportunities }) });
      const body = await response.json().catch(() => ({}));
      if (!response.ok) { setError(body.message ?? "No se pudo guardar la calibración"); return; }
      const savedAt = new Date().toISOString();
      setAssessments((current) => current.map((row) => row.id === detail.id ? { ...row, status: "CALIBRADA" } : row));
      setDetail({ ...detail, calibratedScore: score, calibratedAt: savedAt, calibrationComments: comments, calibrationStrengths: strengths, calibrationOpportunities: opportunities, level: body.level ?? finalLevel.toUpperCase() });
      setMessage(`Calibración guardada. Nivel final: ${body.level ? body.level.charAt(0) + body.level.slice(1).toLocaleLowerCase("es") : finalLevel}.`);
      setConfirming(null);
      const nextId = mode === "NEXT" ? nextPendingId(filtered, detail.id) : null;
      if (nextId) selectAssessment(nextId, false);
      else {
        setStatus("CALIBRADA");
        if (mode === "NEXT") setMessage("Calibración guardada. No quedan casos listos con los filtros actuales.");
      }
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "No se pudo guardar la calibración.");
    } finally { setSaving(false); }
  }

  function selectAssessment(id: string, clearMessage = true) {
    if (clearMessage) setMessage("");
    if (selectedId === id && reviewHeading.current) { reviewHeading.current.focus(); return; }
    lastSelection.current = id;
    setSelectedId(id);
  }

  useEffect(() => {
    if (!loadingDetail && detail?.id === lastSelection.current) {
      lastSelection.current = null;
      reviewHeading.current?.focus();
    }
  }, [detail, loadingDetail]);

  const stages = ["Configuración", "Autoevaluación y evaluaciones asignadas", "Calibración", "Cierre"];
  const activeStage = selectedPeriod?.status.code === "PLANIFICADO" ? 0 : selectedPeriod?.status.code === "AUTOEVALUACION" ? 1 : selectedPeriod?.status.code === "CERRADO" ? 3 : 2;

  return <main className="min-h-screen bg-slate-100 text-slate-950">
    <div className="mx-auto max-w-[96rem] space-y-5 px-4 py-6 sm:px-6">
      <header className="flex flex-wrap items-start justify-between gap-4">
        <div className="min-w-0">
          <h1 className="text-2xl font-bold sm:text-3xl">Calibraciones</h1>
          <p className="mt-2 text-sm text-slate-600">Abre un caso listo, compara las respuestas y guarda el puntaje oficial.</p>
        </div>
        <nav aria-label="Administración de Madurez" className="flex flex-wrap gap-2 text-sm font-bold">
          <a href="/madurez/periodos" className="rounded-lg border bg-white px-3 py-2">Períodos</a>
          <a href="/madurez/configuracion" className="rounded-lg border bg-white px-3 py-2">Formulario</a>
          <a href="/madurez/equipos" className="rounded-lg border bg-white px-3 py-2">Resultados de madurez</a>
        </nav>
      </header>
      {loadingList ? <LoadingState label="Buscando casos de calibración…"/> : listError
        ? <ErrorState message={listError} onRetry={() => setListRevision(value => value + 1)}/>
        : <>
          <section className="space-y-4 rounded-xl border bg-white p-4 sm:p-5">
            <label className="block max-w-lg text-sm font-bold">Período de evaluación
              <select value={period} onChange={event => {
                setPeriod(event.target.value); setRoleIds([]); setTeam("TODOS"); setSelectedId(null); setMessage("");
              }} className="control mt-1 block w-full">
                <option value="TODOS">Todos los períodos</option>
                {periods.map(item => <option key={item.id} value={item.name}>{item.name}</option>)}
              </select>
            </label>
            {selectedPeriod && selectedPeriod.status.code !== "CANCELADO" && <ol className="grid grid-cols-2 gap-2 sm:grid-cols-4" aria-label="Etapas del período">
              {stages.map((stage, index) => <li key={stage} aria-current={index === activeStage ? "step" : undefined}
                className={`min-w-0 rounded-lg px-3 py-2 text-xs font-semibold sm:text-sm ${index === activeStage ? "bg-slate-950 text-white" : "bg-slate-100 text-slate-700"}`}>
                {index < activeStage && <CheckCircle2 size={14} className="mr-1 inline"/>}{stage}
              </li>)}
            </ol>}
            {selectedPeriod?.status.code === "CANCELADO" && <p className="text-sm font-semibold text-amber-900">Período cancelado</p>}
          </section>

          {message && <p role="status" className="rounded-xl border border-emerald-200 bg-emerald-50 p-4 font-semibold text-emerald-950">{message}</p>}

          <div className="grid min-w-0 items-start gap-5 xl:grid-cols-[minmax(0,.76fr)_minmax(0,1.24fr)]">
            <section className="min-w-0 rounded-xl border bg-white" aria-labelledby="cases-title">
              <div className="space-y-3 border-b p-4">
                <h2 id="cases-title" className="font-bold">Casos de calibración</h2>
                <div className="flex flex-wrap gap-2" aria-label="Filtrar por estado">
                  {([["LISTA", `Listas (${ready})`], ["ESPERA", `En espera (${waiting})`], ["CALIBRADA", `Calibradas (${calibrated})`], ["TODAS", `Todas (${summaryRows.length})`]] as const).map(([value, label]) =>
                    <button type="button" key={value} aria-pressed={status === value} onClick={() => { setStatus(value); setMessage(""); }}
                      className={`rounded-lg px-2.5 py-2 text-xs font-bold sm:text-sm ${status === value ? "bg-slate-950 text-white" : "bg-slate-100 text-slate-700"}`}>{label}</button>)}
                </div>
                <label className="relative block"><Search size={17} className="pointer-events-none absolute left-3 top-2.5 text-slate-400"/>
                  <span className="sr-only">Buscar persona, rol o equipo</span>
                  <input type="search" value={search} onChange={event => setSearch(event.target.value)} placeholder="Persona, rol o equipo" className="control w-full pl-9"/>
                </label>
                <details>
                  <summary className="cursor-pointer text-sm font-bold text-slate-700">Filtros y orden</summary>
                  <div className="mt-3 grid min-w-0 gap-3 sm:grid-cols-2">
                    <div className="min-w-0"><MultiSelect label="Roles" options={roleOptions} value={roleIds} onChange={values => { setRoleIds(values); setTeam("TODOS"); }} emptyLabel="Todos los roles"/></div>
                    <label className="min-w-0 text-sm font-semibold">Equipo<select aria-label="Filtrar por equipo" value={team} onChange={event => setTeam(event.target.value)} className="control mt-1 block w-full"><option value="TODOS">Todos los equipos</option>{teamOptions.map(value => <option key={value}>{value}</option>)}</select></label>
                  </div>
                  <label className="mt-3 flex items-center gap-2 text-sm"><ArrowUpDown size={15} className="shrink-0"/><span className="sr-only">Ordenar listado</span>
                    <select value={sortMode} onChange={event => setSortMode(event.target.value as SortMode)} className="control min-w-0 flex-1">
                      <option value="ROLE_PERSON">Rol y persona</option><option value="PERSON">Nombre</option><option value="SCORE_ASC">Puntaje de menor a mayor</option><option value="SCORE_DESC">Puntaje de mayor a menor</option><option value="NEWEST">Envío más reciente</option>
                    </select>
                  </label>
                  {(roleIds.length > 0 || team !== "TODOS") && <button type="button" onClick={() => { setRoleIds([]); setTeam("TODOS"); }} className="mt-3 inline-flex items-center gap-1 text-sm font-bold text-rose-800"><X size={15}/>Limpiar filtros</button>}
                </details>
              </div>

              {filtered.length ? <ul className="max-h-[44rem] divide-y overflow-y-auto">
                {filtered.map(row => <li key={row.id}>
                  <button type="button" aria-current={selectedId === row.id ? "true" : undefined} onClick={() => selectAssessment(row.id)}
                    className={`grid w-full grid-cols-[minmax(0,1fr)_auto] gap-2 p-4 text-left ${selectedId === row.id ? "bg-emerald-50 ring-2 ring-inset ring-emerald-600" : "hover:bg-slate-50"}`}>
                    <span className="min-w-0 [overflow-wrap:anywhere]"><strong className="block">{row.person}</strong>
                      <span className="mt-1 block text-sm text-slate-600">{row.role} · {row.team}</span>
                      <span className="mt-1 block text-xs text-slate-600">{row.period}</span>
                      <span className={`mt-2 block text-xs font-bold ${row.status === "ESPERA" ? "text-amber-900" : "text-emerald-800"}`}>{statusOf(row)}</span>
                    </span>
                    <ChevronRight size={18} className="mt-1 text-slate-500"/>
                  </button>
                </li>)}
              </ul> : <div className="p-4"><EmptyState title={status === "LISTA" ? "No hay casos listos" : "No hay casos con esta selección"}
                detail={status === "LISTA" && waiting > 0 ? "Consulta En espera para ver qué falta." : "Prueba con otro estado, período o filtro."}/></div>}
            </section>

            <section className="min-w-0 space-y-4" aria-label="Revisión del caso">
              {loadingDetail && <LoadingState label="Cargando revisión…"/>}
              {!confirming && error && <ErrorState message={error} onRetry={selectedId ? () => setDetailRevision(value => value + 1) : undefined}/>}
              {!loadingDetail && detail && detail.id === selectedId && <>
                <header className="min-w-0 rounded-xl border bg-white p-4 sm:p-5">
                  <h2 ref={reviewHeading} tabIndex={-1} className="text-xl font-bold [overflow-wrap:anywhere]">{detail.person}</h2>
                  <p className="mt-1 text-sm text-slate-700 [overflow-wrap:anywhere]">{detail.role} · {detail.team} · {detail.period}</p>
                  <p className="mt-2 text-sm font-semibold text-emerald-800">{selectedRow ? statusOf(selectedRow) : "Revisión del caso"}</p>
                  <p className="mt-1 text-sm text-slate-600 [overflow-wrap:anywhere]">{detail.model ? `${detail.model.name} · versión ${detail.model.version}` : "Modelo histórico por identificar."}</p>
                  {detail.submission && detail.submission.mode !== "SELF" && <p className="mt-2 break-words rounded-lg bg-sky-50 p-2 text-sm text-sky-900"><strong>Evaluación asistida</strong>{detail.submission.submittedBy && ` por ${detail.submission.submittedBy}`}{detail.submission.reason && ` · ${detail.submission.reason}`}</p>}
                  {filtered.length > 1 && <div className="mt-4 flex flex-wrap items-center justify-between gap-2 border-t pt-3 text-sm">
                    <button type="button" disabled={selectedIndex <= 0} onClick={() => selectAssessment(filtered[selectedIndex - 1].id)} className="inline-flex items-center gap-1 font-bold disabled:opacity-40"><ChevronLeft size={17}/>Anterior</button>
                    <span className="text-slate-600">Caso {selectedIndex + 1} de {filtered.length}</span>
                    <button type="button" disabled={selectedIndex < 0 || selectedIndex >= filtered.length - 1} onClick={() => selectAssessment(filtered[selectedIndex + 1].id)} className="inline-flex items-center gap-1 font-bold disabled:opacity-40">Siguiente<ChevronRight size={17}/></button>
                  </div>}
                </header>
                {!readonly && <CalibrationNextStep detail={detail}/>}
                <CalibrationScores detail={detail}/>
                <CalibrationComparison detail={detail} onAssigned={() => setDetailRevision(value => value + 1)}/>
                <article className="space-y-4 rounded-xl border bg-white p-4 sm:p-5">
                  <h3 className="font-bold">Resultado oficial</h3>
                  {readonly && <p role="status" className="rounded-lg bg-emerald-50 p-3 text-sm font-semibold text-emerald-900">Resultado final guardado.</p>}
                  <CalibrationFields disabled={readonly || !detail.integrity.canCalibrate} readonly={readonly} baseline={baseline} score={score} input={scoreInput}
                    finalLevel={finalLevel} comments={comments} changed={changed} onInput={value => { setScoreInput(value); setScore(value.trim() ? Number(value) : Number.NaN); }}
                    onBlur={() => { if (Number.isFinite(score)) setScoreInput(calibrationInput(score)); }} onComments={setComments}/>
                  <CalibrationNotes strengths={strengths} opportunities={opportunities} disabled={readonly || !detail.integrity.canCalibrate} onStrengths={setStrengths} onOpportunities={setOpportunities}/>
                  {significantAdjustment && <p className="rounded-lg bg-amber-50 p-3 text-sm text-amber-950">La diferencia supera ±0.25. Detalla la evidencia del ajuste.</p>}
                  <div className="flex flex-wrap items-center gap-3 border-t pt-4">
                    {!readonly && <>
                      <button type="button" disabled={!valid} onClick={() => setConfirming("STAY")} className="brand-action rounded-lg px-4 py-2 font-bold disabled:opacity-40">Revisar y guardar</button>
                      {nextPendingId(filtered, detail.id) && <button type="button" disabled={!valid} onClick={() => setConfirming("NEXT")} className="rounded-lg border px-4 py-2 font-bold disabled:opacity-40">Guardar y abrir siguiente</button>}
                    </>}
                    <a href={`/madurez/calibracion?id=${detail.id}`} className="text-sm font-bold text-emerald-800 underline">Abrir revisión completa</a>
                  </div>
                </article>
                {roleAverage !== null && roleDifference !== null && <div className="grid gap-3 rounded-xl border border-sky-100 bg-sky-50 p-4 text-sm sm:grid-cols-2">
                  <div><span className="text-sky-900">Promedio de {detail.role}</span><strong className="block text-xl">{roleAverage.toFixed(2)}</strong></div>
                  <div><span className="text-sky-900">Diferencia frente al promedio del rol</span><strong className="block text-xl">{roleDifference > 0 ? "+" : ""}{roleDifference.toFixed(2)}</strong></div>
                  <p className="text-slate-600 sm:col-span-2">Compara la autoevaluación de la persona con el promedio de las autoevaluaciones del mismo rol y período.</p>
                </div>}
                <DimensionSummary detail={detail}/>
              </>}
              {!loadingDetail && !detail && !error && <EmptyState title="Selecciona un caso" detail="Aquí verás las respuestas y podrás revisar el resultado oficial."/>}
            </section>
          </div>
        </>}
    </div>
    {confirming && detail && <CalibrationConfirmation detail={detail} score={score} finalLevel={finalLevel} busy={saving} error={error}
      next={confirming === "NEXT"} onClose={() => { setConfirming(null); setError(""); }} onConfirm={() => void save(confirming)}/>}
  </main>;
}
