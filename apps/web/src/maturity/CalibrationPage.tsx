import { CalibrationComparison, CalibrationNextStep, CalibrationNotes, baseForCalibration, calibrationInput, type CalibrationReviewContext } from "./CalibrationComparison";
import { useEffect, useMemo, useState } from "react";
import { BarChart3 } from "lucide-react";
import { EmptyState, ErrorState, LoadingState } from "../components/AsyncState";
import { CalibrationConfirmation, CalibrationFields, CalibrationScores } from "./CalibrationResult";
import { apiUrl, demoHeaders } from "../directory/DirectoryShell";

type ResponseRow = { behaviorId: string; statement: string; score: number; comments: string | null; dimensionCode: string; dimensionName: string };
type ResultDetail = { scopeType: "SECTION" | "DIMENSION" | "LEVEL" | "TOTAL"; scopeCode: string; scopeName: string; score: number | null; positiveCount: number | null; responseCount: number; completionPercentage: number | null; weight: number };
type Detail = CalibrationReviewContext & { requiresLeaderReview: boolean; calibrationStrengths: string | null; calibrationOpportunities: string | null; id: string; personId: string; person: string; role: string; team: string; period: string; periodStatus:string; model:{id:string;name:string;version:string}|null; integrity:{canCalibrate:boolean;reason:string|null}; calibratedScore: number | null; calibratedAt: string | null; calibrationComments: string | null; level:string; responses: ResponseRow[]; resultDetails: ResultDetail[]; people: { id: string; names: string }[]; officialTeamMaturities: { id: string; teamId: string }[]; teams?: { id: string; label: string }[] };
type DimensionScore = { code: string; name: string; score: number; sectionCode: string; sectionName: string };

function scoreTone(score: number) {
  if (score < 1) return { bar: "bg-rose-500", text: "text-rose-700" };
  if (score < 1.5) return { bar: "bg-amber-500", text: "text-amber-700" };
  return { bar: "bg-emerald-500", text: "text-emerald-700" };
}

function resultingLevel(score: number) {
  if (!Number.isFinite(score)) return "—";
  return score < 1 ? "Postulante" : score < 1.5 ? "Principiante" : "Oficial";
}

function displayLevel(level:string){return level.charAt(0)+level.slice(1).toLocaleLowerCase("es")}

function DimensionScoreChart({ details, responses }: { details: ResultDetail[]; responses: ResponseRow[] }) {
  const dimensions = useMemo<DimensionScore[]>(() => {
    const sectionNames = new Map(details.filter(item => item.scopeType === "SECTION").map(item => [item.scopeCode, item.scopeName]));
    const stored = details.filter(item => item.scopeType === "DIMENSION" && item.score !== null).map(item => {
      const [sectionCode = "GENERAL"] = item.scopeCode.split(":");
      return { code: item.scopeCode, name: item.scopeName, score: item.score!, sectionCode, sectionName: sectionNames.get(sectionCode) ?? "Evaluación integral" };
    });
    if (stored.length) return stored;
    const grouped = new Map<string, { name: string; total: number; count: number }>();
    for (const response of responses) {
      const current = grouped.get(response.dimensionCode) ?? { name: response.dimensionName, total: 0, count: 0 };
      current.total += response.score;
      current.count += 1;
      grouped.set(response.dimensionCode, current);
    }
    return [...grouped.entries()].map(([code, item]) => ({ code, name: item.name, score: item.total / item.count, sectionCode: "GENERAL", sectionName: "Evaluación integral" }));
  }, [details, responses]);
  const groups = useMemo(() => {
    const rows = new Map<string, { name: string; items: DimensionScore[] }>();
    for (const dimension of dimensions) {
      const group = rows.get(dimension.sectionCode) ?? { name: dimension.sectionName, items: [] };
      group.items.push(dimension);
      rows.set(dimension.sectionCode, group);
    }
    return [...rows.entries()];
  }, [dimensions]);

  return <article className="rounded-2xl bg-white p-5 shadow-sm">
    <div className="flex items-start gap-3"><span className="grid h-10 w-10 shrink-0 place-items-center rounded-xl bg-cyan-50 text-cyan-700"><BarChart3 size={21}/></span><div><h2 className="text-xl font-bold">Puntaje global por dimensión</h2><p className="mt-1 text-sm text-slate-600">Las barras muestran el resultado enviado en una escala de 0 a 2. Permiten identificar qué dimensiones elevan o reducen el puntaje global.</p></div></div>
    <div className="mt-5 flex flex-wrap gap-4 text-xs font-semibold text-slate-600"><span><i className="mr-1 inline-block h-2.5 w-2.5 rounded-full bg-rose-500"/>Postulante: menor a 1</span><span><i className="mr-1 inline-block h-2.5 w-2.5 rounded-full bg-amber-500"/>Principiante: 1 a 1.49</span><span><i className="mr-1 inline-block h-2.5 w-2.5 rounded-full bg-emerald-500"/>Oficial: 1.5 a 2</span></div>
    <div className="mt-6 space-y-7">{groups.map(([sectionCode, group]) => <section key={sectionCode}><div className="mb-3 flex items-center justify-between border-b pb-2"><h3 className="font-bold text-slate-800">{group.name}</h3><span className="text-xs font-semibold text-slate-400">{group.items.length} dimensiones</span></div><div className="space-y-4">{group.items.map(dimension => { const tone = scoreTone(dimension.score); return <div key={dimension.code} className="grid gap-2 md:grid-cols-[minmax(11rem,18rem)_minmax(14rem,1fr)_5.5rem] md:items-center"><p className="text-sm font-semibold text-slate-700">{dimension.name}</p><div className="relative h-4 overflow-hidden rounded-full bg-slate-100" aria-label={`${dimension.name}: ${dimension.score.toFixed(2)} de 2`} role="img"><span className="absolute inset-y-0 left-1/2 z-10 border-l border-dashed border-slate-400/70"/><span className="absolute inset-y-0 left-3/4 z-10 border-l border-dashed border-slate-400/70"/><span className={`block h-full rounded-full ${tone.bar}`} style={{ width: `${Math.max(0, Math.min(dimension.score / 2 * 100, 100))}%` }}/></div><p className={`text-right text-sm font-bold ${tone.text}`}>{dimension.score.toFixed(2)} <span className="font-medium text-slate-400">/ 2</span></p></div>})}</div></section>)}</div>
    <p className="mt-6 rounded-xl bg-slate-50 p-3 text-sm text-slate-600">La calibración ajusta únicamente el puntaje global final. Los resultados por dimensión y las respuestas originales se conservan sin cambios.</p>
  </article>;
}

export function CalibrationPage() {
  const id = new URLSearchParams(location.search).get("id");
  const [data, setData] = useState<Detail | null>(null), [score, setScore] = useState(0), [scoreInput, setScoreInput] = useState("0.00"), [comments, setComments] = useState(""), [message, setMessage] = useState(""), [confirming, setConfirming] = useState(false), [saving, setSaving] = useState(false), [confirmError, setConfirmError] = useState("");
  const [strengths, setStrengths] = useState("");
  const [opportunities, setOpportunities] = useState("");
  const [revision,setRevision] = useState(0);
  const [masteryTeamId, setMasteryTeamId] = useState("");
  const [loadError, setLoadError] = useState("");
  const [evaluateMastery,setEvaluateMastery]=useState(false),[training, setTraining] = useState(false), [trainedPersonId, setTrainedPersonId] = useState(""), [trainingEvidence, setTrainingEvidence] = useState(""), [camp, setCamp] = useState(false), [campName, setCampName] = useState(""), [campDate, setCampDate] = useState(""), [campEvidence, setCampEvidence] = useState("");

  useEffect(() => {
    if (!id) return;
    setLoadError("");
    fetch(`${apiUrl}/api/maturity/admin/calibrations/${id}`, { headers: demoHeaders }).then(async response => {
      if (!response.ok) throw new Error("No se pudo cargar la calibración");
      return response.json() as Promise<Detail>;
    }).then(item => { const initialScore = item.calibratedScore ?? baseForCalibration(item); setData(item); setScore(initialScore ?? Number.NaN); setScoreInput(initialScore===null?"":calibrationInput(initialScore)); setComments(item.calibrationComments ?? ""); setStrengths(item.calibrationStrengths ?? ""); setOpportunities(item.calibrationOpportunities ?? ""); }).catch((error: Error) => setLoadError(error.message));
  }, [id,revision]);

  if (!data) return <main className="mx-auto max-w-6xl space-y-4 px-4 py-6 sm:px-6">
    <a href="/madurez/calibraciones" className="text-sm font-bold underline">Volver a Calibraciones</a>
    {!id ? <EmptyState title="Selecciona un caso" detail="Abre una persona desde la bandeja de Calibraciones."/>
      : loadError ? <ErrorState message={loadError} onRetry={() => setRevision(value => value + 1)}/>
      : <LoadingState label="Cargando revisión…"/>}
  </main>;
  const baseline = baseForCalibration(data);
  const readonly = Boolean(data.calibratedAt), official = Number.isFinite(score) && score >= 1.5, changed = Number.isFinite(score) && baseline !== null && Math.abs(score - baseline) > 0.000001, significantAdjustment = baseline !== null && changed && Math.abs(score - baseline) > 0.25, wantsMastery = official&&evaluateMastery;
  const eligibleTeam = data.officialTeamMaturities.length === 1 ? data.officialTeamMaturities[0].id : masteryTeamId;
  const masteryComplete = training && Boolean(trainedPersonId) && Boolean(trainingEvidence.trim()) && camp && Boolean(campName.trim()) && Boolean(campDate) && Boolean(campEvidence.trim()) && data.officialTeamMaturities.some(item => item.id === eligibleTeam);
  const valid = !readonly && data.integrity.canCalibrate && baseline !== null && Number.isFinite(score) && score >= 0 && score <= 2 && (!changed || Boolean(comments.trim())) && (!wantsMastery || masteryComplete);
  const finalLevel=readonly?displayLevel(data.level):(wantsMastery&&masteryComplete?"Maestro":resultingLevel(score));

  async function save() {
    if (!valid || saving) return;
    setSaving(true); setConfirmError("");
    const mastery = wantsMastery&&masteryComplete ? { trainedPersonId, trainingEvidence: trainingEvidence.trim(), trainingVerified: true, campVerified: true, campName: campName.trim(), campDate, campEvidence: campEvidence.trim(), teamMaturityId: eligibleTeam } : undefined;
    try {
      const response = await fetch(`${apiUrl}/api/maturity/admin/calibrations/${data!.id}`, { method: "PATCH", headers: { ...demoHeaders, "Content-Type": "application/json" }, body: JSON.stringify({ calibratedScore: score, comments: comments || undefined, strengths, opportunities, mastery }) });
      const body = await response.json().catch(() => ({}));
      if (response.ok) { setData({ ...data!, calibratedScore: score, calibratedAt: new Date().toISOString(), calibrationComments: comments,calibrationStrengths: strengths,calibrationOpportunities: opportunities,level:body.level??data!.level }); setScoreInput(calibrationInput(score)); setMessage(`Calibración guardada. Nivel final ${displayLevel(body.level ?? finalLevel)}.`); setConfirming(false); }
      else setConfirmError(body.message ?? "No se pudo guardar la calibración");
    } catch (error) { setConfirmError(error instanceof Error ? error.message : "No se pudo guardar la calibración"); } finally { setSaving(false); }
  }

  return <main className="min-h-screen bg-slate-100 text-slate-950">
    <div className="mx-auto max-w-6xl space-y-5 px-4 py-6 sm:px-6">
      <header className="min-w-0">
        <a href="/madurez/calibraciones" className="text-sm font-bold text-emerald-800 underline">Volver a Calibraciones</a>
        <h1 className="mt-3 text-2xl font-bold sm:text-3xl">Revisión completa</h1>
        <h2 className="mt-2 text-lg font-bold [overflow-wrap:anywhere]">{data.person}</h2>
        <p className="mt-1 text-sm text-slate-600 [overflow-wrap:anywhere]">{data.role} · {data.team} · {data.period}</p>
        <p className="mt-1 text-sm text-slate-600 [overflow-wrap:anywhere]">{data.model ? `${data.model.name} · versión ${data.model.version}` : "Modelo histórico por identificar."}</p>
      </header>
      {!readonly && <CalibrationNextStep detail={data}/>}
      <CalibrationScores detail={data}/>
      <CalibrationComparison detail={data} onAssigned={() => setRevision(value => value + 1)}/>
      <article className="space-y-4 rounded-xl border bg-white p-4 sm:p-5">
        <h2 className="text-lg font-bold">Resultado oficial</h2>
        {readonly && <p role="status" className="rounded-lg bg-emerald-50 p-3 text-sm font-semibold text-emerald-900">{message || "Resultado final guardado."}</p>}
        <CalibrationFields disabled={readonly || !data.integrity.canCalibrate} readonly={readonly}
          baseline={baseline} score={score} input={scoreInput} finalLevel={finalLevel} comments={comments} changed={changed}
          onInput={value => { setScoreInput(value); setScore(value.trim() ? Number(value) : Number.NaN); }}
          onBlur={() => { if (Number.isFinite(score)) setScoreInput(calibrationInput(score)); }} onComments={setComments}/>
        <CalibrationNotes strengths={strengths} opportunities={opportunities} disabled={readonly || !data.integrity.canCalibrate} onStrengths={setStrengths} onOpportunities={setOpportunities}/>
        {significantAdjustment && <p className="rounded-lg bg-amber-50 p-3 text-sm text-amber-950">La diferencia supera ±0.25. Detalla la evidencia del ajuste.</p>}

        {!readonly && data.integrity.canCalibrate && <section className="rounded-xl border border-slate-200 bg-slate-50 p-4">
          <h3 className="font-bold">Evaluación para nivel Maestro</h3>
          {official ? <label className="mt-3 flex items-start gap-2 text-sm font-semibold">
            <input type="checkbox" checked={evaluateMastery} onChange={event => setEvaluateMastery(event.target.checked)} className="mt-1"/>
            Verificar requisitos de Maestro
          </label> : <p className="mt-1 text-sm text-slate-600">Disponible cuando el puntaje alcanza el nivel Oficial (1.50).</p>}
          {wantsMastery && <>
            <p className="mt-3 text-sm text-slate-700">Documenta la formación y el campamento. Selecciona un equipo en nivel Oficial del mismo período.</p>
            <div className="mt-3 grid gap-3 lg:grid-cols-2">
              <section className="min-w-0 space-y-3 rounded-lg border bg-white p-3">
                <h4 className="font-bold">Formación</h4>
                <label className="flex items-start gap-2 text-sm"><input type="checkbox" checked={training} onChange={event => setTraining(event.target.checked)} className="mt-1"/>Ha formado a una persona</label>
                {training && <>
                  <label className="block text-sm font-semibold">Persona formada<select className="control mt-1 block w-full" value={trainedPersonId} onChange={event => setTrainedPersonId(event.target.value)}><option value="">Selecciona una persona</option>{data.people.map(person => <option key={person.id} value={person.id}>{person.names}</option>)}</select></label>
                  <label className="block text-sm font-semibold">Evidencia de formación<textarea className="control mt-1 block w-full" value={trainingEvidence} onChange={event => setTrainingEvidence(event.target.value)} rows={2}/></label>
                </>}
              </section>
              <section className="min-w-0 space-y-3 rounded-lg border bg-white p-3">
                <h4 className="font-bold">Campamento</h4>
                <label className="flex items-start gap-2 text-sm"><input type="checkbox" checked={camp} onChange={event => setCamp(event.target.checked)} className="mt-1"/>Ha facilitado un campamento</label>
                {camp && <>
                  <label className="block text-sm font-semibold">Nombre del campamento<input className="control mt-1 block w-full" value={campName} onChange={event => setCampName(event.target.value)}/></label>
                  <label className="block text-sm font-semibold">Fecha del campamento<input type="date" max={new Date().toISOString().slice(0, 10)} className="control mt-1 block w-full" value={campDate} onChange={event => setCampDate(event.target.value)}/></label>
                  <label className="block text-sm font-semibold">Evidencia del campamento<textarea className="control mt-1 block w-full" value={campEvidence} onChange={event => setCampEvidence(event.target.value)} rows={2}/></label>
                </>}
              </section>
            </div>
            {data.officialTeamMaturities.length ? <label className="mt-3 block text-sm font-semibold">Equipo Oficial
              <select className="control mt-1 block w-full" value={eligibleTeam} onChange={event => setMasteryTeamId(event.target.value)}>
                {data.officialTeamMaturities.length > 1 && <option value="">Selecciona un equipo</option>}
                {data.officialTeamMaturities.map(team => <option key={team.id} value={team.id}>{data.teams?.find(item => item.id === team.teamId)?.label ?? data.team}</option>)}
              </select>
            </label> : <p className="mt-3 rounded-lg bg-amber-50 p-3 text-sm text-amber-950">Falta un equipo en nivel Oficial para este período. <a href="/madurez/equipos?tab=teams" className="font-bold underline">Revisar resultados de equipos</a></p>}
            <p className="mt-3 text-sm font-semibold text-slate-700">{masteryComplete ? "Los tres requisitos están completos." : "Completa los requisitos para guardar el nivel Maestro."}</p>
          </>}
        </section>}
        {!readonly && <div className="border-t pt-4">
          <button type="button" disabled={!valid} onClick={() => { setConfirmError(""); setConfirming(true); }} className="brand-action w-full rounded-lg px-4 py-2 font-bold disabled:opacity-40 sm:w-auto">Revisar y guardar</button>
        </div>}
      </article>
      <DimensionScoreChart details={data.resultDetails ?? []} responses={data.responses}/>
    </div>
    {confirming && <CalibrationConfirmation detail={data} score={score} finalLevel={finalLevel} busy={saving} error={confirmError}
      onClose={() => setConfirming(false)} onConfirm={() => void save()}/>}
  </main>;
}
