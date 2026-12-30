import { useEffect, useState } from "react";
import { apiUrl, demoHeaders } from "../directory/DirectoryShell";

type PreviewCase = {
  personId: string;
  person: string;
  roleId: string;
  role: string;
  teams: Array<{ id: string; sourceId: string; name: string }>;
  reviewers: Array<{ reviewerId: string; reviewerName: string; teams: Array<{ teamId: string; team: string; role: string }> }>;
  issues: Array<{ team: string; reason: string }>;
};

export function TeamReviewerPreview({ periodId, periodStatus }: { periodId: string; periodStatus: string }) {
  const [open, setOpen] = useState(false);
  const [data, setData] = useState<{ frozen: boolean; cases: PreviewCase[] } | null>(null);
  const [error, setError] = useState("");
  const [pendingOnly, setPendingOnly] = useState(false);
  const [search, setSearch] = useState("");
  const [page, setPage] = useState(0);

  useEffect(() => {
    if (!open) return;
    const controller = new AbortController();
    setError("");
    setData(null);
    fetch(`${apiUrl}/api/maturity/admin/periods/${periodId}/team-review-preview`, { headers: demoHeaders, signal: controller.signal })
      .then(async response => {
        if (!response.ok) throw new Error("No se pudo consultar la lista de evaluadores.");
        return response.json();
      }).then(result => { if (!controller.signal.aborted) setData(result); })
      .catch(cause => { if (!controller.signal.aborted) setError(cause.message); });
    return () => controller.abort();
  }, [periodId, periodStatus, open]);

  const term = search.trim().toLocaleLowerCase("es");
  const cases = data?.cases ?? [];
  const pending = cases.filter(item => item.issues.length).length;
  const filtered = cases.filter(item => (!pendingOnly || item.issues.length) &&
    (!term || [item.person, item.role, ...item.teams.map(team => team.name)].some(value => value.toLocaleLowerCase("es").includes(term))));
  const pageSize = 15;
  const last = Math.max(0, Math.ceil(filtered.length / pageSize) - 1);
  const current = Math.min(page, last);

  return <details className="mt-4 rounded-xl border border-slate-200 p-4" onToggle={event => setOpen(event.currentTarget.open)}>
    <summary className="cursor-pointer font-bold">Evaluadores por equipo</summary>
    {open && !data && !error && <p role="status" className="mt-3 text-sm text-slate-600">Cargando asignaciones…</p>}
    {error && <p role="alert" className="mt-3 text-sm text-rose-800">{error}</p>}
    {data && <>
      <p className="mt-3 text-sm text-slate-600">{data.frozen
        ? "Lista registrada al abrir el período."
        : "Vista previa. La lista se guarda al abrir las evaluaciones."}</p>
      {!cases.length && <p className="mt-2 text-sm text-slate-600">Este período no tiene casos de los cinco roles con asignación automática.</p>}
      {cases.length > 0 && <>
        <div className="mt-3 flex flex-wrap items-center gap-3">
          <label className="text-sm font-semibold">Persona, rol o equipo <input type="search" className="control" value={search}
            onChange={event => { setSearch(event.target.value); setPage(0); }}/></label>
          {!data.frozen && <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={pendingOnly}
            onChange={event => { setPendingOnly(event.target.checked); setPage(0); }}/>Solo por resolver ({pending})</label>}
        </div>
        <p className="my-2 text-sm text-slate-600">{filtered.length} casos de persona y rol</p>
        <ul className="divide-y">
          {filtered.slice(current * pageSize, (current + 1) * pageSize).map(item => <li key={item.personId + item.roleId} className="py-3">
            <p className="font-bold">{item.person} · {item.role}</p>
            <p className="text-xs text-slate-600">{item.teams.map(team => team.sourceId + " · " + team.name).join(", ")}</p>
            {item.reviewers.map(reviewer => <p className="mt-1 text-sm" key={reviewer.reviewerId}><strong>{reviewer.reviewerName}</strong>
              {" · "}{reviewer.teams.map(team => team.role + " en " + team.team).join(" / ")}</p>)}
            {item.issues.map((issue,index) => <p key={index} className="mt-1 rounded-lg bg-amber-50 p-2 text-sm font-semibold text-amber-900">{issue.team} · {issue.reason}</p>)}
          </li>)}
        </ul>
        {last > 0 && <div className="mt-3 flex flex-wrap items-center gap-3 text-sm">
          <button type="button" className="rounded-lg border px-3 py-2 disabled:opacity-40" disabled={current === 0} onClick={() => setPage(current - 1)}>Anterior</button>
          <span>Página {current + 1} de {last + 1}</span>
          <button type="button" className="rounded-lg border px-3 py-2 disabled:opacity-40" disabled={current === last} onClick={() => setPage(current + 1)}>Siguiente</button>
        </div>}
      </>}
    </>}
  </details>;
}
