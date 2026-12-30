import { useEffect, useRef, useState } from "react";
import { ArrowLeft, CheckCircle2, Send } from "lucide-react";
import { EmptyState, ErrorState, LoadingState } from "../components/AsyncState";
import { ConfirmationDialog } from "../components/ConfirmationDialog";
import { apiUrl, demoHeaders } from "../directory/DirectoryShell";
import { AssessmentAction, MaturitySteps, ResponseProgress } from "./MaturityWorkflow";

type Candidate = { personRoleId: string; person: string; dni: string; role: string; teams: string[]; submitted: boolean };
type Period = { id: string; name: string };
type Form = {
  personRoleId: string; person: string; role: string; team: string; canSubmit: boolean;
  period: Period & { configurationVersion: string | null };
  dimensions: { id: string; name: string; description: string | null; behaviors: {
    id: string; statement: string; options: { code: string; label: string; value: number }[];
  }[] }[];
};
type Receipt = { person: string; role: string; score: number };
const api = `${apiUrl}/api/maturity/assisted`;
const steps = ["Elegir persona y rol", "Registrar sus respuestas", "Registrar la asistencia"];

export function AssistedAssessmentPage() {
  const [items, setItems] = useState<Candidate[]>([]);
  const [period, setPeriod] = useState<Period | null>(null);
  const [search, setSearch] = useState("");
  const [selectedId, setSelectedId] = useState("");
  const [form, setForm] = useState<Form | null>(null);
  const [answers, setAnswers] = useState<Record<string, number>>({});
  const [step, setStep] = useState(0);
  const [reason, setReason] = useState("");
  const [method, setMethod] = useState("ENTREVISTA");
  const [notes, setNotes] = useState("");
  const [respondentConfirmed, setRespondentConfirmed] = useState(false);
  const [loading, setLoading] = useState(true);
  const [opening, setOpening] = useState(false);
  const [sending, setSending] = useState(false);
  const [confirm, setConfirm] = useState(false);
  const [error, setError] = useState("");
  const [submitError, setSubmitError] = useState("");
  const [receipt, setReceipt] = useState<Receipt | null>(null);
  const heading = useRef<HTMLHeadingElement>(null);

  async function loadCandidates() {
    setLoading(true);
    setError("");
    try {
      const response = await fetch(`${api}/options`, { headers: demoHeaders });
      const body = await response.json();
      if (!response.ok) throw new Error(body.message ?? "No se pudieron cargar los pendientes.");
      setPeriod(body.period);
      setItems(body.items);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "No se pudieron cargar los pendientes.");
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => { void loadCandidates(); }, []);
  useEffect(() => { heading.current?.focus(); }, [step, receipt]);

  const term = search.trim().toLocaleLowerCase("es");
  const pending = items.filter(item => !item.submitted);
  const matches = pending.filter(item => `${item.person} ${item.dni} ${item.role} ${item.teams.join(" ")}`.toLocaleLowerCase("es").includes(term));
  const behaviors = form?.dimensions.flatMap(dimension => dimension.behaviors) ?? [];
  const answered = behaviors.filter(item => answers[item.id] !== undefined).length;
  const complete = behaviors.length > 0 && answered === behaviors.length;
  const canSubmit = Boolean(form?.canSubmit && form.period.configurationVersion && complete && reason.trim() && method);

  async function openForm() {
    if (!selectedId || opening) return;
    if (form?.personRoleId === selectedId) { setStep(1); return; }
    setOpening(true);
    setError("");
    try {
      const response = await fetch(`${api}/self-assessment-form?personRoleId=${encodeURIComponent(selectedId)}`, { headers: demoHeaders });
      const body = await response.json();
      if (!response.ok) throw new Error(body.message ?? "No se pudo abrir el formulario.");
      setForm(body);
      setAnswers({});
      setReason("");
      setMethod("ENTREVISTA");
      setNotes("");
      setRespondentConfirmed(false);
      setReceipt(null);
      setStep(1);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "No se pudo abrir el formulario.");
    } finally {
      setOpening(false);
    }
  }

  async function send() {
    if (!form || !canSubmit || sending) return;
    setSending(true);
    setSubmitError("");
    try {
      const response = await fetch(`${api}/self-assessments`, {
        method: "POST", headers: { ...demoHeaders, "Content-Type": "application/json" },
        body: JSON.stringify({
          personRoleId: form.personRoleId, periodId: form.period.id, configurationVersion: form.period.configurationVersion,
          answers: behaviors.map(item => ({ behaviorId: item.id, score: answers[item.id] })),
          assistanceReason: reason.trim(), assistanceMethod: method, assistanceNotes: notes.trim() || undefined, respondentConfirmed,
        }),
      });
      const body = await response.json();
      if (!response.ok) throw new Error(body.message ?? "No se pudo registrar la autoevaluación.");
      setReceipt({ person: form.person, role: form.role, score: Number(body.score) });
      setItems(current => current.map(item => item.personRoleId === form.personRoleId ? { ...item, submitted: true } : item));
      setForm(null);
      setSelectedId("");
      setAnswers({});
      setConfirm(false);
      setStep(0);
    } catch (cause) {
      setSubmitError(cause instanceof Error ? cause.message : "No se pudo registrar la autoevaluación.");
    } finally {
      setSending(false);
    }
  }

  return <main className="min-h-screen bg-slate-100 text-slate-950">
    <div className="mx-auto max-w-6xl space-y-5 px-4 py-6 sm:px-6">
      <header>
        <h1 className="text-2xl font-bold sm:text-3xl">Evaluación asistida</h1>
        <p className="mt-2 text-sm text-slate-600">Registra la autoevaluación con las respuestas que te da la persona.</p>
        <a href="/madurez?vista=por-evaluar" className="mt-2 inline-block text-sm font-bold text-emerald-800 underline">Ir a Personas por evaluar</a>
      </header>
      {loading ? <LoadingState label="Buscando autoevaluaciones pendientes…"/>
        : error && !period ? <ErrorState message={error} onRetry={() => void loadCandidates()}/>
        : !period ? <EmptyState title="Sin período abierto" detail="Cuando se abra la autoevaluación de un período, aquí podrás seleccionar una persona y su rol."/>
        : <>
          <MaturitySteps steps={steps} active={step}/>
          <p className="text-sm font-semibold text-slate-700 [overflow-wrap:anywhere]">Período · {period.name}</p>
          {receipt && <section role="status" className="rounded-xl border border-emerald-200 bg-emerald-50 p-4 text-emerald-950">
            <h2 ref={heading} tabIndex={-1} className="flex items-center gap-2 font-bold"><CheckCircle2 size={19}/>Autoevaluación asistida enviada</h2>
            <p className="mt-2 text-sm">{receipt.person} · {receipt.role} · Puntaje preliminar {receipt.score.toFixed(2)}</p>
            <p className="mt-1 text-sm">Las respuestas están guardadas para la calibración.</p>
          </section>}
          {error && <ErrorState message={error} onRetry={() => void openForm()}/>}
          {step === 0 && <section className="space-y-4 rounded-xl border bg-white p-4 sm:p-5">
            <h2 className="text-lg font-bold">{receipt ? "Registrar otra autoevaluación" : steps[0]}</h2>
            {pending.length ? <>
              <label className="block text-sm font-semibold">Buscar persona, DNI, rol o equipo
                <input type="search" value={search} onChange={event => { setSearch(event.target.value); setSelectedId(""); }} className="control mt-1 block w-full"/>
              </label>
              <label className="block text-sm font-semibold">Persona y rol pendientes
                <select value={selectedId} onChange={event => setSelectedId(event.target.value)} className="control mt-1 block w-full" disabled={opening || !matches.length}>
                  <option value="">Selecciona una opción</option>
                  {matches.map(item => <option key={item.personRoleId} value={item.personRoleId}>{item.person} · {item.role} · {item.teams.join(", ")}</option>)}
                </select>
              </label>
              <p className="text-sm text-slate-600">{matches.length ? `${matches.length} coincidencias pendientes.` : "No hay coincidencias. Prueba con otro nombre o equipo."}</p>
              <button type="button" disabled={!selectedId || opening} onClick={() => void openForm()} className="brand-action w-full rounded-lg px-4 py-2 font-bold disabled:opacity-40 sm:w-auto">{opening ? "Abriendo formulario…" : "Abrir formulario"}</button>
            </> : <p className="text-sm text-slate-600">No hay autoevaluaciones pendientes para los equipos a los que tienes acceso.</p>}
          </section>}
          {step > 0 && form && <>
            <section className="rounded-xl border bg-white p-4 sm:p-5">
              <button type="button" onClick={() => setStep(step - 1)} className="mb-3 inline-flex items-center gap-2 text-sm font-bold text-slate-700"><ArrowLeft size={17}/>{step === 1 ? "Cambiar persona o rol" : "Volver a las respuestas"}</button>
              <h2 ref={heading} tabIndex={-1} className="text-lg font-bold">{steps[step]}</h2>
              <p className="mt-2 break-words text-sm text-slate-700">{form.person} · {form.role} · {form.team}</p>
            </section>
            {step === 1 && <>
              {!form.canSubmit && <EmptyState title="Autoevaluación no disponible" detail="Verifica si la autoevaluación ya fue enviada o si el período cerró."/>}
              {form.canSubmit && !behaviors.length && <EmptyState title="Sin comportamientos" detail="El formulario de este rol aún no tiene comportamientos disponibles."/>}
              {form.canSubmit && form.dimensions.map(dimension => <section key={dimension.id} className="min-w-0 divide-y rounded-xl border bg-white px-4 sm:px-5">
                <div className="py-4"><h3 className="font-bold">{dimension.name}</h3>{dimension.description && <p className="mt-1 text-sm text-slate-600">{dimension.description}</p>}</div>
                {dimension.behaviors.map(item => <fieldset key={item.id} className="min-w-0 py-4">
                  <legend className="sr-only">{item.statement}</legend>
                  <p className="font-semibold [overflow-wrap:anywhere]">{item.statement}</p>
                  <div className="mt-3 grid gap-2 sm:grid-cols-2">{item.options.map(option => <label key={option.code} className={`flex min-w-0 cursor-pointer items-start gap-2 rounded-lg border px-3 py-2.5 text-sm ${answers[item.id] === option.value ? "border-emerald-600 bg-emerald-50" : "border-slate-200"}`}>
                    <input type="radio" name={item.id} checked={answers[item.id] === option.value} className="mt-1 shrink-0" onChange={() => setAnswers(current => ({ ...current, [item.id]: option.value }))}/>
                    <span className="min-w-0 [overflow-wrap:anywhere]">{option.label}</span>
                  </label>)}</div>
                </fieldset>)}
              </section>)}
              {form.canSubmit && behaviors.length > 0 && <AssessmentAction>
                <ResponseProgress answered={answered} total={behaviors.length}/>
                <button type="button" disabled={!complete} onClick={() => setStep(2)} className="brand-action rounded-lg px-4 py-2 font-bold disabled:opacity-40">Continuar a datos de asistencia</button>
              </AssessmentAction>}
            </>}
            {step === 2 && <>
              <div className="space-y-4 rounded-xl border bg-white p-4 sm:p-5">
                <label className="block text-sm font-semibold">Motivo de la asistencia (obligatorio)
                  <textarea value={reason} onChange={event => setReason(event.target.value)} rows={3} className="control mt-1 w-full"/>
                </label>
                <label className="block text-sm font-semibold">Medio utilizado (obligatorio)
                  <select value={method} onChange={event => setMethod(event.target.value)} className="control mt-1 block w-full">
                    <option value="ENTREVISTA">Entrevista</option><option value="REUNION_PRESENCIAL">Reunión presencial</option><option value="VIDEOLLAMADA">Videollamada</option><option value="LLAMADA">Llamada</option><option value="FORMULARIO_FISICO">Formulario físico</option>
                  </select>
                </label>
                <label className="block text-sm font-semibold">Observaciones (opcional)
                  <textarea value={notes} onChange={event => setNotes(event.target.value)} rows={3} className="control mt-1 w-full"/>
                </label>
                <label className="flex items-start gap-3 rounded-lg bg-slate-50 p-3 text-sm">
                  <input type="checkbox" className="mt-1" checked={respondentConfirmed} onChange={event => setRespondentConfirmed(event.target.checked)}/>
                  <span>La persona confirmó que estas respuestas representan su autoevaluación.</span>
                </label>
              </div>
              <AssessmentAction>
                <p className="text-sm text-slate-700">{canSubmit ? "Las respuestas y los datos de asistencia están listos para enviar." : "Completa el motivo y el medio de asistencia para habilitar el envío."}</p>
                <button type="button" disabled={!canSubmit} onClick={() => { setConfirm(true); setSubmitError(""); }} className="brand-action rounded-lg px-4 py-2 font-bold disabled:opacity-40">Revisar y enviar</button>
              </AssessmentAction>
            </>}
          </>}
        </>}
      {confirm && form && <ConfirmationDialog title="Enviar autoevaluación asistida" description={`${form.person} · ${form.role}`}
        icon={<Send size={20}/>} confirmLabel="Enviar autoevaluación" busy={sending} error={submitError} onClose={() => setConfirm(false)} onConfirm={() => void send()}>
        <p className="text-sm text-slate-700">Se registrarán {answered} respuestas junto con los datos de la asistencia.</p>
      </ConfirmationDialog>}
    </div>
  </main>;
}
