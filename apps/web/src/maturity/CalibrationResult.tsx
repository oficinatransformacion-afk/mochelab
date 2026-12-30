import { Scale } from "lucide-react";
import { ConfirmationDialog } from "../components/ConfirmationDialog";
import { baseForCalibration, calibrationInput, calibrationReferenceLabel, type CalibrationReviewContext } from "./CalibrationComparison";

export function CalibrationScores({ detail }: { detail: CalibrationReviewContext }) {
  const baseline = baseForCalibration(detail);
  return <dl className="grid min-w-0 gap-3 sm:grid-cols-2">
    <div className="rounded-xl border border-slate-200 bg-white p-4">
      <dt className="text-sm font-semibold text-slate-600">Autoevaluación</dt>
      <dd className="mt-1 text-2xl font-bold tabular-nums">{calibrationInput(detail.originalScore)}</dd>
    </div>
    <div className="rounded-xl border border-emerald-200 bg-emerald-50 p-4">
      <dt className="text-sm font-semibold text-emerald-900">{calibrationReferenceLabel(detail)}</dt>
      <dd className="mt-1 text-2xl font-bold tabular-nums">{baseline === null ? "Pendiente" : calibrationInput(baseline)}</dd>
      {baseline === null && <dd className="mt-1 text-sm text-emerald-900">Disponible cuando se completen las evaluaciones.</dd>}
    </div>
  </dl>;
}

export function CalibrationFields({ disabled, readonly, baseline, score, input, finalLevel, comments, changed, onInput, onBlur, onComments }: {
  disabled: boolean; readonly: boolean; baseline: number | null; score: number; input: string; finalLevel: string;
  comments: string; changed: boolean; onInput: (value: string) => void; onBlur: () => void; onComments: (value: string) => void;
}) {
  const outOfRange = input.trim() !== "" && (!Number.isFinite(score) || score < 0 || score > 2);
  return <div className="space-y-4">
    <div className="grid gap-4 rounded-xl border border-slate-200 bg-slate-50 p-4 sm:grid-cols-[minmax(0,1fr)_auto] sm:items-end">
      <label className="block text-sm font-bold">Puntaje calibrado
        <input disabled={disabled} type="number" min="0" max="2" step=".0001" value={input}
          onChange={event => onInput(event.target.value)} onBlur={onBlur} aria-invalid={outOfRange}
          className="control mt-1 block w-full min-w-0 text-xl font-bold tabular-nums"/>
      </label>
      <p className="text-sm text-slate-700">Nivel <strong>{finalLevel}</strong></p>
    </div>
    {outOfRange && <p role="alert" className="text-sm font-semibold text-rose-800">Ingresa un puntaje de 0 a 2.</p>}
    {!readonly && !disabled && !outOfRange && <p className="text-sm text-slate-700">
      {changed && baseline !== null ? `Ajuste de ${score > baseline ? "+" : ""}${calibrationInput(score - baseline)} puntos frente a la referencia. Escribe la justificación para guardar.`
        : input === "" ? "Ingresa el puntaje para guardar el resultado."
        : "Puedes guardar el puntaje de referencia sin añadir una justificación."}
    </p>}
    <label className="block text-sm font-bold">Justificación del ajuste
      {changed && !readonly && <span className="text-rose-800"> (obligatoria)</span>}
      <textarea disabled={disabled} rows={3} maxLength={4000} value={comments} onChange={event => onComments(event.target.value)}
        aria-invalid={changed && !comments.trim() && !disabled}
        placeholder="Describe la evidencia que sustenta el ajuste" className="control mt-1 block w-full font-normal"/>
    </label>
  </div>;
}

export function CalibrationConfirmation({ detail, score, finalLevel, busy, error, next = false, onClose, onConfirm }: {
  detail: CalibrationReviewContext & { person: string; role: string; period: string };
  score: number; finalLevel: string; busy: boolean; error: string; next?: boolean; onClose: () => void; onConfirm: () => void;
}) {
  const baseline = baseForCalibration(detail);
  const adjusted = baseline !== null && Math.abs(score - baseline) > 0.000001;
  return <ConfirmationDialog title={next ? "Guardar y continuar" : "Confirmar resultado oficial"}
    description={`${detail.person} · ${detail.role} · ${detail.period}`} icon={<Scale size={20}/>}
    confirmLabel={next ? "Guardar y abrir siguiente" : "Guardar resultado oficial"} busy={busy} error={error} onClose={onClose} onConfirm={onConfirm}>
    <dl className="grid gap-3 sm:grid-cols-2">
      <div className="rounded-xl border p-3"><dt className="text-sm font-semibold text-slate-600">{calibrationReferenceLabel(detail)}</dt><dd className="text-xl font-bold">{baseline === null ? "Pendiente" : calibrationInput(baseline)}</dd></div>
      <div className="rounded-xl border border-emerald-200 bg-emerald-50 p-3"><dt className="text-sm font-semibold text-emerald-900">Puntaje final</dt><dd className="text-xl font-bold">{calibrationInput(score)} <span className="text-sm">{finalLevel}</span></dd></div>
    </dl>
    {adjusted && baseline !== null && <p className="mt-3 rounded-lg bg-sky-50 p-3 text-sm text-sky-950">Ajuste de {score > baseline ? "+" : ""}{calibrationInput(score - baseline)} puntos. Se guardará la justificación.</p>}
    <p className="mt-3 text-sm text-slate-700">El resultado quedará cerrado para esta persona y rol.</p>
  </ConfirmationDialog>;
}
