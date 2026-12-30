import { useState } from "react";
import { apiUrl, demoHeaders } from "../directory/DirectoryShell";

type Answer = { behaviorId: string; score: number; comments?: string | null };
export type ComparisonResponse = Answer & { statement: string; dimensionName: string };
export type LeaderReview = {
  leaderId: string;
  leaderName: string;
  submittedAt: string | null;
  score: number | null;
  answers: Answer[] | null;
};
export type ExternalReview = {
  id: string; name: string; submittedAt: string | null; score: number | null; answers: Answer[] | null;
  teams: Array<{ teamId: string; team: string; role: string }>;
};
export type CalibrationReviewContext = {
  automaticReview: boolean;
  externalReviews: ExternalReview[];
  externalReviewAverage: number | null;
  originalScore: number;
  leaderReview: LeaderReview | null;
};

export function baseForCalibration(detail: CalibrationReviewContext): number | null {
  if (detail.automaticReview) return detail.externalReviewAverage;
  return detail.leaderReview?.score ?? detail.originalScore;
}

export function calibrationReferenceLabel(detail: CalibrationReviewContext): string {
  if (detail.automaticReview) return `Promedio de evaluadores (${detail.externalReviews.length})`;
  return detail.leaderReview?.score != null ? "Puntaje del líder" : "Puntaje de autoevaluación";
}

function hasReviewScore(review: ExternalReview) {
  return Boolean(review.submittedAt) && review.score !== null;
}
type Candidate = { id: string; email: string; person: { id: string; names: string } | null };

export function calibrationInput(value: number) {
  return value.toFixed(4).replace(/(\.\d{2}[1-9]?)0+$/, "$1");
}

export function CalibrationNextStep({ detail }: { detail: CalibrationReviewContext & {
  periodStatus: string; requiresLeaderReview: boolean; model: object | null;
  integrity: { canCalibrate: boolean; reason: string | null };
} }) {
  if (detail.integrity.canCalibrate) return null;
  const pending = detail.automaticReview
    ? detail.externalReviews.filter(review => !hasReviewScore(review)).length
    : Number(detail.requiresLeaderReview && (!detail.leaderReview?.submittedAt || detail.leaderReview.score === null));
  const canAdvance = detail.periodStatus === "AUTOEVALUACION" && !pending && detail.model !== null &&
    (!detail.automaticReview || detail.externalReviewAverage !== null);
  return <div className="rounded-xl border border-amber-200 bg-amber-50 p-3 text-sm text-amber-950">
    {pending ? <><p className="font-bold">Aún faltan respuestas</p><p>
      {pending === 1 ? "Queda una evaluación por enviar." : `Quedan ${pending} evaluaciones por enviar.`}
      {" "}Cuando se reciban todas, podrás continuar con la calibración del período.
    </p></> : canAdvance ? <>
      <p className="font-bold">Ya puedes revisar el comparativo</p>
      <p>Para guardar el resultado oficial, pasa el período a Calibración cuando estén completos todos sus casos.</p>
      <a href="/madurez/periodos" className="mt-1 inline-block font-bold underline">Ir a Periodos de Madurez</a>
    </> : <><p className="font-bold">Calibración no disponible</p><p>{detail.integrity.reason || "Revisa el estado del período."}</p></>}
  </div>;
}

const level = (score: number) => score < 1 ? "Postulante" : score < 1.5 ? "Principiante" : "Oficial";

function AssignLeader({ id, personId, current, onAssigned }: { id: string; personId: string; current: LeaderReview | null; onAssigned: () => void }) {
  const [search, setSearch] = useState("");
  const [candidates, setCandidates] = useState<Candidate[]>([]);
  const [candidate, setCandidate] = useState("");
  const [busy, setBusy] = useState(false);
  const [searched, setSearched] = useState(false);
  const [error, setError] = useState("");

  async function request(action: "search" | "assign") {
    setBusy(true);
    setError("");
    try {
      const response = action === "search"
        ? await fetch(`${apiUrl}/api/maturity/admin/leader-options?search=${encodeURIComponent(search.trim())}`, { headers: demoHeaders })
        : await fetch(`${apiUrl}/api/maturity/admin/calibrations/${id}/leader`, {
          method: "PATCH", headers: { ...demoHeaders, "Content-Type": "application/json" }, body: JSON.stringify({ leaderId: candidate }),
        });
      const body = await response.json().catch(() => null);
      if (!response.ok) throw new Error(typeof body?.message === "string" ? body.message : "No se pudo completar la asignación del líder.");
      if (action === "assign") onAssigned();
      else {
        setCandidates((body as Candidate[]).filter(item => item.person && item.person.id !== personId));
        setCandidate("");
        setSearched(true);
      }
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "No se pudo completar la operación.");
    } finally {
      setBusy(false);
    }
  }

  return <details className="mt-3 rounded-lg border border-slate-200 p-3">
    <summary className="cursor-pointer font-bold text-slate-800">{current ? "Cambiar líder directo" : "Asignar líder directo"}</summary>
    <form className="mt-3 space-y-2" onSubmit={event => { event.preventDefault(); if (!busy && search.trim()) void request("search"); }}>
      <label className="block text-sm">Nombre o correo del líder<input value={search} maxLength={120} onChange={event => { setSearch(event.target.value); setCandidate(""); setCandidates([]); setSearched(false); }} className="control mt-1 w-full" /></label>
      <button disabled={busy || !search.trim()} className="rounded-lg border px-3 py-2 text-sm font-bold disabled:opacity-40">Buscar cuenta</button>
    </form>
    {searched && !candidates.length && <p className="mt-2 text-sm text-slate-600">No se encontraron cuentas activas vinculadas al Directorio.</p>}
    {candidates.length > 0 && <div className="mt-3 space-y-2">
      <label className="block text-sm">Cuenta del líder<select className="control mt-1 w-full" value={candidate} onChange={event => setCandidate(event.target.value)}>
        <option value="">Selecciona una cuenta</option>
        {candidates.map(item => <option key={item.id} value={item.id}>{item.person?.names} · {item.email}</option>)}
      </select></label>
      <button type="button" disabled={busy || !candidate} onClick={() => void request("assign")} className="brand-action rounded-lg px-3 py-2 text-sm font-bold disabled:opacity-40">Confirmar líder</button>
    </div>}
    {error && <p role="alert" className="mt-2 text-sm text-rose-800">{error}</p>}
  </details>;
}

export function CalibrationComparison({ detail, onAssigned }: {
  detail: CalibrationReviewContext & {
    id: string; personId: string; periodStatus: string; calibratedAt: string | null; requiresLeaderReview: boolean;
    responses: ComparisonResponse[];
  };
  onAssigned: () => void;
}) {
  const review = detail.leaderReview;
  if (detail.automaticReview) return <TeamComparison responses={detail.responses} reviews={detail.externalReviews}/>;
  const leaderAnswers = new Map((review?.answers ?? []).map(answer => [answer.behaviorId, answer]));
  function gap(item: ComparisonResponse) {
    const other = leaderAnswers.get(item.behaviorId);
    return other === undefined ? 0 : other.score - item.score;
  }
  const responses = [...detail.responses].sort((a, b) => Math.abs(gap(b)) - Math.abs(gap(a)));
  return <section className="rounded-2xl border bg-white p-5">
    <h3 className="font-bold">Comparativo por comportamiento</h3>
    <div className="my-3 grid grid-cols-2 gap-2 text-sm">
      <div className="rounded-xl bg-slate-50 p-3"><p>Autoevaluación</p><strong className="text-xl">{detail.originalScore.toFixed(2)}</strong><p>{level(detail.originalScore)}</p></div>
      <div className="rounded-xl bg-slate-50 p-3"><p>Evaluación del líder</p>
        {review?.score != null && review.submittedAt ? <><strong className="text-xl">{review.score.toFixed(2)}</strong><p>{level(review.score)} · {review.leaderName}</p></>
          : <p className="font-semibold text-slate-600">{detail.requiresLeaderReview ? review ? `Pendiente · ${review.leaderName}` : "Líder por asignar" : "Sin evaluación del líder en este registro"}</p>}
      </div>
    </div>
    {detail.requiresLeaderReview && !review?.submittedAt && !detail.calibratedAt && detail.periodStatus === "AUTOEVALUACION" &&
      <AssignLeader key={detail.id + (review?.leaderId ?? "")} id={detail.id} personId={detail.personId} current={review} onAssigned={onAssigned}/>}
    <div className="mt-3 divide-y">
      {responses.map(item => {
        const leader = leaderAnswers.get(item.behaviorId);
        const difference = gap(item);
        return <details key={item.behaviorId} className="py-2">
          <summary className="cursor-pointer">
            <span className="text-xs font-semibold text-emerald-800">{item.dimensionName}</span>
            <span className="block text-sm font-medium">{item.statement}</span>
            <span className="mt-1 flex flex-wrap gap-x-4 gap-y-1 text-xs text-slate-600">
              <span>Autoevaluación <b>{item.score}</b></span>
              <span>Líder <b>{leader?.score ?? "—"}</b></span>
              {leader && <span className={difference ? "font-bold text-amber-800" : ""}>Diferencia <b>{difference > 0 ? "+" : ""}{difference}</b></span>}
            </span>
          </summary>
          <div className="mt-2 space-y-1 rounded-lg bg-slate-50 p-3 text-sm">
            <p><strong>Persona</strong> {item.comments || "Sin comentario"}</p>
            {leader && <p><strong>Líder</strong> {leader.comments || "Sin comentario"}</p>}
          </div>
        </details>;
      })}
      {!responses.length && <p className="text-sm text-slate-600">El registro no contiene respuestas por comportamiento.</p>}
    </div>
  </section>;
}

function TeamComparison({ responses, reviews }: { responses: ComparisonResponse[]; reviews: ExternalReview[] }) {
  const answers = reviews.map(review => new Map((review.answers ?? []).map(answer => [answer.behaviorId, answer])));
  function spread(row: ComparisonResponse) {
    const scores = [row.score, ...answers.flatMap(review => {
      const answer = review.get(row.behaviorId);
      return answer ? [answer.score] : [];
    })];
    return Math.max(...scores) - Math.min(...scores);
  }
  const ordered = [...responses].sort((first, second) => spread(second) - spread(first));
  return <section className="min-w-0 rounded-xl border bg-white p-4 sm:p-5" aria-labelledby="behavior-comparison-title">
    <h3 id="behavior-comparison-title" className="font-bold">Comparativo por comportamiento</h3>
    <p className="mt-1 text-sm text-slate-600">{reviews.filter(hasReviewScore).length} de {reviews.length} evaluaciones recibidas.</p>
    {reviews.length > 0 && <ul className="mt-4 grid min-w-0 gap-2 sm:grid-cols-2">
      {reviews.map(review => <li key={review.id} className="flex min-w-0 items-start justify-between gap-3 rounded-lg border border-slate-200 p-3 text-sm">
        <div className="min-w-0 [overflow-wrap:anywhere]">
          <strong>{review.name}</strong>
          {review.teams.map(team => <p key={team.teamId + team.role} className="mt-1 text-xs text-slate-600">{team.role} · {team.team}</p>)}
        </div>
        <strong className="shrink-0 tabular-nums">{review.submittedAt && review.score !== null ? calibrationInput(review.score) : "Pendiente"}</strong>
      </li>)}
    </ul>}
    {ordered.length > 0 && <p className="mt-4 text-sm text-slate-600">Las mayores diferencias aparecen primero. Abre un comportamiento para leer los comentarios.</p>}
    <div className="mt-2 divide-y">
      {ordered.map(row => <details key={row.behaviorId} className="min-w-0 py-3">
        <summary className="cursor-pointer rounded-sm [overflow-wrap:anywhere]">
          <span className="text-xs font-semibold text-slate-600">{row.dimensionName}</span>
          <span className="block font-semibold">{row.statement}</span>
          <span className="mt-2 flex min-w-0 flex-wrap gap-2 text-xs">
            <span className="rounded-md bg-slate-100 px-2 py-1">Autoevaluación <b>{row.score}</b></span>
            {reviews.map((review, index) => {
              const other = answers[index].get(row.behaviorId);
              return <span key={review.id} className={`min-w-0 rounded-md px-2 py-1 [overflow-wrap:anywhere] ${other && other.score !== row.score ? "bg-amber-50 text-amber-950" : "bg-slate-100"}`}>
                {review.name} <b>{other?.score ?? "—"}</b>
              </span>;
            })}
          </span>
        </summary>
        <div className="mt-3 space-y-2 rounded-lg bg-slate-50 p-3 text-sm [overflow-wrap:anywhere]">
          <p><strong>Autoevaluación</strong> · {row.comments || "Sin comentario"}</p>
          {reviews.map((review, index) => <p key={review.id}><strong>{review.name}</strong> · {review.submittedAt ? answers[index].get(row.behaviorId)?.comments || "Sin comentario" : "Evaluación pendiente"}</p>)}
        </div>
      </details>)}
    </div>
    {!responses.length && <p className="mt-3 text-sm text-slate-600">El registro no contiene respuestas por comportamiento.</p>}
  </section>;
}


export function CalibrationNotes({ strengths, opportunities, disabled, onStrengths, onOpportunities }: {
  strengths: string; opportunities: string; disabled: boolean; onStrengths: (value: string) => void; onOpportunities: (value: string) => void;
}) {
  return <div className="mt-4 grid gap-3">
    <label className="text-sm font-semibold">Fortalezas<textarea className="mt-1 w-full rounded-lg border bg-white p-2 font-normal text-slate-950" rows={2} maxLength={4000} value={strengths} disabled={disabled} onChange={event => onStrengths(event.target.value)}/></label>
    <label className="text-sm font-semibold">Oportunidades de mejora<textarea className="mt-1 w-full rounded-lg border bg-white p-2 font-normal text-slate-950" rows={2} maxLength={4000} value={opportunities} disabled={disabled} onChange={event => onOpportunities(event.target.value)}/></label>
  </div>;
}
