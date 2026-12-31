import { useEffect, useState } from "react";
import { apiUrl, demoHeaders } from "../directory/DirectoryShell";
import { ShieldMinus } from "lucide-react";
import { ConfirmationDialog } from "../components/ConfirmationDialog";

type Module = { moduleId:string; code:string; name:string; canView:boolean; canCreate:boolean; canEdit:boolean; canDelete:boolean; allowed: Record<typeof labels[number][0], boolean> };
type Profile = { id:string; code:string; name:string; modules:Module[] };
const labels = [["canView","Ver"],["canCreate","Crear"],["canEdit","Editar"],["canDelete","Eliminar"]] as const;
const menuOptions = [
  ["Principal","Inicio","INICIO"],["Principal","Personas","PERSONAS"],["Principal","Asignaciones","ASIGNACIONES"],["Principal","Equipos","EQUIPOS"],
  ["Academia","Rutas de aprendizaje","CURSOS"],
  ["Madurez","Períodos, formulario, evaluación asistida, calibración y resultados","MADUREZ"],
  ["Estrategia","Objetivos y KR","OBJETIVOS"],["Estrategia","Portafolio","PORTAFOLIO"],["Estrategia","Metas","METAS"],
  ["Administración","Maestros","CATALOGOS"],["Administración","Mallas por rol","CURSOS"],["Administración","Catálogos","CATALOGOS"],
  ["Administración","Permisos por perfil","USUARIOS"],["Administración","Cuentas y equipos","USUARIOS"],["Administración","Comunicaciones","USUARIOS"],
  ["Administración","Auditoría","AUDITORIA"],["Administración","Procesos y calidad de datos","PROCESOS"],["Administración","Procesos técnicos","MIGRACIONES"],
] as const;

function menuNames(code: string, profile: string) {
  if (profile === "COLABORADOR" && code === "PERSONAS") return ["Mi Perfil 360"];
  if (profile === "COLABORADOR" && code === "MADUREZ") return ["Mi autoevaluación", "Personas por evaluar"];
  if (profile !== "SYSTEM" && code === "MADUREZ") return ["Resultados de madurez"];
  if (profile !== "SYSTEM" && code === "CURSOS") return ["Rutas de aprendizaje y su avance"];
  return menuOptions.filter(([, , module]) => module === code).map(([, name]) => name);
}

export function PermissionsPage() {
  const [profiles,setProfiles]=useState<Profile[]>([]);
  const [selected,setSelected]=useState("COLABORADOR");
  const [message,setMessage]=useState("");
  const [busy,setBusy]=useState(false);
  const [pending,setPending]=useState<{module:Module;key:typeof labels[number][0]}|null>(null);
  const [confirmError,setConfirmError]=useState("");
  async function load(){
    const response=await fetch(apiUrl+"/api/access/admin/permissions",{headers:demoHeaders});
    if(!response.ok){setMessage(response.status===403?"El perfil no puede configurar permisos.":"No se pudo cargar la matriz.");return}
    const next=await response.json() as Profile[];
    setProfiles(next);
    if(!next.some(profile=>profile.code===selected)&&next[0])setSelected(next[0].code);
  }
  useEffect(()=>{void load()},[]);
  const profile=profiles.find(item=>item.code===selected);

  async function change(module:Module,key:typeof labels[number][0],checked:boolean){
    if(!profile)return;
    if(!checked){setConfirmError("");setPending({module,key});return}
    await persist(module,key,checked);
  }
  async function persist(module:Module,key:typeof labels[number][0],checked:boolean){
    if(!profile)return;
    setBusy(true);
    const updated={...module,[key]:checked};
    if(key==="canView"&&!checked){updated.canCreate=false;updated.canEdit=false;updated.canDelete=false}
    const response=await fetch(`${apiUrl}/api/access/admin/profiles/${profile.id}/modules/${module.moduleId}`,{method:"PATCH",headers:{...demoHeaders,"Content-Type":"application/json"},body:JSON.stringify({canView:updated.canView,canCreate:updated.canCreate,canEdit:updated.canEdit,canDelete:updated.canDelete})});
    if(!response.ok){const body=await response.json().catch(()=>({}));const text=body.message??"No se pudo guardar el permiso";setMessage(text);setConfirmError(text)}
    else{setMessage(`Permisos de ${profile.name} actualizados.`);setPending(null);await load()}
    setBusy(false);
  }

  return <main className="min-h-screen bg-slate-100 text-slate-950"><div className="mx-auto max-w-6xl px-5 py-8">
    <p className="text-sm font-semibold uppercase tracking-wider text-emerald-700">Seguridad</p>
    <h1 className="mt-2 text-3xl font-bold">Permisos por perfil</h1>
    <p className="mt-3 text-slate-600">Consulta y ajusta los permisos por módulo de los cuatro perfiles.</p>
    <label className="mt-6 block max-w-sm text-sm font-semibold">Perfil
      <select value={selected} onChange={event=>setSelected(event.target.value)} className="mt-2 w-full rounded-xl border bg-white px-4 py-3 text-base font-normal">
        {profiles.map(item=><option key={item.id} value={item.code}>{item.name}</option>)}
      </select>
    </label>
    {message&&<p role="status" className="mt-5 rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm font-semibold">{message}</p>}
    <div className="mt-6 overflow-x-auto rounded-2xl border bg-white">
      <table className="w-full text-left"><thead className="bg-slate-50"><tr><th className="px-5 py-4">Sección y opciones del menú</th>{labels.map(([,name])=><th key={name} className="px-5 py-4 text-center">{name}</th>)}</tr></thead>
      <tbody>{profile?.modules.map(module=>{const options=menuOptions.filter(([, , code])=>code===module.code);const section=[...new Set(options.map(([group])=>group))].join(" / ");const names=menuNames(module.code,profile.code);return <tr key={module.moduleId} className="border-t align-top"><td className="px-5 py-4"><span className="text-xs font-bold uppercase tracking-wider text-slate-400">{section||"Sistema"}</span><strong className="mt-1 block">{names.join(" · ")||module.name}</strong><span className="mt-1 block text-xs text-slate-400">{module.code}</span></td>{labels.map(([key])=><td key={key} className="px-5 py-4 text-center"><input aria-label={labels.find(([action])=>action===key)?.[1]+" "+names.join(", ")} type="checkbox" checked={module[key]} disabled={busy||!module.allowed[key]||(key!=="canView"&&!module.canView)} onChange={event=>void change(module,key,event.target.checked)} className="h-5 w-5 accent-emerald-600"/></td>)}</tr>})}</tbody></table>
    </div>
    <p className="mt-4 text-sm text-slate-500">Las casillas bloqueadas indican acciones fuera del alcance del perfil. Quitar “Ver” desactiva también Crear, Editar y Eliminar.</p>
  </div>{pending&&profile&&<ConfirmationDialog title="Retirar permiso" description="Revisa el alcance antes de modificar el perfil." icon={<ShieldMinus size={20}/>} confirmLabel="Retirar permiso" danger busy={busy} error={confirmError} onClose={()=>setPending(null)} onConfirm={()=>void persist(pending.module,pending.key,false)}><div className="rounded-xl bg-slate-50 p-4"><strong>{menuNames(pending.module.code,profile.code).join(" · ")||pending.module.name}</strong><span className="mt-1 block text-sm text-slate-500">Perfil {profile.name} · Permiso: {labels.find(([key])=>key===pending.key)?.[1]}</span></div>{pending.key==="canView"&&<p className="mt-4 text-sm text-rose-800">Al retirar “Ver” también se desactivarán Crear, Editar y Eliminar para este módulo.</p>}</ConfirmationDialog>}</main>;
}
