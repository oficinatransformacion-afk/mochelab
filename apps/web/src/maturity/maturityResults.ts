export type MaturityOption = { id: string; label: string };
export type MaturityPeriod = MaturityOption & {
  code: string; status: "PLANIFICADO" | "AUTOEVALUACION" | "CALIBRACION" | "CERRADO" | "CANCELADO"; active: boolean;
  teamIds?: string[];
};
export type TeamResult = {
  id: string; teamId: string; team: string; program: string; period: string; periodId: string;
  score: number; level: string; evaluatedAt: string; comments: string | null;
};
export type PeriodParticipant = {
  personId: string; person: string; personDni: string; roleId: string; role: string; team: string; teamIds: string[];
  selfSubmitted: boolean; reviewersPending: number;
};
export type RoleResult = PeriodParticipant & {
  id: string; period: string; periodId: string; score: number; selfAssessmentScore: number | null;
  calibratedScore: number | null; calibratedAt: string | null; level: string; evaluatedAt: string; legacyRecord: boolean;
};
export type PeriodPopulation = {
  roster: "FROZEN" | "PARTIAL" | "UNAVAILABLE"; cases: PeriodParticipant[];
};
export type RoleEntry = PeriodParticipant & { result?: RoleResult };
export type RoleView = "ALL" | "MISSING" | "REVIEWS" | "READY" | "CALIBRATED" | "SIGNIFICANT";

export const maturityLevels = ["4. MAESTRO", "3. OFICIAL", "2. PRINCIPIANTE", "1. POSTULANTE", "SIN EVALUACIÓN"] as const;

export function normalize(value: string) {
  return value.normalize("NFD").replace(/[\u0300-\u036f]/g, "").trim().toUpperCase();
}

export function levelKey(value?: string) {
  const label = normalize(value ?? "").replace(/^\d+\.\s*/, "");
  return maturityLevels.find(level => level.replace(/^\d+\.\s*/, "") === label) ?? "SIN EVALUACIÓN";
}

export function levelName(value: string) {
  const label = value.replace(/^\d+\.\s*/, "").toLocaleLowerCase("es");
  return label.charAt(0).toLocaleUpperCase("es") + label.slice(1);
}

export function periodStatusLabel(period: MaturityPeriod) {
  if (period.status === "AUTOEVALUACION") return period.active ? "Evaluaciones abiertas" : "Evaluaciones en pausa";
  return { PLANIFICADO: "Planificado", CALIBRACION: "En calibración", CERRADO: "Cerrado", CANCELADO: "Cancelado" }[period.status];
}

export function isCalibrated(result?: RoleResult) {
  return result?.calibratedScore != null;
}

export function isFinal(result: RoleResult) {
  return isCalibrated(result) || result.legacyRecord;
}

export function average(scores: number[]) {
  return scores.length ? scores.reduce((total, score) => total + score, 0) / scores.length : null;
}

export function roleScore(result?: RoleResult) {
  return result ? result.calibratedScore ?? result.selfAssessmentScore ?? result.score : null;
}

export function scoreText(score: number | null) {
  return score === null ? "—" : score.toFixed(2);
}

export function participantKey(item: PeriodParticipant) {
  return `${item.personId}:${item.roleId}`;
}

export function periodRoleEntries(cases: PeriodParticipant[], results: RoleResult[]) {
  const resultsByRole = new Map<string, RoleResult>();
  for (const result of results) {
    const key = participantKey(result);
    const previous = resultsByRole.get(key);
    if (!previous || (!isFinal(previous) && isFinal(result))) resultsByRole.set(key, result);
  }
  const knownParticipants = new Set(cases.map(participantKey));
  const entries: RoleEntry[] = cases.map(item => ({ ...item, result: resultsByRole.get(participantKey(item)) }));
  for (const [key, result] of resultsByRole) {
    if (!knownParticipants.has(key)) entries.push({ ...result, result });
  }
  return entries;
}

export function matchesRoleView(entry: RoleEntry, view: RoleView) {
  const result = entry.result;
  switch (view) {
    case "MISSING": return !entry.selfSubmitted && !result?.legacyRecord;
    case "REVIEWS": return entry.reviewersPending > 0;
    case "READY": return entry.selfSubmitted && entry.reviewersPending === 0 && !isCalibrated(result) && !result?.legacyRecord;
    case "CALIBRATED": return isCalibrated(result);
    case "SIGNIFICANT": return result?.selfAssessmentScore != null && result.calibratedScore != null &&
      Math.abs(result.calibratedScore - result.selfAssessmentScore) > 0.25;
    case "ALL": return true;
  }
}

export function entryStatus(entry: RoleEntry) {
  if (isCalibrated(entry.result)) return "Calibración final";
  if (entry.result?.legacyRecord) return "Resultado histórico";
  if (!entry.selfSubmitted && entry.reviewersPending > 0) return "Autoevaluación y evaluaciones pendientes";
  if (!entry.selfSubmitted) return "Sin autoevaluación";
  if (entry.reviewersPending > 0) return "Evaluaciones asignadas pendientes";
  return "Pendiente de calibración";
}
