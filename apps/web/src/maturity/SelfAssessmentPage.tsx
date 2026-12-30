import { useEffect, useRef, useState } from "react";
import { ArrowLeft, CheckCircle2, ChevronRight, Save, Send } from "lucide-react";
import { EmptyState, ErrorState, LoadingState } from "../components/AsyncState";
import { ConfirmationDialog } from "../components/ConfirmationDialog";
import { apiUrl, demoHeaders } from "../directory/DirectoryShell";
import { LeaderAssessmentPage, useAssignedAssessments } from "./LeaderAssessmentPage";
import { AssessmentAction, MaturitySteps, ResponseProgress } from "./MaturityWorkflow";
import { groupAssignedAssessments } from "./assignedAssessments";

type Behavior = {
  id: string; statement: string; helpText: string | null; maturityLevel?: { name: string } | null;
  options: { code: string; label: string; value: number }[];
};
type Dimension = { id: string; name: string; description: string | null; section?: { name: string }; behaviors: Behavior[] };
type AvailableRole = { personRoleId: string; role: string; team: string; status: string; submitted: boolean };
type Form = {
  personRoleId: string; person: string; role: string; team: string;
  period: { id: string; name: string; active: boolean; status: string; configurationVersion: string | null };
  canSubmit: boolean; dimensions: Dimension[]; availableRoles: AvailableRole[]; progress: { completed: number; total: number };
};
type Draft = { answers: Record<string, number>; savedAt: string };

const steps = ["Autoevaluación y evaluaciones asignadas", "Calibración"];

function draftKey(roleId: string, periodId: string, version: string | null) {
  return `mochelab:self-assessment:${roleId}:${periodId}:${version ?? "unversioned"}`;
}

function readDraft(form: Form, roleId = form.personRoleId): Draft | null {
  try {
    const currentKey = draftKey(roleId, form.period.id, form.period.configurationVersion);
    const prefix = `mochelab:self-assessment:${roleId}:${form.period.id}:`;
    const key = roleId === form.personRoleId ? currentKey : Object.keys(localStorage).find(item => item.startsWith(prefix));
    const raw = key ? localStorage.getItem(key) : null;
    return raw ? JSON.parse(raw) as Draft : null;
  } catch {
    return null;
  }
}

export function SelfAssessmentPage() {
  const [inboxOpen, setInboxOpen] = useState(() => new URLSearchParams(window.location.search).get("vista") === "por-evaluar");
  const inbox = useAssignedAssessments();
  const pending = groupAssignedAssessments(inbox.tasks).pending.length;

  function showInbox(show: boolean) {
    if (inboxOpen === show) return;
    setInboxOpen(show);
    const url = new URL(window.location.href);
    if (show) {
      url.searchParams.set("vista", "por-evaluar");
      inbox.reload();
    } else url.searchParams.delete("vista");
    window.history.replaceState(null, "", url);
  }

  return <main className="min-h-screen bg-slate-100 text-slate-950">
    <div className="border-b bg-white">
      <div className="mx-auto max-w-6xl space-y-4 px-4 py-6 sm:px-6">
        <h1 className="text-2xl font-bold sm:text-3xl">Evaluaciones de madurez</h1>
        <nav aria-label="Vistas de evaluaciones" className="flex flex-wrap gap-2">
          <button type="button" onClick={() => showInbox(false)} aria-pressed={!inboxOpen} className={`rounded-lg px-3 py-2 font-bold ${inboxOpen ? "bg-slate-100 text-slate-800" : "bg-slate-950 text-white"}`}>Mi autoevaluación</button>
          <button type="button" onClick={() => showInbox(true)} aria-pressed={inboxOpen} className={`flex items-center gap-2 rounded-lg px-3 py-2 font-bold ${inboxOpen ? "bg-slate-950 text-white" : "bg-slate-100 text-slate-800"}`}>
            Personas por evaluar{pending > 0 && <span className="rounded-full bg-amber-100 px-2 py-0.5 text-xs text-amber-900" aria-label={`${pending} pendientes`}>{pending}</span>}
          </button>
        </nav>
      </div>
    </div>
    <div hidden={inboxOpen}><PersonalAssessment openInbox={() => showInbox(true)}/></div>
    <div hidden={!inboxOpen}><LeaderAssessmentPage inbox={inbox}/></div>
  </main>;
}

function PersonalAssessment({ openInbox }: { openInbox: () => void }) {
  const [form, setForm] = useState<Form | null>(null);
  const [answers, setAnswers] = useState<Record<string, number>>({});
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [empty, setEmpty] = useState("");
  const [dimensionIndex, setDimensionIndex] = useState(0);
  const [editing, setEditing] = useState(false);
  const [savedAt, setSavedAt] = useState("");
  const [confirming, setConfirming] = useState(false);
  const [sending, setSending] = useState(false);
  const [submitError, setSubmitError] = useState("");
  const [result, setResult] = useState<{ score: number; level: string } | null>(null);
  const formHeading = useRef<HTMLHeadingElement>(null);
  const currentRequest = useRef<AbortController | null>(null);

  async function load(roleId?: string, start = false) {
    currentRequest.current?.abort();
    const controller = new AbortController();
    currentRequest.current = controller;
    setLoading(true);
    setError("");
    setEmpty("");
    try {
      const query = roleId ? `?personRoleId=${encodeURIComponent(roleId)}` : "";
      const response = await fetch(`${apiUrl}/api/maturity/self-assessment-form${query}`, { headers: demoHeaders, signal: controller.signal });
      const data = await response.json();
      if (response.status === 404 && !roleId) {
        setForm(null);
        setEmpty(typeof data.message === "string" ? data.message : "Aquí aparecerán tus roles cuando haya un período abierto para evaluarlos.");
        return;
      }
      if (!response.ok) throw new Error(data.message ?? "No se pudo cargar la autoevaluación.");
      if (controller.signal.aborted) return;
      const next = data as Form;
      const draft = next.canSubmit ? readDraft(next) : null;
      const values = draft?.answers ?? {};
      const firstIncomplete = next.dimensions.findIndex(dimension => dimension.behaviors.some(item => values[item.id] === undefined));
      setForm(next);
      setAnswers(values);
      setSavedAt(draft?.savedAt ?? "");
      setResult(null);
      setDimensionIndex(firstIncomplete >= 0 ? firstIncomplete : Math.max(0, next.dimensions.length - 1));
      setEditing(start && next.canSubmit);
    } catch (cause) {
      if (!controller.signal.aborted) setError(cause instanceof Error ? cause.message : "No se pudo cargar la autoevaluación.");
    } finally {
      if (!controller.signal.aborted) setLoading(false);
    }
  }

  useEffect(() => {
    void load();
    return () => currentRequest.current?.abort();
  }, []);

  useEffect(() => {
    if (editing && !loading) formHeading.current?.focus();
  }, [editing, dimensionIndex, loading]);

  if (loading) return <div className="mx-auto max-w-6xl px-4 py-6 sm:px-6"><LoadingState label="Cargando tu autoevaluación…"/></div>;
  if (error) return <div className="mx-auto max-w-6xl px-4 py-6 sm:px-6"><ErrorState message={error} onRetry={() => void load(form?.personRoleId)}/></div>;
  if (!form) return <div className="mx-auto max-w-6xl px-4 py-6 sm:px-6"><EmptyState title="Sin autoevaluaciones disponibles" detail={empty || "Aquí aparecerán tus roles cuando haya un período abierto para evaluarlos."}/></div>;

  const assessment = form;
  const behaviors = assessment.dimensions.flatMap(dimension => dimension.behaviors);
  const answered = behaviors.filter(item => answers[item.id] !== undefined).length;
  const complete = behaviors.length > 0 && answered === behaviors.length;
  const dimension = assessment.dimensions[dimensionIndex];
  const dimensionAnswered = dimension?.behaviors.filter(item => answers[item.id] !== undefined).length ?? 0;
  const dimensionComplete = dimensionAnswered === dimension?.behaviors.length;
  const sent = assessment.availableRoles.some(item => item.personRoleId === assessment.personRoleId && item.submitted);
  const last = dimensionIndex === assessment.dimensions.length - 1;
  const pendingRole = assessment.availableRoles.find(item => !item.submitted);
  const periodOpen = assessment.period.active && assessment.period.status === "AUTOEVALUACION";

  function chooseAnswer(id: string, value: number) {
    const next = { ...answers, [id]: value };
    setAnswers(next);
    const stamp = new Date().toISOString();
    try {
      localStorage.setItem(draftKey(assessment.personRoleId, assessment.period.id, assessment.period.configurationVersion), JSON.stringify({ answers: next, savedAt: stamp }));
      setSavedAt(stamp);
    } catch {
      setSavedAt("");
    }
  }

  async function submit() {
    if (!complete || !assessment.canSubmit || !assessment.period.configurationVersion || sending) return;
    setSending(true);
    setSubmitError("");
    try {
      const response = await fetch(`${apiUrl}/api/maturity/self-assessments`, {
        method: "POST", headers: { ...demoHeaders, "Content-Type": "application/json", "x-mochelab-demo-person-role-id": assessment.personRoleId },
        body: JSON.stringify({
          personRoleId: assessment.personRoleId, periodId: assessment.period.id, configurationVersion: assessment.period.configurationVersion,
          answers: behaviors.map(item => ({ behaviorId: item.id, score: answers[item.id] })),
        }),
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data.message ?? "No se pudo enviar la autoevaluación.");
      try { localStorage.removeItem(draftKey(assessment.personRoleId, assessment.period.id, assessment.period.configurationVersion)); } catch { /* The submission is already saved. */ }
      setSavedAt("");
      setResult({ score: data.score, level: data.level });
      setEditing(false);
      setConfirming(false);
      setForm({
        ...assessment, canSubmit: false, progress: { ...assessment.progress, completed: assessment.progress.completed + 1 },
        availableRoles: assessment.availableRoles.map(item => item.personRoleId === assessment.personRoleId ? { ...item, submitted: true, status: "Enviada" } : item),
      });
    } catch (cause) {
      setSubmitError(cause instanceof Error ? cause.message : "No se pudo enviar la autoevaluación.");
    } finally {
      setSending(false);
    }
  }

  return <section className="mx-auto max-w-6xl space-y-5 px-4 py-6 sm:px-6" aria-labelledby="personal-title">
    <div className="min-w-0">
      <h2 id="personal-title" className="text-xl font-bold [overflow-wrap:anywhere]">{assessment.period.name}</h2>
      <p className="mt-1 text-sm text-slate-600">{assessment.person} · {assessment.progress.completed} de {assessment.progress.total} roles enviados</p>
      {periodOpen && !sent && <p className="mt-1 text-sm text-slate-600">Puedes enviar tu autoevaluación antes o después de que te evalúen.</p>}
    </div>
    <MaturitySteps steps={steps} active={0}/>
    {sent && <section role="status" className="rounded-xl border border-emerald-200 bg-emerald-50 p-4 text-emerald-950">
      <h3 className="flex items-center gap-2 font-bold"><CheckCircle2 size={19}/>Autoevaluación enviada · {assessment.role}</h3>
      <p className="mt-2 text-sm">La calibración podrá comenzar cuando estén completas todas las evaluaciones requeridas.</p>
      {result && <p className="mt-2 text-sm font-semibold">Puntaje preliminar {result.score.toFixed(2)} · {result.level}</p>}
      {!pendingRole && <button type="button" onClick={openInbox} className="mt-3 text-sm font-bold underline">Ir a Personas por evaluar</button>}
    </section>}

    {!editing ? <>
      <h3 className="text-base font-bold">Tus roles</h3>
      <ul className="grid gap-3 md:grid-cols-2">
        {assessment.availableRoles.map(item => {
          const draft = periodOpen && !item.submitted ? readDraft(assessment, item.personRoleId) : null;
          const hasDraft = Boolean(draft && Object.keys(draft.answers).length);
          const label = item.submitted ? "Enviada" : hasDraft ? "Borrador" : item.status;
          const mayOpen = !item.submitted && periodOpen;
          return <li key={item.personRoleId} className="min-w-0 rounded-xl border bg-white p-4">
            <span className={`inline-block rounded-full px-2.5 py-1 text-xs font-bold ${item.submitted ? "bg-emerald-100 text-emerald-900" : "bg-slate-100 text-slate-700"}`}>{label}</span>
            <p className="mt-2 font-bold [overflow-wrap:anywhere]">{item.role}</p>
            <p className="mt-1 text-sm text-slate-600 [overflow-wrap:anywhere]">{item.team}</p>
            {mayOpen && <button type="button" onClick={() => void load(item.personRoleId, true)} className="brand-action mt-4 w-full rounded-lg px-3 py-2 text-sm font-bold sm:w-auto">
              {hasDraft ? "Continuar borrador" : "Comenzar autoevaluación"}
            </button>}
          </li>;
        })}
      </ul>
      {!periodOpen && !sent && <p className="rounded-lg border bg-white p-4 text-sm text-slate-700">El período no está abierto para nuevas respuestas.</p>}
    </> : dimension ? <>
      <button type="button" onClick={() => setEditing(false)} className="inline-flex items-center gap-2 text-sm font-bold text-slate-700"><ArrowLeft size={17}/>Volver a mis roles</button>
      <div className="grid min-w-0 gap-4 xl:grid-cols-[minmax(0,1fr)_17rem] xl:items-start">
        <div className="min-w-0 space-y-4">
          <section className="rounded-xl border bg-white p-4 sm:p-5">
            <h3 className="text-lg font-bold">{assessment.role}</h3>
            <p className="mt-1 break-words text-sm text-slate-600">{assessment.team}</p>
            <p className="mt-4 text-sm font-semibold text-emerald-800">Dimensión {dimensionIndex + 1} de {assessment.dimensions.length}</p>
            <h4 ref={formHeading} tabIndex={-1} className="text-lg font-bold">{dimension.name}</h4>
            {dimension.description && <p className="mt-1 text-sm text-slate-600">{dimension.description}</p>}
          </section>
          <div className="space-y-3">
            {dimension.behaviors.map((item, index) => <fieldset key={item.id} className="min-w-0 rounded-xl border bg-white p-4 sm:p-5" disabled={sending}>
              <legend className="sr-only">{item.statement}</legend>
              <p className="font-bold [overflow-wrap:anywhere]">{index + 1}. {item.statement}</p>
              {item.helpText && <p className="mt-1 text-sm text-slate-600">{item.helpText}</p>}
              {item.maturityLevel && <p className="mt-1 text-xs font-semibold text-slate-600">Nivel {item.maturityLevel.name}</p>}
              <div className="mt-3 grid gap-2 sm:grid-cols-2">
                {item.options.map(option => <label key={option.code} className={`flex min-w-0 cursor-pointer items-start gap-2 rounded-lg border px-3 py-2.5 text-sm ${answers[item.id] === option.value ? "border-emerald-600 bg-emerald-50" : "border-slate-200"}`}>
                  <input type="radio" name={item.id} className="mt-1 shrink-0" checked={answers[item.id] === option.value} onChange={() => chooseAnswer(item.id, option.value)}/>
                  <span className="min-w-0 [overflow-wrap:anywhere]">{option.label}</span>
                </label>)}
              </div>
            </fieldset>)}
          </div>
        </div>
        <aside className="rounded-xl border bg-white p-4 xl:sticky xl:top-5">
          <ResponseProgress answered={answered} total={behaviors.length}/>
          <p className="mt-3 flex items-start gap-2 text-sm text-slate-600"><Save size={16} className="mt-0.5 shrink-0"/>
            {savedAt ? `Borrador guardado en este navegador a las ${new Date(savedAt).toLocaleTimeString("es-PE", { hour: "2-digit", minute: "2-digit" })}.` : "Tus respuestas se guardan como borrador en este navegador."}
          </p>
        </aside>
      </div>
      <AssessmentAction>
        <div>
          {dimensionIndex > 0 && <button type="button" onClick={() => setDimensionIndex(index => index - 1)} className="mb-1 text-sm font-bold underline">Dimensión anterior</button>}
          <p className="text-sm text-slate-700">{dimensionComplete ? last ? "Revisa tus respuestas antes de enviar." : "Dimensión completa. Ya puedes continuar." : `Faltan ${dimension.behaviors.length - dimensionAnswered} respuestas en esta dimensión.`}</p>
        </div>
        {last ? <button type="button" disabled={!complete} onClick={() => { setSubmitError(""); setConfirming(true); }} className="brand-action rounded-lg px-4 py-2 font-bold disabled:opacity-40">Revisar y enviar</button>
          : <button type="button" disabled={!dimensionComplete} onClick={() => setDimensionIndex(index => index + 1)} className="brand-action inline-flex items-center justify-center gap-2 rounded-lg px-4 py-2 font-bold disabled:opacity-40">Siguiente dimensión<ChevronRight size={17}/></button>}
      </AssessmentAction>
    </> : <EmptyState title="Sin comportamientos" detail="El formulario de este rol aún no tiene comportamientos disponibles."/>}

    {confirming && <ConfirmationDialog title="Enviar autoevaluación" description={`${assessment.role} · ${assessment.period.name}`} icon={<Send size={20}/>}
      confirmLabel="Enviar autoevaluación" busy={sending} error={submitError} onClose={() => setConfirming(false)} onConfirm={() => void submit()}>
      <p className="text-sm text-slate-700">Se guardarán tus {answered} respuestas para la calibración.</p>
    </ConfirmationDialog>}
  </section>;
}
