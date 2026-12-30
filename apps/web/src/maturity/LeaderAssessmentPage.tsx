import { useEffect, useRef, useState } from "react";
import { ArrowLeft, CheckCircle2, ClipboardList, ListChecks, RefreshCw } from "lucide-react";
import { apiUrl, demoHeaders } from "../directory/DirectoryShell";
import { EmptyState, ErrorState, LoadingState } from "../components/AsyncState";
import { ConfirmationDialog } from "../components/ConfirmationDialog";
import { AssessmentAction, ResponseProgress } from "./MaturityWorkflow";
import { groupAssignedAssessments, type AssignedAssessment } from "./assignedAssessments";

const endpoint = `${apiUrl}/api/maturity/leader-assessments`;
type Answer = { behaviorId: string; score: number; comments?: string };
type Form = {
  person: string;
  role: string;
  period: string;
  canSubmit: boolean;
  submittedAt: string | null;
  score: string | number | null;
  answers: Answer[] | null;
  teams?: Array<{ teamId: string; team: string; role: string }>;
  dimensions: Array<{
    id: string;
    name: string;
    section: string;
    behaviors: Array<{ id: string; statement: string; helpText: string | null; options: Array<{ id: string; label: string; value: number }> }>;
  }>;
};

async function readResponse<T>(response: Response): Promise<T> {
  const body = await response.json().catch(() => null);
  if (!response.ok) throw new Error(typeof body?.message === "string" ? body.message : "No se pudo completar la operación.");
  return body as T;
}

const dateLabel = (value: string) => new Intl.DateTimeFormat("es-PE", { dateStyle: "medium" }).format(new Date(value));

export function useAssignedAssessments() {
  const [tasks, setTasks] = useState<AssignedAssessment[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [revision, setRevision] = useState(0);

  useEffect(() => {
    const controller = new AbortController();
    setLoading(true);
    setError("");
    fetch(endpoint, { headers: demoHeaders, signal: controller.signal })
      .then(readResponse<AssignedAssessment[]>)
      .then(rows => { if (!controller.signal.aborted) setTasks(rows); })
      .catch(cause => { if (!controller.signal.aborted) setError(cause.message); })
      .finally(() => { if (!controller.signal.aborted) setLoading(false); });
    return () => controller.abort();
  }, [revision]);

  return {
    tasks, loading, error,
    reload: () => setRevision(value => value + 1),
    markSent: (id: string, submittedAt: string) =>
      setTasks(current => current.map(item => item.assessmentId === id ? { ...item, canSubmit: false, submittedAt } : item)),
  };
}

function TaskGroup({ title, tasks, empty, mode, onOpen }: {
  title: string; tasks: AssignedAssessment[]; empty: string;
  mode: "pending" | "sent" | "closed"; onOpen: (id: string) => void;
}) {
  const Icon = mode === "sent" ? CheckCircle2 : ClipboardList;
  return <section id={`evaluations-${mode}`} className="min-w-0 scroll-mt-20 rounded-xl border bg-white shadow-sm" aria-labelledby={`evaluations-title-${mode}`}>
    <header className="flex items-center gap-2 border-b px-4 py-3 sm:px-5">
      <Icon size={19} className={mode === "sent" ? "shrink-0 text-emerald-700" : "shrink-0 text-slate-500"}/>
      <h3 id={`evaluations-title-${mode}`} className="min-w-0 flex-1">{title}</h3>
      <span className={`rounded-full px-2.5 py-1 text-xs font-bold tabular-nums ${mode === "pending" ? "bg-amber-100 text-amber-900" : mode === "sent" ? "bg-emerald-100 text-emerald-900" : "bg-slate-100 text-slate-700"}`}>{tasks.length}</span>
    </header>
    {!tasks.length ? <p className="p-4 text-sm text-slate-600 sm:p-5">{empty}</p> :
      <ul className="divide-y">
        {tasks.map(task => <li key={task.assessmentId} className="flex flex-wrap items-start justify-between gap-3 px-4 py-4 sm:px-5">
          <div className="min-w-0 flex-[1_1_12rem]">
            <p className="font-bold [overflow-wrap:anywhere]">{task.person}</p>
            <p className="mt-1 text-sm font-semibold text-slate-700 [overflow-wrap:anywhere]">{task.role} · {task.period}</p>
            <p className="mt-1 text-xs text-slate-600 [overflow-wrap:anywhere]">{task.team}</p>
            {task.submittedAt && <p className="mt-2 text-xs font-bold text-emerald-800">Enviada el {dateLabel(task.submittedAt)}</p>}
          </div>
          <button type="button" onClick={() => onOpen(task.assessmentId)} aria-label={`${mode === "pending" ? "Evaluar a" : "Ver evaluación de"} ${task.person}`}
            className={`rounded-xl px-3 py-2 text-sm font-bold ${mode === "pending" ? "brand-action" : "border border-slate-300 text-slate-800"}`}>
            {mode === "pending" ? "Evaluar" : "Ver evaluación"}
          </button>
        </li>)}
      </ul>}
  </section>;
}

export function LeaderAssessmentPage({ inbox }: { inbox: ReturnType<typeof useAssignedAssessments> }) {
  const [selected, setSelected] = useState("");
  const [form, setForm] = useState<Form | null>(null);
  const [answers, setAnswers] = useState<Record<string, Answer>>({});
  const [loadingForm, setLoadingForm] = useState(false);
  const [formRevision, setFormRevision] = useState(0);
  const [saving, setSaving] = useState(false);
  const [confirm, setConfirm] = useState(false);
  const [notice, setNotice] = useState("");
  const [formError, setFormError] = useState("");
  const listTitle = useRef<HTMLHeadingElement>(null);
  const detailTitle = useRef<HTMLHeadingElement>(null);
  const drafts = useRef<Record<string, Record<string, Answer>>>({});

  useEffect(() => {
    if (!selected) return;
    const controller = new AbortController();
    setLoadingForm(true);
    setForm(null);
    setFormError("");
    fetch(`${endpoint}/${selected}`, { headers: demoHeaders, signal: controller.signal })
      .then(readResponse<Form>).then(item => {
        if (controller.signal.aborted) return;
        setForm(item);
        const storedAnswers = Object.fromEntries((item.answers ?? []).map(answer => [answer.behaviorId, answer]));
        setAnswers(item.canSubmit ? drafts.current[selected] ?? storedAnswers : storedAnswers);
      })
      .catch(cause => { if (!controller.signal.aborted) setFormError(cause.message); })
      .finally(() => { if (!controller.signal.aborted) setLoadingForm(false); });
    return () => controller.abort();
  }, [selected, formRevision]);

  useEffect(() => {
    if (form) detailTitle.current?.focus();
  }, [form]);

  const groups = groupAssignedAssessments(inbox.tasks);
  const behaviors = form?.dimensions.flatMap(item => item.behaviors) ?? [];
  const answered = behaviors.filter(item => answers[item.id]).length;
  const complete = behaviors.length > 0 && answered === behaviors.length;

  function open(id: string) {
    setForm(null);
    setNotice("");
    setSelected(id);
  }

  function returnToInbox() {
    if (form?.canSubmit) drafts.current[selected] = answers;
    setSelected("");
    setForm(null);
    setFormError("");
    requestAnimationFrame(() => listTitle.current?.focus());
  }

  async function submit() {
    if (!form?.canSubmit || !complete || saving) return;
    setSaving(true);
    setFormError("");
    try {
      const result = await readResponse<{ submittedAt: string }>(await fetch(`${endpoint}/${selected}`, {
        method: "POST", headers: { ...demoHeaders, "Content-Type": "application/json" },
        body: JSON.stringify({ answers: behaviors.map(item => answers[item.id]) }),
      }));
      inbox.markSent(selected, result.submittedAt);
      setConfirm(false);
      setNotice(`Evaluación de ${form.person} enviada. Puedes consultarla en Evaluaciones enviadas.`);
      returnToInbox();
      delete drafts.current[selected];
    } catch (cause) {
      setFormError(cause instanceof Error ? cause.message : "No se pudo enviar la evaluación.");
    } finally {
      setSaving(false);
    }
  }

  if (!selected) return <section aria-labelledby="assigned-title" className="mx-auto max-w-6xl space-y-5 px-5 py-6 sm:py-8">
    <div className="flex flex-wrap items-start justify-between gap-3">
      <div className="min-w-0">
        <h2 id="assigned-title" tabIndex={-1} ref={listTitle}>Personas por evaluar</h2>
        <p className="mt-1 text-sm text-slate-600">Las evaluaciones asignadas por equipo están disponibles desde la apertura del período.</p>
      </div>
      <button type="button" onClick={inbox.reload} disabled={inbox.loading} className="inline-flex items-center gap-2 rounded-xl border bg-white px-3 py-2 text-sm font-bold disabled:opacity-50">
        <RefreshCw size={16}/>Actualizar
      </button>
    </div>
    {notice && <div className="rounded-xl border border-emerald-200 bg-emerald-50 p-4 text-emerald-950">
      <p role="status" className="font-semibold">{notice}</p>
      <a href="#evaluations-sent" className="mt-2 inline-block text-sm font-bold underline">Ir a Evaluaciones enviadas</a>
    </div>}
    {inbox.error ? <ErrorState message={inbox.error} onRetry={inbox.reload}/> : inbox.loading && !inbox.tasks.length
      ? <LoadingState label="Cargando tu bandeja…"/>
      : <>
        <nav aria-label="Secciones de la bandeja" className="flex flex-wrap gap-2 text-sm font-bold">
          <a href="#evaluations-pending" className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-amber-950">Pendientes ({groups.pending.length})</a>
          <a href="#evaluations-sent" className="rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2 text-emerald-950">Enviadas ({groups.sent.length})</a>
          {groups.closed.length > 0 && <a href="#evaluations-closed" className="rounded-lg border bg-white px-3 py-2">Cerradas ({groups.closed.length})</a>}
        </nav>
        <div className="grid min-w-0 items-start gap-4 xl:grid-cols-2">
          <TaskGroup title="Pendientes de evaluar" mode="pending" tasks={groups.pending} empty="No tienes evaluaciones pendientes en el período abierto." onOpen={open}/>
          <TaskGroup title="Evaluaciones enviadas" mode="sent" tasks={groups.sent} empty="Aquí aparecerán las evaluaciones que envíes." onOpen={open}/>
        </div>
        {groups.closed.length > 0 && <TaskGroup title="Cerradas sin envío" mode="closed" tasks={groups.closed} empty="" onOpen={open}/>}
      </>}
  </section>;

  return <section aria-label="Detalle de la evaluación" className="mx-auto max-w-5xl space-y-4 px-5 py-6 sm:py-8">
    <button type="button" onClick={returnToInbox} disabled={saving} className="inline-flex items-center gap-2 rounded-lg border bg-white px-3 py-2 text-sm font-bold text-slate-700">
      <ArrowLeft size={16}/>Volver a la bandeja
    </button>
    {loadingForm && <LoadingState label="Cargando los comportamientos…"/>}
    {!form && formError && <ErrorState message={formError} onRetry={() => setFormRevision(value => value + 1)}/>}
    {form && <>
      <section className="rounded-2xl border bg-white p-4 sm:p-5">
        <h2 tabIndex={-1} ref={detailTitle} className="[overflow-wrap:anywhere]">{form.canSubmit ? `Evaluar a ${form.person}` : form.person}</h2>
        <p className="mt-1 font-semibold text-slate-700 [overflow-wrap:anywhere]">{form.role} · {form.period}</p>
        {(form.teams ?? []).map(team => <p key={team.teamId + team.role} className="mt-1 text-sm text-slate-600 [overflow-wrap:anywhere]">Evalúas como {team.role} · {team.team}</p>)}
        {form.submittedAt && <p className="mt-3 rounded-lg bg-emerald-50 px-3 py-2 text-sm font-semibold text-emerald-800">
          Enviada el {dateLabel(form.submittedAt)}{form.score === null ? "" : ` · Puntaje enviado: ${Number(form.score).toFixed(2)}`}
        </p>}
        {!form.submittedAt && !form.canSubmit && <p className="mt-2 text-sm text-amber-800">El período cerró sin que se enviara esta evaluación.</p>}
        {form.canSubmit && <p className="mt-3 text-sm text-slate-600">Elige un puntaje por comportamiento. Puedes agregar un comentario para explicar lo que observaste.</p>}
        {form.canSubmit && behaviors.length > 0 && <div className="mt-4"><ResponseProgress answered={answered} total={behaviors.length}/></div>}
      </section>
      {!behaviors.length && <EmptyState title="Sin comportamientos" detail="El modelo de este rol no tiene comportamientos disponibles."/>}
      {form.dimensions.map(dimension => <section key={dimension.id} className="divide-y rounded-2xl border bg-white px-4 sm:px-5">
        <header className="py-3"><p className="text-xs font-semibold text-slate-600">{dimension.section}</p><h3>{dimension.name}</h3></header>
        {dimension.behaviors.map(item => <fieldset key={item.id} className="min-w-0 space-y-2 py-4" disabled={saving}>
          <legend className="sr-only">{item.statement}</legend>
          <p className="font-semibold">{item.statement}</p>
          {item.helpText && <p className="text-sm text-slate-600">{item.helpText}</p>}
          {form.canSubmit ? <>
            <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
              {item.options.map(option => <label key={option.id} className={`flex cursor-pointer items-start gap-2 rounded-lg border p-3 text-sm ${answers[item.id]?.score === option.value ? "border-emerald-600 bg-emerald-50" : "border-slate-200"}`}>
                <input type="radio" className="mt-1 shrink-0" name={item.id} checked={answers[item.id]?.score === option.value}
                  onChange={() => setAnswers(current => ({ ...current, [item.id]: { ...current[item.id], behaviorId: item.id, score: option.value } }))}/>
                <span>{option.label}</span>
              </label>)}
            </div>
            {answers[item.id] && <label className="block text-sm font-semibold">Comentario opcional
              <textarea className="control mt-1 w-full" rows={2} maxLength={2000} value={answers[item.id].comments ?? ""} onChange={event => {
                const comments = event.target.value;
                setAnswers(current => ({ ...current, [item.id]: { ...current[item.id], comments } }));
              }}/>
            </label>}
          </> : <>
            <p className="text-sm text-slate-700"><strong>Respuesta</strong> {item.options.find(option => option.value === answers[item.id]?.score)?.label ?? "Sin respuesta"}</p>
            {answers[item.id]?.comments && <p className="text-sm text-slate-600">{answers[item.id].comments}</p>}
          </>}
        </fieldset>)}
      </section>)}
      {form.canSubmit && behaviors.length > 0 && <AssessmentAction>
        <p className="text-sm text-slate-700">{complete ? "Tus respuestas están listas para enviar." : `Faltan ${behaviors.length - answered} respuestas para habilitar el envío.`}</p>
        <button type="button" className="brand-action rounded-xl px-4 py-2 font-bold disabled:opacity-40" disabled={!complete || saving}
          onClick={() => { setFormError(""); setConfirm(true); }}>Revisar y enviar</button>
      </AssessmentAction>}
    </>}
    {confirm && form && <ConfirmationDialog title="Enviar evaluación" icon={<ListChecks size={20}/>} description={`${form.person} · ${form.role} · ${form.period}`}
      confirmLabel="Enviar evaluación" busy={saving} error={formError} onClose={() => { if (!saving) { setConfirm(false); setFormError(""); } }} onConfirm={() => void submit()}>
      <p className="text-sm text-slate-600">Tus respuestas quedarán guardadas para la calibración y podrás consultarlas en Enviadas.</p>
    </ConfirmationDialog>}
  </section>;
}
