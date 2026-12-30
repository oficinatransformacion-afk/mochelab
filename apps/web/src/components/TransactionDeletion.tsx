import { useRef, useState } from "react";
import { useCapabilities } from "../access/CapabilitiesContext";
import { apiUrl, demoHeaders } from "../directory/DirectoryShell";

type Kind = "assignments" | "objectives" | "key-results" | "initiatives";
type Deleted = { id: string; at: string; details: { name: string; reason: string } };

async function request(path: string, method = "GET", reason?: string) {
  const response = await fetch(`${apiUrl}/api/transaction-deletions/${path}`, {
    method,
    headers: { ...demoHeaders, ...(reason ? { "Content-Type": "application/json" } : {}) },
    body: reason ? JSON.stringify({ reason }) : undefined,
  });
  const body = await response.json();
  if (!response.ok) throw new Error(typeof body.message === "string" ? body.message : "No se pudo completar la operación.");
  return body;
}

export function DeleteTransaction({ kind, id, name, refresh }: { kind: Kind; id: string; name: string; refresh?: () => Promise<void> }) {
  const { access } = useCapabilities();
  const dialog = useRef<HTMLDialogElement>(null);
  const [reason, setReason] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  if (access?.profile !== "SYSTEM" || !refresh) return null;

  async function remove() {
    if (!reason.trim() || busy) return;
    setBusy(true);
    setError("");
    try {
      await request(`${kind}/${id}`, "DELETE", reason.trim());
      dialog.current?.close();
      await refresh?.();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "No se pudo eliminar.");
    } finally {
      setBusy(false);
    }
  }

  return <>
    <button type="button" className="rounded-lg border border-red-200 px-3 py-2 text-sm font-bold text-red-700" onClick={() => { setReason(""); setError(""); dialog.current?.showModal(); }}>Eliminar</button>
    <dialog ref={dialog} aria-label="Eliminar transacción" className="m-auto w-[min(28rem,calc(100%-2rem))] rounded-2xl border bg-white p-6 backdrop:bg-slate-950/50" onCancel={event => { if (busy) event.preventDefault(); }}>
      <form onSubmit={event => { event.preventDefault(); void remove(); }}>
        <h2 className="text-xl font-bold">Eliminar transacción</h2>
        <p className="mt-2 break-words font-semibold">{name}</p>
        <p className="mt-2 text-sm text-slate-600">Podrás restaurar este registro desde la papelera del módulo.</p>
        <label className="mt-4 block text-sm font-bold">Motivo obligatorio
          <textarea required value={reason} maxLength={240} onChange={event => setReason(event.target.value)} className="control mt-1 w-full" rows={3}/>
        </label>
        {error && <p role="alert" className="mt-2 text-sm text-red-700">{error}</p>}
        <div className="mt-4 flex flex-wrap justify-end gap-2">
          <button type="button" disabled={busy} className="rounded-lg border px-3 py-2" onClick={() => dialog.current?.close()}>Cancelar</button>
          <button disabled={busy || !reason.trim()} className="rounded-lg bg-red-700 px-3 py-2 font-bold text-white disabled:opacity-50">{busy ? "Eliminando…" : "Confirmar eliminación"}</button>
        </div>
      </form>
    </dialog>
  </>;
}

export function TransactionTrash({ kinds, refresh }: { kinds: Kind[]; refresh: () => Promise<void> }) {
  const { access } = useCapabilities();
  const [open, setOpen] = useState(false);
  const [rows, setRows] = useState<Array<Deleted & { kind: Kind }>>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  if (access?.profile !== "SYSTEM") return null;

  async function load() {
    const groups = await Promise.all(kinds.map(async kind => {
      const records: Deleted[] = await request(kind);
      return records.map(record => ({ ...record, kind }));
    }));
    setRows(groups.flat().sort((a, b) => b.at.localeCompare(a.at)));
  }

  async function run(action: () => Promise<void>) {
    setBusy(true);
    setError("");
    try {
      await action();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "No se pudo actualizar la papelera.");
    } finally {
      setBusy(false);
    }
  }

  return <section className="my-3">
    <button type="button" aria-expanded={open} disabled={busy} className="rounded-lg border bg-white px-3 py-2 text-sm font-bold" onClick={() => { setOpen(!open); if (!open) void run(load); }}>Papelera</button>
    {open && <div className="mt-2 space-y-2 rounded-xl border bg-white p-4">
      {error && <p role="alert" className="text-red-700">{error}</p>}
      {busy && <p role="status">Actualizando papelera…</p>}
      {!rows.length && !busy && !error && <p>No hay transacciones eliminadas.</p>}
      {rows.map(row => <div key={`${row.kind}/${row.id}`} className="flex flex-wrap items-center justify-between gap-2 border-b pb-2">
        <div className="min-w-0 break-words"><p className="font-semibold">{row.details.name}</p><p className="text-sm text-slate-600">{row.details.reason} · {new Date(row.at).toLocaleString("es-PE")}</p></div>
        <button type="button" disabled={busy} className="rounded-lg border px-3 py-2 text-sm font-bold" onClick={() => void run(async () => { await request(`${row.kind}/${row.id}/restore`, "POST"); await load(); await refresh(); })}>Restaurar</button>
      </div>)}
    </div>}
  </section>;
}
