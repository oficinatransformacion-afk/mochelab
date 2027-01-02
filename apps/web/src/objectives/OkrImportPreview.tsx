import { useState } from "react";
import { apiUrl, demoHeaders } from "../directory/DirectoryShell";

type Preview = {
  year: number;
  review: string;
  issues: { row: number; message: string }[];
  actions: { row: number; action: string; label: string; changes: { field: string; before: string; after: string }[] }[];
  unchanged?: { row: number; label: string }[];
};
type Filters = { year: string; teamId: string; cycle: string; level: string; status: string; search: string };

export function OkrImportPreview({ filters, team, appliedFilters, onClose, onApplied }: {
  filters: Filters;
  team?: { sourceId: string; name: string };
  appliedFilters: string[];
  onClose: () => void;
  onApplied: () => Promise<void>;
}) {
  const [file, setFile] = useState<File>();
  const [result, setResult] = useState<Preview>();
  const [success, setSuccess] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const { year } = filters;
  const unchanged = result?.unchanged ?? [];
  const ready = /^\d{4}$/.test(year) && Number(year) >= 2000 && Number(year) <= 2100 && Boolean(team);
  const base = `${apiUrl}/api/annual-objectives/import`;

  async function run(kind: "template" | "preview" | "confirm") {
    setError("");
    setSuccess("");
    setBusy(true);
    try {
      let body: FormData | undefined;
      const query = new URLSearchParams(filters);
      if (kind !== "template") {
        if (!file) return;
        if (kind === "preview") setResult(undefined);
        if (kind === "confirm" && result) query.set("review", result.review);
        body = new FormData();
        body.append("file", file);
      }
      const response = await fetch(`${base}/${kind}?${query}`, { headers: demoHeaders, method: body ? "POST" : "GET", body });
      if (!response.ok) {
        const payload = await response.json().catch(() => ({}));
        if (response.status === 404) throw new Error("El servidor conectado todavía no tiene habilitada la importación de OKRs.");
        if (response.status === 401) throw new Error("Tu sesión venció. Vuelve a iniciar sesión.");
        if (response.status === 409) setResult(undefined);
        throw new Error(typeof payload.message === "string"
          ? payload.message
          : kind === "template" ? "No se pudo descargar la plantilla del año seleccionado." : "No se pudo revisar el archivo Excel.");
      }
      if (kind === "preview") setResult(await response.json() as Preview);
      else if (kind === "confirm") {
        const saved = await response.json() as { objectives: number; addedKrs: number; updatedKrs: number };
        setResult(undefined);
        setSuccess(`Carga guardada. ${saved.objectives} objetivos nuevos, ${saved.addedKrs} KR nuevos y ${saved.updatedKrs} KR actualizados.`);
        await onApplied();
      }
      else {
        const url = URL.createObjectURL(await response.blob());
        const link = document.createElement("a");
        link.href = url;
        link.download = `OKRs-${year}-${team?.sourceId.replace(/[^\w-]/g, "-")}.xlsx`;
        link.click();
        window.setTimeout(() => URL.revokeObjectURL(url), 1000);
      }
    } catch (error) {
      setError(error instanceof Error ? error.message : "No se pudo procesar el Excel.");
    } finally {
      setBusy(false);
    }
  }

  return <section aria-labelledby="okr-import-heading" className="mt-6 rounded-2xl border border-emerald-200 bg-white p-5 shadow-sm">
    <header className="flex flex-wrap items-start justify-between gap-3">
      <div>
        <h2 id="okr-import-heading" className="text-xl font-bold">Importar OKRs desde Excel</h2>
        <p className="mt-1 text-sm text-slate-600">La plantilla usa los filtros de arriba. Selecciona el objetivo y el KR en Excel. Completa las columnas «por cargar» que quieras cambiar y escribe las fechas en DD/MM/AAAA.</p>
      </div>
      <button type="button" onClick={onClose} disabled={busy} className="rounded-lg border px-3 py-2 font-semibold">Cerrar</button>
    </header>
    <p className="mt-4 text-sm font-semibold text-slate-700">
      {ready && team ? [`Plantilla ${year}`, team.name, ...appliedFilters].join(" · ") : "Elige un año válido y un equipo en los filtros."}
    </p>
    <div className="mt-5 flex flex-wrap items-end gap-4">
      <button type="button" disabled={!ready || busy} onClick={() => void run("template")} className="rounded-lg border px-4 py-2 font-semibold disabled:opacity-40">Descargar plantilla</button>
      <label className="w-full min-w-0 text-sm font-semibold sm:w-auto">Excel completado
        <input type="file" className="mt-2 block w-full max-w-[17rem] text-sm" accept=".xlsx" disabled={busy} onChange={event => {
          setFile(event.target.files?.[0]);
          setResult(undefined);
          setError("");
          setSuccess("");
        }}/>
      </label>
      <button type="button" disabled={!file || !ready || busy} onClick={() => void run("preview")} className="rounded-lg bg-emerald-700 px-4 py-2 font-semibold text-white disabled:opacity-40">Revisar Excel</button>
    </div>
    {busy && <p role="status" className="mt-4 text-sm">Procesando Excel…</p>}
    {error && <p role="alert" className="mt-4 rounded-lg bg-red-50 p-3 text-sm text-red-800">{error}</p>}
    {success && <p role="status" className="mt-4 rounded-lg bg-emerald-50 p-3 text-sm text-emerald-800">{success}</p>}
    {result && <div className="mt-6 space-y-4 border-t pt-4">
      <h3 className="text-lg font-bold">Vista previa · {result.year}</h3>
      <p role="status" className="text-sm">
        {result.actions.filter(row => row.action === "Crear objetivo").length} objetivos nuevos ·{" "}
        {result.actions.filter(row => row.action === "Crear KR").length} KR nuevos ·{" "}
        {result.actions.filter(row => row.action === "Actualizar KR").length} KR por actualizar ·{" "}
        {unchanged.length > 0 && <>{unchanged.length} sin cambios ·{" "}</>}
        {result.issues.length} observaciones
      </p>
      {result.issues.length > 0 && <ul className="space-y-2 rounded-xl bg-red-50 p-4 text-sm text-red-900">
        {result.issues.map((issue, i) => <li key={i}><strong>Fila {issue.row}.</strong> {issue.message}</li>)}
      </ul>}
      {!result.actions.length && !result.issues.length && <p className="text-sm text-slate-600">El archivo no contiene cambios.</p>}
      {result.actions.length > 0 && <div className="overflow-x-auto">
        <table className="w-full min-w-[520px] text-left text-sm">
          <thead className="bg-slate-50"><tr>{["Fila", "Acción", "Registro", "Cambios"].map(label => <th key={label} scope="col" className="whitespace-nowrap p-3">{label}</th>)}</tr></thead>
          <tbody>{result.actions.map(row => <tr key={row.row + row.action} className="border-t">
            <td className="p-3">{row.row}</td><td className="p-3 font-semibold">{row.action}</td><td className="p-3">{row.label}</td>
            <td className="p-3">{row.changes.map(change => <div key={change.field}>{change.field} · {change.before} → {change.after}</div>)}</td>
          </tr>)}</tbody>
        </table>
      </div>}
      {unchanged.length > 0 && <details className="rounded-xl bg-slate-50 p-3 text-sm text-slate-700">
        <summary className="cursor-pointer font-semibold">{unchanged.length === 1 ? "1 fila sin cambios" : `${unchanged.length} filas sin cambios`}</summary>
        <p className="mt-2">Los datos de estas filas coinciden con los registrados o las columnas por cargar están vacías.</p>
        <ul className="mt-2 space-y-1">
          {unchanged.map(row => <li key={row.row}><strong>Fila {row.row}.</strong> {row.label}</li>)}
        </ul>
      </details>}
      {result.actions.length > 0 && result.issues.length === 0 &&
        <button type="button" disabled={busy} onClick={() => void run("confirm")} className="rounded-lg bg-emerald-700 px-4 py-2 font-semibold text-white disabled:opacity-40">Confirmar carga</button>}
    </div>}
  </section>;
}
