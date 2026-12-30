import { DeleteTransaction, TransactionTrash } from "../components/TransactionDeletion";
import { useEffect, useMemo, useRef, useState } from "react";
import { downloadCsv } from "../utils/csv";
import { defaultRoleFilterIds } from "../utils/defaultRoleFilters";
import {
  apiUrl,
  demoHeaders,
  demoProfile,
  DirectoryShell,
} from "./DirectoryShell";
import { useModuleCapability } from "../access/useModuleCapability";
import { MultiSelect } from "../components/MultiSelect";
import { compareRoleThenPerson } from "../utils/ordering";
import { SearchableSelect } from "../components/SearchableSelect";
type Option = { id: string; label: string; code?: string };
type RoleOption = Option & { modelCount:number };
type Row = {
  id: string;
  person: { id: string; names: string; dni: string; company: { name: string } };
  role: { id: string; name: string; roleCourses:{courseId:string}[] };
  team: { id: string; sourceId: string; program: { name: string } };
  status: { id: string; name: string };
  onboardingStatus: { id: string; name: string };
  developmentPathMode: "STANDARD" | "EXEMPT";
  developmentExclusionReason: string | null;
  maturityModels: { assessmentModel: { id: string; name: string } }[];
  startDate: string | null;
  endDate: string | null;
  _count: { courses: number };
  courses:{courseId:string}[];
};
type Result = { id: string; ok: boolean; message: string };
type CreateError = {
  message: string;
  existingAssignmentId?: string;
  personName?: string;
  roleName?: string;
  teamName?: string;
};
type MaturityModel = {
  id: string;
  roleId: string;
  label: string;
  version: string | null;
  publishedAt: string | null;
};
type DevelopmentPathPreview = {
  totalCourses:number;
  existingCourses:number;
  missingCourses:number;
  reusedCourses:number;
  generatedCourses:number;
  courses:{id:string;name:string;module:string;alreadyAssigned:boolean;recognized:boolean;recognizedFromRole:string|null}[];
};
type Options = {
  people: Option[];
  roles: RoleOption[];
  teams: Option[];
  assignmentStatuses: Option[];
  onboardingStatuses: Option[];
  developmentExclusionReasons: Option[];
  maturityModels: MaturityModel[];
};
type AssignmentResponse = {
  items: Row[];
  total: number;
  page: number;
  pageSize: number;
  pages: number;
  summary: { active: number; onboardingPending: number; withoutStart: number };
};
const emptyOptions: Options = {
  people: [],
  roles: [],
  teams: [],
  assignmentStatuses: [],
  onboardingStatuses: [],
  developmentExclusionReasons: [],
  maturityModels: [],
};

export function AssignmentsPage() {
  const capability = useModuleCapability("ASIGNACIONES");
  const query = new URLSearchParams(location.search),
    split = (key: string) => query.get(key)?.split(",").filter(Boolean) ?? [];
  const roleDefaultsInitialized = useRef(query.has("roles"));
  const loadRequest = useRef(0);
  const [rows, setRows] = useState<Row[]>([]),
    [options, setOptions] = useState<Options>(emptyOptions),
    [selected, setSelected] = useState<string[]>([]),
    [failed, setFailed] = useState<Result[]>([]),
    [search, setSearch] = useState(query.get("q") ?? ""),
    [teamIds, setTeamIds] = useState<string[]>(split("teams")),
    [roleFilters, setRoleFilters] = useState<string[]>(split("roles")),
    [filterStatuses, setFilterStatuses] = useState<string[]>(split("statuses")),
    [onboardingFilters, setOnboardingFilters] = useState<string[]>(
      split("onboarding"),
    ),
    [filtersOpen, setFiltersOpen] = useState(
      Boolean(
        query.get("q") ||
          query.get("teams") ||
          query.get("roles") ||
          query.get("statuses") ||
          query.get("onboarding"),
      ),
    ),
    [statusId, setStatusId] = useState(""),
    [onboardingStatusId, setOnboardingStatusId] = useState(""),
    [message, setMessage] = useState(""),
    [page, setPage] = useState(1),
    [pages, setPages] = useState(1),
    [total, setTotal] = useState(0),
    [summary, setSummary] = useState({
      active: 0,
      onboardingPending: 0,
      withoutStart: 0,
    }),
    [showCreate, setShowCreate] = useState(false),
    [personId, setPersonId] = useState(""),
    [roleId, setRoleId] = useState(""),
    [newTeamId, setNewTeamId] = useState(""),
    [modelIds, setModelIds] = useState<string[]>([]),
    [withoutDevelopmentPath, setWithoutDevelopmentPath] = useState(false),
    [developmentReasonCode, setDevelopmentReasonCode] = useState(""),
    [developmentDetail, setDevelopmentDetail] = useState(""),
    [createError, setCreateError] = useState<CreateError | null>(null),
    [successToast, setSuccessToast] = useState(""),
    [successTitle, setSuccessTitle] = useState("Asignación creada correctamente"),
    [highlightedAssignmentId, setHighlightedAssignmentId] = useState(""),
    [activationAssignment, setActivationAssignment] = useState<Row | null>(null),
    [activationModelIds, setActivationModelIds] = useState<string[]>([]),
    [activationPreview, setActivationPreview] = useState<DevelopmentPathPreview | null>(null),
    [activationPreviewError, setActivationPreviewError] = useState(""),
    [activationPreviewLoading, setActivationPreviewLoading] = useState(false),
    [activationSaving, setActivationSaving] = useState(false),
    [saving, setSaving] = useState(false);
  const pageSize = 25,
    isAdmin = demoProfile === "ADMIN" || demoProfile === "SYSTEM";
  async function loadOptions() {
    const response = await fetch(`${apiUrl}/api/assignment-options`, {
      headers: demoHeaders,
    });
    if (!response.ok) {
      setMessage("No se pudieron cargar las opciones de asignación.");
      return;
    }
    const nextOptions = (await response.json()) as Options;
    setOptions(nextOptions);
    if (!roleDefaultsInitialized.current) {
      roleDefaultsInitialized.current = true;
      setRoleFilters(
        defaultRoleFilterIds(
          nextOptions.roles,
          (item) => item.id,
          (item) => item.label,
        ),
      );
    }
    setFilterStatuses((current) => {
      if (current.length) return current;
      const active = nextOptions.assignmentStatuses.find(
        (item) => item.code === "ACTIVO",
      );
      return active ? [active.id] : [];
    });
  }
  async function load() {
    const request = ++loadRequest.current,
      q = new URLSearchParams({
        page: String(page),
        pageSize: String(pageSize),
      });
    if (search) q.set("search", search);
    if (teamIds.length) q.set("teamIds", teamIds.join(","));
    if (roleFilters.length) q.set("roleIds", roleFilters.join(","));
    if (filterStatuses.length) q.set("statusIds", filterStatuses.join(","));
    if (onboardingFilters.length)
      q.set("onboardingStatusIds", onboardingFilters.join(","));
    const response = await fetch(`${apiUrl}/api/person-role-assignments?${q}`, {
      headers: demoHeaders,
    });
    if (request !== loadRequest.current) return;
    if (response.ok) {
      const data = (await response.json()) as AssignmentResponse;
      setRows(data.items);
      setTotal(data.total);
      setPages(data.pages);
      setSummary(data.summary);
      setMessage("");
    } else
      setMessage(
        "No se pudieron cargar las asignaciones. Intenta actualizar la página.",
      );
  }
  useEffect(() => {
    void loadOptions();
  }, []);
  useEffect(() => {
    const timer = setTimeout(() => void load(), 250);
    return () => clearTimeout(timer);
  }, [search, teamIds, roleFilters, filterStatuses, onboardingFilters, page]);
  useEffect(() => {
    const next = new URLSearchParams();
    if (search) next.set("q", search);
    if (teamIds.length) next.set("teams", teamIds.join(","));
    if (roleFilters.length) next.set("roles", roleFilters.join(","));
    if (filterStatuses.length) next.set("statuses", filterStatuses.join(","));
    if (onboardingFilters.length)
      next.set("onboarding", onboardingFilters.join(","));
    history.replaceState(
      null,
      "",
      `${location.pathname}${next.size ? `?${next}` : ""}`,
    );
  }, [search, teamIds, roleFilters, filterStatuses, onboardingFilters]);
  function toggle(id: string) {
    setSelected((value) =>
      value.includes(id) ? value.filter((item) => item !== id) : [...value, id],
    );
  }
  async function update(ids = selected) {
    if (!capability?.canEdit) {
      setMessage("Tu perfil no tiene permiso para modificar asignaciones.");
      return;
    }
    setMessage("");
    const response = await fetch(`${apiUrl}/api/person-role-assignments`, {
      method: "PATCH",
      headers: { ...demoHeaders, "Content-Type": "application/json" },
      body: JSON.stringify({
        ids,
        statusId: statusId || undefined,
        onboardingStatusId: onboardingStatusId || undefined,
      }),
    });
    const body = await response.json();
    if (!response.ok) {
      setMessage(body.message ?? "No se pudo realizar la actualización.");
      return;
    }
    setFailed(body.results.filter((item: Result) => !item.ok));
    setMessage(`${body.succeeded} actualizada(s); ${body.failed} con error.`);
    setSelected([]);
    await load();
  }
  async function createAssignment() {
    if (!capability?.canCreate) {
      setMessage("Tu perfil no tiene permiso para crear asignaciones.");
      return;
    }
    setSaving(true);
    setCreateError(null);
    const response = await fetch(`${apiUrl}/api/person-role-assignments`, {
      method: "POST",
      headers: { ...demoHeaders, "Content-Type": "application/json" },
      body: JSON.stringify({
        personId,
        roleId,
        teamId: newTeamId,
        modelIds,
        withoutDevelopmentPath,
        developmentExclusionReasonCode: withoutDevelopmentPath
          ? developmentReasonCode
          : undefined,
        developmentExclusionDetail: withoutDevelopmentPath
          ? developmentDetail
          : undefined,
      }),
    });
    const body = await response.json().catch(() => ({}));
    setSaving(false);
    if (!response.ok) {
      setCreateError({
        message: typeof body.message === "string" ? body.message : "No se pudo crear la asignación.",
        existingAssignmentId: typeof body.existingAssignmentId === "string" ? body.existingAssignmentId : undefined,
        personName: typeof body.personName === "string" ? body.personName : undefined,
        roleName: typeof body.roleName === "string" ? body.roleName : undefined,
        teamName: typeof body.teamName === "string" ? body.teamName : undefined,
      });
      return;
    }
    setSuccessToast(
      body.withoutDevelopmentPath
        ? "El rol fue asignado sin ruta de desarrollo; no generará cursos ni evaluaciones de madurez."
        : `${body.generatedCourses ?? 0} curso(s) pendiente(s) y ${body.reusedCourses ?? 0} curso(s) reconocido(s).`,
    );
    setSuccessTitle("Asignación creada correctamente");
    setShowCreate(false);
    setPersonId("");
    setRoleId("");
    setNewTeamId("");
    setModelIds([]);
    setWithoutDevelopmentPath(false);
    setDevelopmentReasonCode("");
    setDevelopmentDetail("");
    await load();
  }
  const applicableModels = options.maturityModels.filter(
    (item) => item.roleId === roleId,
  );
  const activationModels = options.maturityModels.filter(
    (item) => item.roleId === activationAssignment?.role.id,
  ).sort((a,b)=>String(b.publishedAt??"").localeCompare(String(a.publishedAt??""))||String(b.version??"").localeCompare(String(a.version??""),"es",{numeric:true}));
  const needsDevelopmentPathActivation=(assignment:Row)=>assignment.developmentPathMode==="EXEMPT"||assignment.role.roleCourses.some(required=>!assignment.courses.some(course=>course.courseId===required.courseId));
  function openDevelopmentPathActivation(assignment:Row){
    const candidates=options.maturityModels.filter(item=>item.roleId===assignment.role.id).sort((a,b)=>String(b.publishedAt??"").localeCompare(String(a.publishedAt??""))||String(b.version??"").localeCompare(String(a.version??""),"es",{numeric:true}));
    setActivationAssignment(assignment);
    setActivationModelIds(candidates[0]?[candidates[0].id]:[]);
    setActivationPreview(null);
    setActivationPreviewError("");
  }
  useEffect(()=>{
    if(!activationAssignment)return;
    const controller=new AbortController();
    setActivationPreviewLoading(true);
    fetch(`${apiUrl}/api/person-role-assignments/${activationAssignment.id}/development-path-preview`,{headers:demoHeaders,signal:controller.signal})
      .then(async response=>{const body=await response.json().catch(()=>({}));if(!response.ok)throw new Error(typeof body.message==="string"?body.message:"No se pudo calcular la convalidación.");return body as DevelopmentPathPreview})
      .then(body=>{setActivationPreview(body);setActivationPreviewError("")})
      .catch((reason:Error)=>{if(reason.name!=="AbortError")setActivationPreviewError(reason.message)})
      .finally(()=>setActivationPreviewLoading(false));
    return()=>controller.abort();
  },[activationAssignment]);
  async function activateDevelopmentPath() {
    if (!activationAssignment || !activationModelIds.length) return;
    setActivationSaving(true);
    setMessage("");
    const response = await fetch(`${apiUrl}/api/person-role-assignments/${activationAssignment.id}/activate-development-path`, {
      method: "POST",
      headers: { ...demoHeaders, "Content-Type": "application/json" },
      body: JSON.stringify({ modelIds: activationModelIds }),
    });
    const body = await response.json().catch(() => ({}));
    setActivationSaving(false);
    if (!response.ok) {
      setMessage(typeof body.message === "string" ? body.message : "No se pudo activar la ruta de desarrollo.");
      return;
    }
    setSuccessTitle("Ruta de desarrollo activada");
    setSuccessToast(`${body.reusedCourses ?? 0} curso(s) convalidado(s) y ${body.generatedCourses ?? 0} curso(s) pendiente(s). La madurez quedó habilitada con ${body.modelCount ?? 0} modelo(s).`);
    setActivationAssignment(null);
    setActivationModelIds([]);
    await load();
  }
  const visible = useMemo(
    () =>
      [...rows].sort(
        compareRoleThenPerson(
          (item) => item.role.name,
          (item) => item.person.names,
        ),
      ),
    [rows],
  );
  function exportRows() {
    downloadCsv(
      `asignaciones-pagina-${page}.csv`,
      [
        "Persona",
        "DNI",
        "Empresa",
        "Rol",
        "Equipo",
        "Programa",
        "Estado",
        "Onboarding",
        "Inicio",
        "Fin",
        "Cursos",
      ],
      visible.map((item) => [
        item.person.names,
        item.person.dni,
        item.person.company.name,
        item.role.name,
        item.team.sourceId,
        item.team.program.name,
        item.status.name,
        item.onboardingStatus.name,
        item.startDate,
        item.endDate,
        item._count.courses,
      ]),
    );
  }
  const activeCount = summary.active,
    pendingOnboarding = summary.onboardingPending,
    withoutStart = summary.withoutStart;
  useEffect(
    () => setPage(1),
    [search, teamIds, roleFilters, filterStatuses, onboardingFilters],
  );
  useEffect(() => {
    if (!successToast) return;
    const timer = window.setTimeout(() => setSuccessToast(""), 7000);
    return () => window.clearTimeout(timer);
  }, [successToast]);
  useEffect(() => {
    if (!highlightedAssignmentId || !rows.some((item) => item.id === highlightedAssignmentId)) return;
    document.querySelector(`[data-assignment-id="${highlightedAssignmentId}"]`)?.scrollIntoView({ behavior: "smooth", block: "center" });
    const timer = window.setTimeout(() => setHighlightedAssignmentId(""), 6000);
    return () => window.clearTimeout(timer);
  }, [highlightedAssignmentId, rows]);
  function viewExistingAssignment() {
    if (!createError?.existingAssignmentId) return;
    setHighlightedAssignmentId(createError.existingAssignmentId);
    setSearch(createError.personName ?? "");
    setTeamIds([]);
    setRoleFilters([]);
    setFilterStatuses([]);
    setOnboardingFilters([]);
    setPage(1);
    setFiltersOpen(false);
    setShowCreate(false);
    setCreateError(null);
  }
  return (
    <DirectoryShell
      title="Personas"
      description="Consulta colaboradores y gestiona sus roles, equipos y estado de incorporación."
      active="assignments"
    >
      <TransactionTrash kinds={["assignments"]} refresh={load}/>
      {successToast && (
        <div role="status" aria-live="polite" className="fixed right-5 top-5 z-[100] max-w-md rounded-2xl border border-emerald-200 bg-emerald-50 px-5 py-4 font-semibold text-emerald-900 shadow-xl">
          <strong className="block">{successTitle}</strong>
          <span className="mt-1 block text-sm font-normal">{successToast}</span>
        </div>
      )}
      <section className="mt-6 grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
        <AssignmentKpi
          label="Asignaciones activas"
          value={activeCount}
          tone="green"
        />
        <AssignmentKpi
          label="Onboarding pendiente"
          value={pendingOnboarding}
          tone="amber"
        />
        <AssignmentKpi
          label="Sin fecha de inicio"
          value={withoutStart}
          tone="blue"
        />
      </section>
      <section className="mt-6 rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
        <div className="flex flex-wrap items-center gap-3">
          <button
            type="button"
            onClick={() => setFiltersOpen(!filtersOpen)}
            className="rounded-xl border border-slate-300 bg-white px-4 py-2.5 text-sm font-bold"
          >
            Filtros
            {teamIds.length +
              roleFilters.length +
              filterStatuses.length +
              onboardingFilters.length +
              (search ? 1 : 0) >
              0 && (
              <span className="ml-2 rounded-full bg-red-50 px-2 py-0.5 text-xs text-red-700">
                {teamIds.length +
                  roleFilters.length +
                  filterStatuses.length +
                  onboardingFilters.length +
                  (search ? 1 : 0)}
              </span>
            )}
          </button>
          {teamIds.length +
            roleFilters.length +
            filterStatuses.length +
            onboardingFilters.length +
            (search ? 1 : 0) >
            0 && (
            <button
              type="button"
              onClick={() => {
                setSearch("");
                setTeamIds([]);
                setRoleFilters([]);
                setFilterStatuses([]);
                setOnboardingFilters([]);
              }}
              className="text-sm font-bold text-red-700"
            >
              Limpiar filtros
            </button>
          )}
        </div>
        {filtersOpen && (
          <div className="mt-4 grid gap-3 border-t pt-4 md:grid-cols-3">
            <MultiSelect
              label="Equipos"
              emptyLabel="Todos los equipos"
              value={teamIds}
              onChange={setTeamIds}
              options={options.teams}
            />
            <MultiSelect
              label="Roles"
              emptyLabel="Todos los roles"
              value={roleFilters}
              onChange={setRoleFilters}
              options={options.roles}
            />
            <MultiSelect
              label="Onboarding"
              emptyLabel="Todos los estados de onboarding"
              value={onboardingFilters}
              onChange={setOnboardingFilters}
              options={options.onboardingStatuses}
            />
          </div>
        )}
      </section>
      <div className="mt-6 flex flex-wrap justify-end gap-3">
        <button
          onClick={exportRows}
          className="rounded-xl border border-slate-300 bg-white px-4 py-2 font-bold"
        >
          Exportar
        </button>
        {capability?.canCreate && (
          <button
            onClick={() => { setCreateError(null); setShowCreate(true); }}
            className="brand-action rounded-xl px-5 py-2 font-bold"
          >
            Nueva asignación
          </button>
        )}
      </div>
      {activationAssignment && (
        <div className="fixed inset-0 z-[80] grid place-items-center bg-slate-950/55 p-4" role="dialog" aria-modal="true" aria-labelledby="activate-development-path-title">
          <section className="max-h-[92vh] w-full max-w-2xl overflow-y-auto rounded-2xl bg-white p-6 shadow-2xl">
            <div className="flex items-start justify-between gap-4">
              <div>
                <p className="text-sm font-bold uppercase tracking-wider text-red-700">Academia y madurez</p>
                <h2 id="activate-development-path-title" className="mt-1 text-2xl font-bold">Activar ruta de desarrollo</h2>
                <p className="mt-2 text-slate-600">{activationAssignment.person.names} · {activationAssignment.role.name} · {activationAssignment.team.program.name}</p>
              </div>
              <button onClick={()=>{setActivationAssignment(null);setActivationModelIds([]);setActivationPreview(null)}} className="rounded-lg px-3 py-2 text-xl text-slate-500" aria-label="Cerrar">×</button>
            </div>
            <div className="mt-6 rounded-xl border border-emerald-200 bg-emerald-50 p-4 text-sm text-emerald-950">
              Los cursos iguales que la persona ya haya terminado en otros roles se convalidarán automáticamente. Los demás se crearán como pendientes. La madurez inicia de forma independiente para este rol.
            </div>
            <section className="mt-5 rounded-xl border border-slate-200 bg-slate-50 p-4">
              <p className="font-bold">Modelos de madurez aplicables <span className="text-red-700">*</span></p>
              {activationModels.length ? <div className="mt-3 space-y-2">{activationModels.map((model,index)=><label key={model.id} className={`flex cursor-pointer items-center justify-between gap-3 rounded-lg border p-3 ${index===0?"border-emerald-300 bg-emerald-50":"bg-white"}`}><span><input type="checkbox" checked={activationModelIds.includes(model.id)} onChange={event=>setActivationModelIds(current=>event.target.checked?[...current,model.id]:current.filter(id=>id!==model.id))} className="mr-3 size-4"/><strong>{model.label}</strong>{index===0&&<span className="ml-2 rounded-full bg-emerald-100 px-2 py-1 text-xs font-bold text-emerald-800">Recomendado</span>}</span><span className="text-right"><small className="block text-slate-600">{model.version??"Sin versión"}</small><small className="text-slate-400">{model.publishedAt?new Date(model.publishedAt).toLocaleDateString("es-PE"):"Publicado"}</small></span></label>)}</div>:<p className="mt-2 font-semibold text-amber-800">Este rol no tiene un modelo de madurez publicado. Debe publicarse uno antes de activar la ruta.</p>}
            </section>
            <section className="mt-5 rounded-xl border border-slate-200 bg-white p-4">
              <p className="font-bold">Simulación de la ruta</p>
              {activationPreviewLoading&&<p className="mt-2 text-sm text-slate-500">Calculando cursos compartidos…</p>}
              {activationPreviewError&&<p className="mt-2 text-sm font-semibold text-red-700">{activationPreviewError}</p>}
              {activationPreview&&<><div className="mt-3 grid gap-3 sm:grid-cols-2 xl:grid-cols-4"><div className="rounded-lg bg-slate-100 p-3"><small className="text-slate-500">Cursos requeridos</small><strong className="mt-1 block text-xl">{activationPreview.totalCourses}</strong></div><div className="rounded-lg bg-blue-50 p-3"><small className="text-blue-700">Ya asignados</small><strong className="mt-1 block text-xl text-blue-800">{activationPreview.existingCourses}</strong></div><div className="rounded-lg bg-emerald-50 p-3"><small className="text-emerald-700">A convalidar</small><strong className="mt-1 block text-xl text-emerald-800">{activationPreview.reusedCourses}</strong></div><div className="rounded-lg bg-amber-50 p-3"><small className="text-amber-700">Nuevos pendientes</small><strong className="mt-1 block text-xl text-amber-800">{activationPreview.generatedCourses}</strong></div></div><p className="mt-3 text-sm text-slate-600">Se incorporarán {activationPreview.missingCourses} curso(s) faltante(s) de la malla vigente.</p>{activationPreview.courses.some(course=>course.recognized)&&<details className="mt-3 rounded-lg border p-3"><summary className="cursor-pointer font-semibold">Ver cursos a convalidar</summary><ul className="mt-2 space-y-1 text-sm text-slate-600">{activationPreview.courses.filter(course=>course.recognized).map(course=><li key={course.id}>• {course.name} <span className="text-slate-400">({course.recognizedFromRole})</span></li>)}</ul></details>}</>}
            </section>
            <div className="mt-6 flex justify-end gap-3 border-t pt-5">
              <button onClick={()=>{setActivationAssignment(null);setActivationModelIds([]);setActivationPreview(null)}} className="rounded-xl px-5 py-3 font-bold text-slate-600">Cancelar</button>
              <button disabled={!activationModelIds.length||activationSaving||activationPreviewLoading||!activationPreview} onClick={()=>void activateDevelopmentPath()} className="brand-action rounded-xl px-6 py-3 font-bold disabled:opacity-40">{activationSaving?"Procesando…":activationAssignment?.developmentPathMode==="EXEMPT"?"Activar y convalidar":"Completar y convalidar"}</button>
            </div>
          </section>
        </div>
      )}
      {showCreate && (
        <div
          className="fixed inset-0 z-[80] grid place-items-center bg-slate-950/55 p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="new-assignment-title"
        >
          <section className="max-h-[92vh] w-full max-w-2xl overflow-y-auto rounded-2xl bg-white p-6 shadow-2xl">
            <div className="flex items-start justify-between gap-4">
              <div>
                <p className="text-sm font-bold uppercase tracking-wider text-red-700">
                  Personas y equipos
                </p>
                <h2
                  id="new-assignment-title"
                  className="mt-1 text-2xl font-bold"
                >
                  Nueva asignación
                </h2>
                <p className="mt-2 text-slate-600">
                  Asigna un rol dentro de un equipo y define su ruta de
                  desarrollo.
                </p>
              </div>
              <button
                onClick={() => setShowCreate(false)}
                className="rounded-lg px-3 py-2 text-xl text-slate-500"
                aria-label="Cerrar"
              >
                ×
              </button>
            </div>
            <div className="mt-6 grid gap-4">
                <SearchableSelect
                  label="Persona"
                value={personId}
                onChange={setPersonId}
                options={options.people}
                  placeholder="Busca por nombre, DNI, correo o empresa"
                />
              {!isAdmin&&<p className="-mt-2 text-xs text-slate-500">Puedes seleccionar cualquier persona activa de la organización. La asignación solo podrá realizarse en uno de tus equipos.</p>}
              <div className="grid gap-4 md:grid-cols-2">
                <SearchableSelect
                  label="Rol"
                  value={roleId}
                  onChange={(value) => {
                    setRoleId(value);
                    setModelIds([]);
                  }}
                  options={options.roles.map(role=>({
                    ...role,
                    description:role.modelCount?`${role.modelCount} modelo(s) publicado(s)`:"Sin modelos publicados; disponible mediante Sin ruta de desarrollo",
                  }))}
                  placeholder="Selecciona un rol"
                />
                <SearchableSelect
                  label="Equipo"
                  value={newTeamId}
                  onChange={setNewTeamId}
                  options={options.teams}
                  placeholder="Selecciona un equipo"
                />
              </div>
              {roleId && !withoutDevelopmentPath && (
                <section className="rounded-xl border border-slate-200 bg-slate-50 p-4">
                  <p className="font-bold">
                    Modelos de madurez aplicables{" "}
                    <span className="text-red-700">*</span>
                  </p>
                  {applicableModels.length ? (
                    <div className="mt-3 space-y-2">
                      {applicableModels.map((model) => (
                        <label
                          key={model.id}
                          className="flex cursor-pointer items-center justify-between gap-3 rounded-lg border bg-white p-3"
                        >
                          <span>
                            <input
                              type="checkbox"
                              checked={modelIds.includes(model.id)}
                              onChange={(event) =>
                                {setModelIds((current) =>event.target.checked?[...current, model.id]:current.filter((id) => id !== model.id));if(event.target.checked){setWithoutDevelopmentPath(false);setDevelopmentReasonCode("");setDevelopmentDetail("")}}
                              }
                              className="mr-3 size-4"
                            />
                            <strong>{model.label}</strong>
                          </span>
                          <small className="text-slate-500">
                            {model.version}
                          </small>
                        </label>
                      ))}
                    </div>
                  ) : (
                    <p className="mt-2 text-sm font-semibold text-amber-800">
                      {isAdmin
                        ? "Este rol no tiene modelos publicados. Publica uno o usa Sin ruta de desarrollo indicando un motivo."
                        : "Este rol no tiene modelos publicados. Puedes usar Sin ruta de desarrollo indicando un motivo."}
                    </p>
                  )}
                  <p className="mt-3 text-sm text-slate-600">
                    Selecciona uno o varios modelos. Cada uno generará una
                    evaluación y calibración independiente.
                  </p>
                </section>
              )}
              {(isAdmin||demoProfile==="FACILITADOR") && (
                <div className="rounded-xl border border-slate-200 bg-slate-50 p-4">
                  <label className="flex cursor-pointer items-start gap-3">
                    <input
                      type="checkbox"
                      checked={withoutDevelopmentPath}
                      onChange={(event) => {
                        setWithoutDevelopmentPath(event.target.checked);
                        if (event.target.checked) setModelIds([]);
                        if (!event.target.checked) {setDevelopmentReasonCode("");setDevelopmentDetail("");}
                      }}
                      className="mt-1 size-5"
                    />
                    <span>
                      <strong>Sin ruta de desarrollo</strong>
                      <span className="mt-1 block text-sm font-normal text-slate-600">
                        No generará onboarding, malla curricular ni evaluaciones
                        de madurez.
                      </span>
                    </span>
                  </label>
                  {withoutDevelopmentPath && <div className="mt-4 grid gap-4">
                    <SearchableSelect label="Motivo" value={developmentReasonCode} onChange={(value)=>{setDevelopmentReasonCode(value);setDevelopmentDetail("")}} options={options.developmentExclusionReasons.map(reason=>({id:reason.code??reason.id,label:reason.label}))} placeholder="Selecciona un motivo"/>
                    {developmentReasonCode==="OTRO"&&<label className="block text-sm font-bold">Detalle <span className="text-red-700">*</span><textarea value={developmentDetail} onChange={event=>setDevelopmentDetail(event.target.value)} maxLength={400} rows={3} placeholder="Describe el motivo (mínimo 10 caracteres)" className="control mt-2 resize-y font-normal"/><span className="mt-1 block text-xs font-normal text-slate-500">Quedará registrado en la auditoría.</span></label>}
                  </div>}
                </div>
              )}
            </div>
            <div className="mt-6 flex flex-wrap justify-end gap-3 border-t pt-5">
              {createError && (
                <div role="alert" aria-live="assertive" className="mb-2 w-full rounded-xl border border-amber-300 bg-amber-50 p-4 text-amber-950">
                  <strong className="block">{createError.existingAssignmentId ? "Esta asignación ya existe" : "No se pudo crear la asignación"}</strong>
                  <p className="mt-1 text-sm">
                    {createError.existingAssignmentId
                      ? `La persona ya tiene el rol “${createError.roleName ?? "seleccionado"}” en el equipo “${createError.teamName ?? "seleccionado"}”. Puedes consultar la asignación existente para revisar su estado, modelos y ruta de desarrollo.`
                      : createError.message}
                  </p>
                  <div className="mt-3 flex flex-wrap justify-end gap-2">
                    <button type="button" onClick={() => setCreateError(null)} className="rounded-lg border border-amber-400 bg-white px-4 py-2 font-bold">Cerrar</button>
                    {createError.existingAssignmentId && <button type="button" onClick={viewExistingAssignment} className="brand-action rounded-lg px-4 py-2 font-bold">Ver asignación existente</button>}
                  </div>
                </div>
              )}
              {!createError?.existingAssignmentId && <>
                <button
                  onClick={() => setShowCreate(false)}
                  className="rounded-xl px-5 py-3 font-bold text-slate-600"
                >
                  Cancelar
                </button>
                <button
                  disabled={
                    !personId ||
                    !roleId ||
                    !newTeamId ||
                    saving ||
                    (!withoutDevelopmentPath && modelIds.length === 0) ||
                    (withoutDevelopmentPath && !developmentReasonCode) ||
                    (withoutDevelopmentPath && developmentReasonCode==="OTRO" && developmentDetail.trim().length < 10)
                  }
                  onClick={() => void createAssignment()}
                  className="brand-action rounded-xl px-6 py-3 font-bold disabled:opacity-40"
                >
                  {saving ? "Guardando…" : "Crear asignación"}
                </button>
              </>}
            </div>
          </section>
        </div>
      )}
      <section className="mt-4 rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
        {filtersOpen && (
          <div className="grid gap-3 md:grid-cols-2">
            <input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Persona, DNI, rol o equipo"
              className="control"
            />
            <MultiSelect
              label="Estados"
              emptyLabel="Todos los estados"
              value={filterStatuses}
              onChange={setFilterStatuses}
              options={options.assignmentStatuses}
            />
          </div>
        )}
        <div className="mt-4 grid gap-3 sm:flex sm:flex-wrap">
          <select
            value={statusId}
            onChange={(e) => setStatusId(e.target.value)}
            className="w-full rounded-xl border px-3 py-2 sm:w-auto"
          >
            <option value="">No cambiar asignación</option>
            {options.assignmentStatuses.map((x) => (
              <option key={x.id} value={x.id}>
                {x.label}
              </option>
            ))}
          </select>
          <select
            value={onboardingStatusId}
            onChange={(e) => setOnboardingStatusId(e.target.value)}
            className="w-full rounded-xl border px-3 py-2 sm:w-auto"
          >
            <option value="">No cambiar onboarding</option>
            {options.onboardingStatuses.map((x) => (
              <option key={x.id} value={x.id}>
                {x.label}
              </option>
            ))}
          </select>
          <button
            disabled={!selected.length || (!statusId && !onboardingStatusId)}
            onClick={() => void update()}
            className="brand-action w-full rounded-xl px-4 py-2 font-bold disabled:bg-slate-300 sm:w-auto"
          >
            Actualizar {selected.length} seleccionada(s)
          </button>
          {failed.length > 0 && (
            <button
              onClick={() => void update(failed.map((x) => x.id))}
              className="w-full rounded-xl bg-amber-600 px-4 py-2 font-bold text-white sm:w-auto"
            >
              Reintentar {failed.length} fallida(s)
            </button>
          )}
        </div>
        {message && (
          <p className="mt-3 font-semibold text-slate-700">{message}</p>
        )}
      </section>
      <section className="mt-6 overflow-hidden rounded-2xl border bg-white">
        <div className="divide-y md:hidden">
          {visible.map((x) => (
            <article key={x.id} data-assignment-id={x.id} className={`p-5 transition ${highlightedAssignmentId === x.id ? "bg-amber-50 ring-2 ring-inset ring-amber-400" : ""}`}>
              <div className="flex items-start gap-3">
                <input
                  className="mt-1 size-5 shrink-0"
                  aria-label={`Seleccionar ${x.person.names}`}
                  type="checkbox"
                  checked={selected.includes(x.id)}
                  onChange={() => toggle(x.id)}
                />
                <div className="min-w-0">
                  <a
                    className="brand-link font-bold"
                    href={`/personas/${x.person.id}`}
                  >
                    {x.person.names}
                  </a>
                  <p className="mt-1 text-sm text-slate-500">
                    DNI {x.person.dni}
                  </p>
                  <p className="text-sm text-slate-500">
                    {x.person.company.name}
                  </p>
                </div>
              </div>
              <dl className="mt-4 grid grid-cols-2 gap-3 text-sm">
                <div>
                  <dt className="text-xs font-bold uppercase text-slate-400">
                    Rol
                  </dt>
                  <dd className="mt-1 font-semibold">{x.role.name}</dd>
                </div>
                <div>
                  <dt className="text-xs font-bold uppercase text-slate-400">
                    Equipo
                  </dt>
                  <dd className="mt-1">{x.team.sourceId}</dd>
                  <small className="text-slate-500">
                    {x.team.program.name}
                  </small>
                </div>
                <div>
                  <dt className="text-xs font-bold uppercase text-slate-400">
                    Estado
                  </dt>
                  <dd className="mt-1">{x.status.name}</dd>
                </div>
                <div>
                  <dt className="text-xs font-bold uppercase text-slate-400">
                    Onboarding
                  </dt>
                  <dd className="mt-1">{x.onboardingStatus.name}</dd>
                </div>
                <div>
                  <dt className="text-xs font-bold uppercase text-slate-400">
                    Cursos
                  </dt>
                  <dd className="mt-1 font-semibold">{x._count.courses}</dd>
                </div>
                <div>
                  <dt className="text-xs font-bold uppercase text-slate-400">Ruta</dt>
                  <dd className="mt-1 font-semibold">{x.developmentPathMode === "EXEMPT" ? "Sin ruta" : needsDevelopmentPathActivation(x) ? "Ruta incompleta" : "Con ruta"}</dd>
                </div>
              </dl>
              {capability?.canEdit && needsDevelopmentPathActivation(x) && <button type="button" onClick={()=>openDevelopmentPathActivation(x)} className="mt-4 w-full rounded-xl border border-red-200 bg-red-50 px-4 py-2 font-bold text-red-700">{x.developmentPathMode === "EXEMPT" ? "Activar ruta" : "Completar ruta"}</button>}
              <DeleteTransaction kind="assignments" id={x.id} name={x.person.names + " · " + x.role.name} refresh={load}/>
            </article>
          ))}
        </div>
        <div className="hidden overflow-x-auto md:block">
          <table className="w-full min-w-[850px] text-left text-sm">
            <thead className="bg-slate-50">
              <tr>
                <th className="p-4">
                  <input
                    aria-label="Seleccionar página"
                    type="checkbox"
                    checked={
                      visible.length > 0 &&
                      visible.every((x) => selected.includes(x.id))
                    }
                    onChange={(e) =>
                      setSelected(
                        e.target.checked
                          ? [
                              ...new Set([
                                ...selected,
                                ...visible.map((x) => x.id),
                              ]),
                            ]
                          : selected.filter(
                              (id) => !visible.some((x) => x.id === id),
                            ),
                      )
                    }
                  />
                </th>
                <th>Persona</th>
                <th>Rol y equipo</th>
                <th>Estado</th>
                <th>Onboarding</th>
                <th>Cursos</th>
                <th>Ruta</th>
                <th>Acción</th>
              </tr>
            </thead>
            <tbody>
              {visible.map((x) => (
                <tr key={x.id} data-assignment-id={x.id} className={`border-t transition ${highlightedAssignmentId === x.id ? "bg-amber-50 ring-2 ring-inset ring-amber-400" : ""}`}>
                  <td className="p-4">
                    <input
                      aria-label={`Seleccionar ${x.person.names}`}
                      type="checkbox"
                      checked={selected.includes(x.id)}
                      onChange={() => toggle(x.id)}
                    />
                  </td>
                  <td>
                    <a
                      className="brand-link font-bold"
                      href={`/personas/${x.person.id}`}
                    >
                      {x.person.names}
                    </a>
                    <div className="text-slate-500">
                      {x.person.dni} · {x.person.company.name}
                    </div>
                  </td>
                  <td>
                    <strong>{x.role.name}</strong>
                    <div className="text-slate-500">
                      {x.team.sourceId} · {x.team.program.name}
                    </div>
                  </td>
                  <td>{x.status.name}</td>
                  <td>{x.onboardingStatus.name}</td>
                  <td>{x._count.courses}</td>
                  <td>{x.developmentPathMode === "EXEMPT" ? "Sin ruta" : needsDevelopmentPathActivation(x) ? "Ruta incompleta" : "Con ruta"}</td>
                  <td>{capability?.canEdit && needsDevelopmentPathActivation(x) ? <button type="button" onClick={()=>openDevelopmentPathActivation(x)} className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 font-bold text-red-700">{x.developmentPathMode === "EXEMPT" ? "Activar ruta" : "Completar ruta"}</button> : null} <DeleteTransaction kind="assignments" id={x.id} name={x.person.names + " · " + x.role.name} refresh={load}/></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        {!total && (
          <p className="p-8 text-center text-slate-500">
            No se encontraron asignaciones.
          </p>
        )}
      </section>
      <div className="mt-4 flex items-center justify-between gap-3 sm:justify-end">
        <span className="mr-auto text-sm text-slate-500">
          {total} asignación(es)
        </span>
        <button
          disabled={page === 1}
          onClick={() => setPage(page - 1)}
          className="rounded-lg border bg-white px-3 py-2 disabled:opacity-40"
        >
          Anterior
        </button>
        <span className="py-2 text-center text-sm font-bold">
          Página {page} de {pages}
        </span>
        <button
          disabled={page === pages}
          onClick={() => setPage(page + 1)}
          className="rounded-lg border bg-white px-3 py-2 disabled:opacity-40"
        >
          Siguiente
        </button>
      </div>
    </DirectoryShell>
  );
}
function AssignmentKpi({
  label,
  value,
  tone,
}: {
  label: string;
  value: number;
  tone: "green" | "amber" | "blue";
}) {
  const colors = {
    green: "border-emerald-200 bg-emerald-50 text-emerald-800",
    amber: "border-amber-200 bg-amber-50 text-amber-900",
    blue: "border-blue-200 bg-blue-50 text-blue-900",
  };
  return (
    <article className={`rounded-2xl border p-5 ${colors[tone]}`}>
      <p className="text-sm font-semibold">{label}</p>
      <strong className="mt-2 block text-3xl">{value}</strong>
      <span className="text-xs opacity-70">Según los filtros aplicados</span>
    </article>
  );
}
