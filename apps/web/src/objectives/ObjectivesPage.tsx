import { DeleteTransaction, TransactionTrash } from "../components/TransactionDeletion";
import { useCallback, useEffect, useMemo, useState, type ReactNode } from "react";
import { ChevronDown, ChevronRight, Edit3, GitBranch, List, Plus } from "lucide-react";
import { apiUrl, demoHeaders } from "../directory/DirectoryShell";
import { useCapabilities } from "../access/CapabilitiesContext";
import { useModuleCapability } from "../access/useModuleCapability";
import { EmptyState, ErrorState, LoadingState } from "../components/AsyncState";
import { OkrImportPreview } from "./OkrImportPreview";
import { ObjectiveKeyResults } from "./ObjectiveKeyResults";
import type { KeyResult as KR } from "./keyResultGroups";

type O={id:string;code:string;name:string}; type Entity={id:string;code:string;name:string};
type Corporate={id:string;sourceId:string;year:number;objective:string;focusAreaId:string};
type Team=Entity&{sourceId:string;strategicType:"NEGOCIO"|"PROGRAMA"}; type Options={catalogs:Record<string,O[]>;teams:Team[];corporateObjectives:Corporate[]};
type Objective={id:string;sourceId:string;year:number;objective:string;level:O;team:Team|null;focusArea:O;type:O;recordStatus:O;corporateObjective:{id:string;sourceId:string;objective:string}|null;keyResults:KR[];_count:{initiatives:number;keyResults:number}};
type OF={year:string;levelId:string;teamId:string;focusAreaId:string;corporateObjectiveId:string;objective:string;typeId:string;recordStatusId:string};
type KF={cycleId:string;keyResult:string;directionId:string;unitId:string;baseline:string;baselineDate:string;target:string;actual:string;cutoffDate:string;resultStatusId:string;recordStatusId:string};
type ViewMode="list"|"cascade";
type CascadeGroup={key:string;root:Objective|null;parent:Objective["corporateObjective"];children:Objective[]};
const blankO:OF={year:String(new Date().getFullYear()),levelId:"",teamId:"",focusAreaId:"",corporateObjectiveId:"",objective:"",typeId:"",recordStatusId:""};
const blankK:KF={cycleId:"",keyResult:"",directionId:"",unitId:"",baseline:"",baselineDate:"",target:"",actual:"",cutoffDate:"",resultStatusId:"",recordStatusId:""};
const first=(rows:O[]|undefined)=>rows?.[0]?.id??"";
function Field({label,children}:{label:string;children:ReactNode}){return <label className="text-sm font-semibold">{label}{children}</label>}
function Sel({label,value,items,change}:{label:string;value:string;items:{id:string;name:string}[];change:(v:string)=>void}){return <Field label={label}><select required value={value} onChange={e=>change(e.target.value)} className="control mt-2 w-full"><option value="" disabled>Seleccionar</option>{items.map(x=><option key={x.id} value={x.id}>{x.name}</option>)}</select></Field>}
function FilterSel({label,value,items,change}:{label:string;value:string;items:{id:string;name:string}[];change:(v:string)=>void}){return <Field label={label}><select value={value} onChange={e=>change(e.target.value)} className="control mt-2 w-full"><option value="">Todos</option>{items.map(x=><option key={x.id} value={x.id}>{x.name}</option>)}</select></Field>}
async function json(response:Response){const body=await response.json().catch(()=>({}));if(!response.ok)throw new Error(typeof body.message==="string"?body.message:"No se pudo completar la operación");return body}

export function ObjectivesPage(){
 const {access}=useCapabilities();
 const cap=useModuleCapability("OBJETIVOS"); const [items,setItems]=useState<Objective[]>([]),[options,setOptions]=useState<Options|null>(null),[loading,setLoading]=useState(true),[loadError,setLoadError]=useState(""),[message,setMessage]=useState("");
 const [year,setYear]=useState(String(new Date().getFullYear())),[search,setSearch]=useState(""),[cycleFilter,setCycleFilter]=useState(""),[levelFilter,setLevelFilter]=useState(""),[teamFilter,setTeamFilter]=useState(""),[statusFilter,setStatusFilter]=useState(""),[open,setOpen]=useState<Set<string>>(new Set()),[busy,setBusy]=useState(false);
 const [viewMode,setViewMode]=useState<ViewMode>("list"),[cascadeOpen,setCascadeOpen]=useState<Set<string>>(new Set());
 const [importOpen,setImportOpen]=useState(false);
 const [closedAreas,setClosedAreas]=useState<Set<string>>(new Set());
 const [oe,setOe]=useState<{id:string|null;form:OF}|null>(null),[ke,setKe]=useState<{objectiveId:string;id:string|null;form:KF}|null>(null);
 const load=useCallback(async()=>{setLoading(true);setLoadError("");try{const[a,b]=await Promise.all([fetch(`${apiUrl}/api/annual-objectives?years=${year}&search=${encodeURIComponent(search)}`,{headers:demoHeaders}),fetch(`${apiUrl}/api/annual-objectives/options`,{headers:demoHeaders})]);const loaded: Objective[] = await json(a);setItems(loaded.map(item=>item.team?.strategicType==="NEGOCIO"?{...item,corporateObjective:null}:item));setOptions(await json(b))}catch(e){setLoadError(e instanceof Error?e.message:"Error inesperado")}finally{setLoading(false)}},[year,search]);
 useEffect(()=>{const t=setTimeout(()=>void load(),200);return()=>clearTimeout(t)},[load]);
 const filteredItems=useMemo(()=>items.filter(item=>(!cycleFilter||item.keyResults.some(kr=>kr.cycle.id===cycleFilter))&&(!levelFilter||item.level.id===levelFilter)&&(!teamFilter||item.team?.id===teamFilter)&&(!statusFilter||item.recordStatus.id===statusFilter)),[items,cycleFilter,levelFilter,teamFilter,statusFilter]);
 const onlyAssignedTeam=access?.profile==="FACILITADOR"&&options?.teams.length===1?options.teams[0]:undefined;
 const selectedTeam=options?.teams.find(team=>team.id===(teamFilter||onlyAssignedTeam?.id));
 const importFilters={year,teamId:selectedTeam?.id??"",cycle:cycleFilter,level:levelFilter,status:statusFilter,search:search.trim()};
 const importLabels=[options?.catalogs.CICLO?.find(item=>item.id===cycleFilter)?.name,
   options?.catalogs.NIVEL_OBJETIVO?.find(item=>item.id===levelFilter)?.name,
   options?.catalogs.ESTADO_REGISTRO_OBJETIVO?.find(item=>item.id===statusFilter)?.name,
   search.trim()?`Buscar «${search.trim()}»`:undefined].filter((label):label is string=>Boolean(label));
 const canImport=Boolean(access&&access.profile!=="COLABORADOR"&&(cap?.canCreate||cap?.canEdit));
 const areas=useMemo(()=>groupByFocusArea(filteredItems).map(({area,items})=>({
  area,items,groups:buildCascadeGroups(items,area.id),
 })),[filteredItems]);
 const cascadeGroups=useMemo(()=>areas.flatMap(area=>area.groups),[areas]);
 const cascadeKeys=useMemo(()=>cascadeGroups.flatMap(group=>[group.key,...group.children.map(item=>`objective:${item.id}`),...Array.from(new Set(group.children.map(item=>`team:${group.key}:${item.team?.id??"unassigned"}`)))]),[cascadeGroups]);
 const levelCode=(id:string)=>options?.catalogs.NIVEL_OBJETIVO?.find(x=>x.id===id)?.code??"";
 function beginObjective(item?:Objective){if(!options)return;const form=item?{year:String(item.year),levelId:item.level.id,teamId:item.team?.id??"",focusAreaId:item.focusArea.id,corporateObjectiveId:item.corporateObjective?.id??"",objective:item.objective,typeId:item.type.id,recordStatusId:item.recordStatus.id}:{...blankO,levelId:first(options.catalogs.NIVEL_OBJETIVO),focusAreaId:first(options.catalogs.AREA_ENFOQUE),typeId:first(options.catalogs.TIPO_OBJETIVO),recordStatusId:first(options.catalogs.ESTADO_REGISTRO_OBJETIVO)};setOe({id:item?.id??null,form});setMessage("")}
 const setO=(key:keyof OF,value:string)=>setOe(current=>{
  if(!current||!options)return current;
  const form={...current.form,[key]:value};
  const code=levelCode(form.levelId);
  if(key==="levelId"){
   form.teamId=options.teams.find(team=>team.strategicType===code)?.id??"";
   form.corporateObjectiveId="";
  }
  if(code!=="PROGRAMA"||((key==="year"||key==="focusAreaId")&&!options.corporateObjectives.some(parent=>parent.id===form.corporateObjectiveId&&String(parent.year)===form.year&&parent.focusAreaId===form.focusAreaId))){
   form.corporateObjectiveId="";
  }
  return {...current,form};
 });
 const parents=useMemo(()=>!oe||!options?[]:options.corporateObjectives.filter(x=>x.id!==oe.id&&String(x.year)===oe.form.year&&x.focusAreaId===oe.form.focusAreaId),[oe,options]);
 const existing=useMemo(()=>{if(!oe)return[];const code=levelCode(oe.form.levelId);return items.filter(x=>x.id!==oe.id&&String(x.year)===oe.form.year&&x.level.code===code&&x.focusArea.id===oe.form.focusAreaId&&(code==="CORPORATIVO"||x.team?.id===oe.form.teamId))},[oe,items,options]);
 async function saveObjective(){if(!oe)return;setBusy(true);setMessage("");try{await json(await fetch(`${apiUrl}/api/annual-objectives${oe.id?`/${oe.id}`:""}`,{method:oe.id?"PATCH":"POST",headers:{...demoHeaders,"Content-Type":"application/json"},body:JSON.stringify(oe.form)}));setMessage(oe.id?"Objetivo anual actualizado.":"Objetivo anual creado. Ahora puedes agregar sus resultados clave.");setOe(null);await load()}catch(e){setMessage(e instanceof Error?e.message:"No se pudo guardar")}finally{setBusy(false)}}
 function beginKr(objectiveId:string,kr?:KR){if(!options)return;setKe({objectiveId,id:kr?.id??null,form:kr?{cycleId:kr.cycle.id,keyResult:kr.keyResult,directionId:kr.direction.id,unitId:kr.unit?.id??"",baseline:kr.baseline?.toString()??"",baselineDate:kr.baselineDate?.slice(0,10)??"",target:kr.target?.toString()??"",actual:kr.actual?.toString()??"",cutoffDate:kr.cutoffDate?.slice(0,10)??"",resultStatusId:kr.resultStatus?.id??first(options.catalogs.ESTADO_RESULTADO_CLAVE),recordStatusId:kr.recordStatus.id}:{...blankK,cycleId:first(options.catalogs.CICLO),directionId:first(options.catalogs.DIRECCION_INDICADOR),unitId:first(options.catalogs.UNIDAD_KR),resultStatusId:first(options.catalogs.ESTADO_RESULTADO_CLAVE),recordStatusId:first(options.catalogs.ESTADO_REGISTRO_OBJETIVO)}});setOpen(s=>new Set(s).add(objectiveId));setMessage("")}
 const setK=(key:keyof KF,value:string)=>setKe(x=>x?{...x,form:{...x.form,[key]:value}}:x);
 async function saveKr(){if(!ke)return;setBusy(true);setMessage("");try{const url=ke.id?`${apiUrl}/api/annual-objectives/key-results/${ke.id}`:`${apiUrl}/api/annual-objectives/${ke.objectiveId}/key-results`;await json(await fetch(url,{method:ke.id?"PATCH":"POST",headers:{...demoHeaders,"Content-Type":"application/json"},body:JSON.stringify(ke.form)}));setMessage(ke.id?"Resultado clave actualizado.":"Resultado clave agregado.");setKe(null);await load()}catch(e){setMessage(e instanceof Error?e.message:"No se pudo guardar")}finally{setBusy(false)}}
 function exportCsv(){const rows=[["ID Objetivo","Año","Nivel","ID Equipo","Negocio / Programa","Área","Objetivo Corporativo","Objetivo","ID KR","Ciclo","Resultado clave","Meta","Actual","Cumplimiento"],...filteredItems.flatMap(o=>(o.keyResults.length?o.keyResults:[null]).filter(k=>!cycleFilter||k?.cycle.id===cycleFilter).map(k=>[o.sourceId,o.year,o.level.name,o.team?.sourceId??"",o.team?.name??"",o.focusArea.name,o.corporateObjective?.objective??"",o.objective,k?.sourceId??"",k?.cycle.name??"",k?.keyResult??"",k?.target??"",k?.actual??"",k?.achievement??""]))];const csv=rows.map(r=>r.map(v=>`"${String(v).replaceAll('"','""')}"`).join(",")).join("\r\n");const a=document.createElement("a");a.href=URL.createObjectURL(new Blob(["\ufeff"+csv],{type:"text/csv;charset=utf-8"}));a.download=`objetivos_y_kr_${new Date().toISOString().slice(0,10)}.csv`;a.click();URL.revokeObjectURL(a.href)}
 function changeView(mode:ViewMode){
  setViewMode(mode);
  if(mode==="cascade"&&!cascadeOpen.size){
   setCascadeOpen(new Set(cascadeGroups.map(group=>group.key.startsWith("business:")?`team:${group.key}:${group.children[0].team?.id}`:group.key)));
  }
 }
 function expandAll(){setClosedAreas(new Set());setCascadeOpen(new Set(cascadeKeys))}
 function collapseAll(){setClosedAreas(new Set(areas.map(({area})=>area.id)));setCascadeOpen(new Set())}
 return <main className="min-h-screen bg-slate-100"><div className="mx-auto max-w-7xl px-4 py-7 sm:px-5"><header className="flex flex-col justify-between gap-5 border-b pb-7 md:flex-row md:items-end"><div><p className="text-sm font-bold uppercase tracking-wider text-emerald-700">Ejecución estratégica</p><h1 className="mt-2 text-3xl font-bold">Objetivos y resultados clave</h1><p className="mt-3 text-slate-600">El objetivo se registra una vez por año y puede contener varios KR por ciclo.</p></div><div className="flex gap-2"><button disabled={!items.length} onClick={exportCsv} className="rounded-xl border border-emerald-600 px-4 py-3 font-bold text-emerald-700 disabled:opacity-40">Exportar</button>{canImport&&<button type="button" aria-expanded={importOpen} onClick={()=>setImportOpen(value=>!value)} className="rounded-xl border border-emerald-600 px-4 py-3 font-bold text-emerald-700">Importar Excel</button>}<button disabled={!cap?.canCreate} onClick={()=>beginObjective()} className="rounded-xl bg-emerald-600 px-4 py-3 font-bold text-white disabled:bg-slate-300">Nuevo objetivo anual</button></div></header><TransactionTrash kinds={["objectives","key-results"]} refresh={load}/>
 <section className="mt-6 grid gap-3 rounded-2xl border bg-white p-4 md:grid-cols-3 xl:grid-cols-6"><Field label="Año"><input type="number" value={year} onChange={e=>setYear(e.target.value)} className="control mt-2 w-full"/></Field><FilterSel label="Ciclo" value={cycleFilter} items={options?.catalogs.CICLO??[]} change={setCycleFilter}/><FilterSel label="Nivel" value={levelFilter} items={options?.catalogs.NIVEL_OBJETIVO??[]} change={setLevelFilter}/><FilterSel label="Equipo" value={selectedTeam?.id??teamFilter} items={(options?.teams??[]).map(x=>({id:x.id,name:`${x.sourceId} · ${x.name}`}))} change={setTeamFilter}/><FilterSel label="Estado" value={statusFilter} items={options?.catalogs.ESTADO_REGISTRO_OBJETIVO??[]} change={setStatusFilter}/><Field label="Buscar"><input value={search} onChange={e=>setSearch(e.target.value)} placeholder="Objetivo o KR" className="control mt-2 w-full"/></Field><div className="flex justify-end md:col-span-3 xl:col-span-6"><button type="button" onClick={()=>{setCycleFilter("");setLevelFilter("");setTeamFilter("");setStatusFilter("");setSearch("")}} className="font-bold text-emerald-700">Limpiar filtros</button></div></section>
 {importOpen&&canImport&&<OkrImportPreview key={JSON.stringify(importFilters)} filters={importFilters} team={selectedTeam} appliedFilters={importLabels} onClose={()=>setImportOpen(false)} onApplied={load}/>}
 {message&&<p className="mt-5 rounded-xl border border-emerald-200 bg-emerald-50 p-4 font-semibold text-emerald-900">{message}</p>}
 {oe&&options&&<ObjectiveEditor editor={oe} options={options} code={levelCode(oe.form.levelId)} parents={parents} existing={existing} set={setO} save={()=>void saveObjective()} close={()=>setOe(null)} busy={busy} edit={beginObjective}/>} {ke&&options&&<KeyResultEditor editor={ke} options={options} set={setK} save={()=>void saveKr()} close={()=>setKe(null)} busy={busy}/>} 
 <section className="mt-7 rounded-2xl border bg-white p-3 sm:flex sm:items-center sm:justify-between sm:p-4" aria-label="Selector de vista">
  <div className="inline-flex rounded-xl bg-slate-100 p-1" role="group" aria-label="Vista de objetivos">
   <button type="button" onClick={()=>changeView("list")} aria-pressed={viewMode==="list"} className={`inline-flex items-center gap-2 rounded-lg px-4 py-2 text-sm font-bold transition ${viewMode==="list"?"bg-white text-slate-950 shadow-sm":"text-slate-500 hover:text-slate-800"}`}><List size={17}/>Lista</button>
   <button type="button" onClick={()=>changeView("cascade")} aria-pressed={viewMode==="cascade"} className={`inline-flex items-center gap-2 rounded-lg px-4 py-2 text-sm font-bold transition ${viewMode==="cascade"?"bg-white text-emerald-800 shadow-sm":"text-slate-500 hover:text-slate-800"}`}><GitBranch size={17}/>Cascada</button>
  </div>
  {viewMode==="cascade"&&<div className="mt-3 flex gap-4 sm:mt-0">
   <button type="button" onClick={expandAll} className="text-sm font-bold text-emerald-700">Expandir todo</button>
   <button type="button" onClick={collapseAll} className="text-sm font-bold text-slate-500">Contraer todo</button>
  </div>}
 </section>
 <section className="mt-4 space-y-4">
  {loading?<LoadingState label="Cargando objetivos anuales…"/>:loadError?<ErrorState message={loadError} onRetry={()=>void load()}/>:!areas.length?<EmptyState detail="No se encontraron objetivos para los filtros seleccionados."/>:areas.map(({area,items,groups})=>
   <FocusAreaSection key={area.id} area={area} count={items.length} expanded={!closedAreas.has(area.id)} toggle={()=>setClosedAreas(current=>toggleSet(current,area.id))}>
    {viewMode==="list"?items.map(item=><Card refresh={load} key={item.id} item={item} cycleFilter={cycleFilter} expanded={open.has(item.id)}
     toggle={()=>setOpen(current=>toggleSet(current,item.id))} edit={()=>beginObjective(item)} add={()=>beginKr(item.id)}
     editKr={result=>beginKr(item.id,result)} canCreate={Boolean(cap?.canCreate)} canEdit={Boolean(cap?.canEdit)}/>):
     <CascadeView refresh={load} groups={groups} cycleFilter={cycleFilter} open={cascadeOpen} setOpen={setCascadeOpen} edit={beginObjective}
      addKr={id=>beginKr(id)} editKr={beginKr} canCreate={Boolean(cap?.canCreate)} canEdit={Boolean(cap?.canEdit)}/>}
   </FocusAreaSection>)}
 </section></div></main>
}

function groupByFocusArea(items:Objective[]){
 const areas=new Map<string,{area:O;items:Objective[]}>();
 for(const item of items){
  const group=areas.get(item.focusArea.id);
  if(group) group.items.push(item);
  else areas.set(item.focusArea.id,{area:item.focusArea,items:[item]});
 }
 return Array.from(areas.values()).sort((a,b)=>a.area.name.localeCompare(b.area.name,"es"));
}

function FocusAreaSection({area,count,expanded,toggle,children}:{area:O;count:number;expanded:boolean;toggle:()=>void;children:ReactNode}){
 const contentId=`focus-area-${area.id}`;
 return <section className="overflow-hidden rounded-2xl border border-slate-200 bg-white" aria-labelledby={`${contentId}-title`}>
  <h2 id={`${contentId}-title`}>
   <button type="button" aria-expanded={expanded} aria-controls={contentId} onClick={toggle} className="flex w-full items-center justify-between gap-3 px-4 py-4 text-left sm:px-5">
    <span className="flex min-w-0 items-center gap-3">
     {expanded?<ChevronDown size={20} aria-hidden="true" className="shrink-0 text-emerald-700"/>:<ChevronRight size={20} aria-hidden="true" className="shrink-0 text-emerald-700"/>}
     <span><span className="block text-xs font-semibold text-slate-600">Área de enfoque</span><span className="block break-words text-lg font-bold text-slate-950">{area.name}</span></span>
    </span>
    <span className="shrink-0 rounded-full bg-slate-100 px-2.5 py-1 text-xs font-semibold text-slate-600">{count} {count===1?"objetivo":"objetivos"}</span>
   </button>
  </h2>
  <div id={contentId} hidden={!expanded} className="space-y-3 border-t border-slate-200 bg-slate-50 p-2 sm:p-4">{expanded&&children}</div>
 </section>
}

function buildCascadeGroups(filtered:Objective[],focusAreaId:string):CascadeGroup[]{
 const roots=new Map(filtered.filter(item=>item.level.code==="CORPORATIVO").map(item=>[item.id,item]));
 const groups=new Map<string,CascadeGroup>();
 const ensure=(key:string,root:Objective|null,parent:Objective["corporateObjective"])=>{const current=groups.get(key);if(current)return current;const group={key,root,parent,children:[]};groups.set(key,group);return group};
 for(const item of filtered){
  if(item.level.code==="CORPORATIVO"){ensure(`corporate:${focusAreaId}:${item.id}`,item,{id:item.id,sourceId:item.sourceId,objective:item.objective});continue}
  if(item.team?.strategicType==="NEGOCIO"){
   ensure(`business:${focusAreaId}:${item.team.id}`,null,null).children.push(item);
   continue;
  }
  if(item.corporateObjective){const root=roots.get(item.corporateObjective.id)??null;ensure(`corporate:${focusAreaId}:${item.corporateObjective.id}`,root,item.corporateObjective).children.push(item);continue}
  ensure(`unlinked:${focusAreaId}`,null,null).children.push(item);
 }
 return Array.from(groups.values()).sort((a,b)=>sourceOrder(a.root?.sourceId??a.parent?.sourceId)-sourceOrder(b.root?.sourceId??b.parent?.sourceId));
}

function sourceOrder(value:string|undefined){const number=Number(value);return Number.isFinite(number)?number:Number.MAX_SAFE_INTEGER}
function averageAchievement(item:Objective){const scores=item.keyResults.map(result=>result.achievement).filter((value):value is number=>value!==null);return scores.length?Math.round(scores.reduce((sum,value)=>sum+value,0)/scores.length):null}
function toggleSet(set:Set<string>,key:string){const next=new Set(set);next.has(key)?next.delete(key):next.add(key);return next}

function CascadeView({refresh,groups,cycleFilter,open,setOpen,edit,addKr,editKr,canCreate,canEdit}:{refresh:()=>Promise<void>;groups:CascadeGroup[];cycleFilter:string;open:Set<string>;setOpen:(value:Set<string>)=>void;edit:(item?:Objective)=>void;addKr:(objectiveId:string)=>void;editKr:(objectiveId:string,kr:KR)=>void;canCreate:boolean;canEdit:boolean}){
 return <div className="space-y-4" aria-label="Cascada de objetivos y resultados clave">{groups.map(group=>{
  if(group.key.startsWith("business:")){
   const team=group.children[0].team;
   return <CascadeTeam refresh={refresh} key={group.key} groupKey={group.key} team={team} items={group.children} cycleFilter={cycleFilter} open={open} setOpen={setOpen} edit={edit} addKr={addKr} editKr={editKr} canCreate={canCreate} canEdit={canEdit}/>;
  }
  const expanded=open.has(group.key),title=group.root?.objective??group.parent?.objective??"Objetivos sin objetivo corporativo asociado",sourceId=group.root?.sourceId??group.parent?.sourceId;
  const teamGroups=Array.from(group.children.reduce((map,item)=>{const key=item.team?.id??"unassigned";const current=map.get(key)??{key,team:item.team,items:[] as Objective[]};current.items.push(item);map.set(key,current);return map},new Map<string,{key:string;team:Team|null;items:Objective[]}>()).values()).sort((a,b)=>(a.team?.sourceId??"").localeCompare(b.team?.sourceId??"",undefined,{numeric:true}));
  return <article key={group.key} className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm">
   <div className="border-l-4 border-emerald-600 p-4 sm:p-5"><div className="flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between"><button type="button" onClick={()=>setOpen(toggleSet(open,group.key))} className="flex min-w-0 items-start gap-3 text-left"><span className="mt-0.5 rounded-lg bg-emerald-50 p-2 text-emerald-700">{expanded?<ChevronDown size={19}/>:<ChevronRight size={19}/>}</span><span className="min-w-0"><span className="block text-xs font-bold uppercase tracking-wider text-emerald-700">Objetivo corporativo{sourceId?` · #${sourceId}`:""}</span><span className="mt-1 block text-lg font-bold text-slate-950">{title}</span><span className="mt-2 block text-sm text-slate-500">{group.children.length} objetivo{group.children.length===1?"":"s"} alineado{group.children.length===1?"":"s"} · {teamGroups.length} equipo{teamGroups.length===1?"":"s"}</span></span></button>{group.root&&<div className="flex shrink-0 flex-wrap gap-2"><button type="button" onClick={()=>addKr(group.root!.id)} disabled={!canCreate} className="inline-flex items-center gap-2 rounded-lg bg-slate-950 px-3 py-2 text-sm font-bold text-white disabled:opacity-40"><Plus size={15}/>Agregar KR</button><button type="button" onClick={()=>edit(group.root!)} disabled={!canEdit} className="inline-flex items-center gap-2 rounded-lg border px-3 py-2 text-sm font-bold disabled:opacity-40"><Edit3 size={15}/>Editar</button><DeleteTransaction kind="objectives" id={group.root!.id} name={group.root!.objective} refresh={refresh}/></div>}</div>
   {group.root&&<ObjectiveMetrics item={group.root}/>}</div>
   {expanded&&<div className="border-t bg-slate-50/70 p-3 sm:p-5">{group.root&&<ObjectiveKeyResults refresh={refresh} results={group.root.keyResults} cycleFilter={cycleFilter} edit={result=>editKr(group.root!.id,result)} canEdit={canEdit}/>}<div className={`${group.root?"mt-5":""} space-y-3`}>{teamGroups.length?teamGroups.map(teamGroup=><CascadeTeam refresh={refresh} key={teamGroup.key} groupKey={group.key} team={teamGroup.team} items={teamGroup.items} cycleFilter={cycleFilter} open={open} setOpen={setOpen} edit={edit} addKr={addKr} editKr={editKr} canCreate={canCreate} canEdit={canEdit}/>):<p className="rounded-xl border border-dashed bg-white p-5 text-center text-sm text-slate-500">Este objetivo corporativo todavía no tiene objetivos de programa o negocio asociados.</p>}</div></div>}
  </article>
 })}</div>
}

function CascadeTeam({refresh,groupKey,team,items,cycleFilter,open,setOpen,edit,addKr,editKr,canCreate,canEdit}:{refresh:()=>Promise<void>;groupKey:string;team:Team|null;items:Objective[];cycleFilter:string;open:Set<string>;setOpen:(value:Set<string>)=>void;edit:(item?:Objective)=>void;addKr:(objectiveId:string)=>void;editKr:(objectiveId:string,kr:KR)=>void;canCreate:boolean;canEdit:boolean}){
 const key=`team:${groupKey}:${team?.id??"unassigned"}`,expanded=open.has(key);
 return <section className="overflow-hidden rounded-xl border bg-white"><button type="button" onClick={()=>setOpen(toggleSet(open,key))} aria-expanded={expanded} className="flex w-full items-center justify-between gap-3 p-4 text-left"><span className="flex min-w-0 items-center gap-3"><span className="text-slate-400">{expanded?<ChevronDown size={18}/>:<ChevronRight size={18}/>}</span><span><span className="block text-xs font-bold uppercase tracking-wider text-sky-700">{team?.strategicType==="NEGOCIO"?"Negocio":team?.strategicType==="PROGRAMA"?"Programa":"Sin equipo"}</span><span className="mt-0.5 block font-bold text-slate-900">{team?`${team.sourceId} · ${team.name}`:"Objetivos pendientes de asociación"}</span></span></span><span className="shrink-0 rounded-full bg-slate-100 px-3 py-1 text-xs font-bold text-slate-600">{items.length} objetivo{items.length===1?"":"s"}</span></button>{expanded&&<div className="space-y-3 border-t border-slate-100 bg-slate-50 p-3 sm:p-4">{[...items].sort((a,b)=>sourceOrder(a.sourceId)-sourceOrder(b.sourceId)).map(item=><CascadeObjective refresh={refresh} key={item.id} item={item} cycleFilter={cycleFilter} open={open} setOpen={setOpen} edit={edit} addKr={addKr} editKr={editKr} canCreate={canCreate} canEdit={canEdit}/>)}</div>}</section>
}

function CascadeObjective({refresh,item,cycleFilter,open,setOpen,edit,addKr,editKr,canCreate,canEdit}:{refresh:()=>Promise<void>;item:Objective;cycleFilter:string;open:Set<string>;setOpen:(value:Set<string>)=>void;edit:(item?:Objective)=>void;addKr:(objectiveId:string)=>void;editKr:(objectiveId:string,kr:KR)=>void;canCreate:boolean;canEdit:boolean}){
 const key=`objective:${item.id}`,expanded=open.has(key);
 return <article className="overflow-hidden rounded-xl border border-slate-200 bg-white"><div className="p-4"><div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between"><button type="button" onClick={()=>setOpen(toggleSet(open,key))} aria-expanded={expanded} className="flex min-w-0 items-start gap-2 text-left"><span className="mt-0.5 text-slate-400">{expanded?<ChevronDown size={17}/>:<ChevronRight size={17}/>}</span><span><span className="text-xs font-bold uppercase tracking-wider text-slate-500">Objetivo anual · #{item.sourceId} · {item.level.name}</span><span className="mt-1 block font-bold text-slate-950">{item.objective}</span><span className="mt-1 block text-xs text-slate-500">{item.recordStatus.name}</span></span></button><div className="flex shrink-0 gap-2"><button type="button" onClick={()=>addKr(item.id)} disabled={!canCreate} className="inline-flex items-center gap-1 rounded-lg bg-slate-950 px-3 py-2 text-xs font-bold text-white disabled:opacity-40"><Plus size={14}/>KR</button><button type="button" onClick={()=>edit(item)} disabled={!canEdit} aria-label={`Editar objetivo ${item.sourceId}`} className="rounded-lg border p-2 text-slate-600 disabled:opacity-40"><Edit3 size={15}/></button><DeleteTransaction kind="objectives" id={item.id} name={item.objective} refresh={refresh}/></div></div><ObjectiveMetrics item={item}/></div>{expanded&&<div className="border-t bg-slate-50 p-3"><ObjectiveKeyResults refresh={refresh} results={item.keyResults} cycleFilter={cycleFilter} edit={result=>editKr(item.id,result)} canEdit={canEdit}/></div>}</article>
}

function ObjectiveMetrics({item}:{item:Objective}){const average=averageAchievement(item);return <div className="mt-4 grid grid-cols-3 gap-2 border-t pt-3 text-xs text-slate-600"><span>KR <b className="block text-slate-900">{item.keyResults.length}</b></span><span>Cumplimiento <b className="block text-slate-900">{average===null?"—":`${average}%`}</b></span><span>Iniciativas <b className="block text-slate-900">{item._count.initiatives}</b></span></div>}


function ObjectiveEditor({editor,options,code,parents,existing,set,save,close,busy,edit}:{editor:{id:string|null;form:OF};options:Options;code:string;parents:Corporate[];existing:Objective[];set:(k:keyof OF,v:string)=>void;save:()=>void;close:()=>void;busy:boolean;edit:(o:Objective)=>void}){const f=editor.form,teams=options.teams.filter(x=>x.strategicType===code),valid=Boolean(f.year&&f.levelId&&f.focusAreaId&&f.objective&&f.typeId&&f.recordStatusId&&(code==="CORPORATIVO"||code==="EQUIPO"||(code==="NEGOCIO"&&f.teamId)||(code==="PROGRAMA"&&f.teamId&&parents.some(parent=>parent.id===f.corporateObjectiveId))));return <section className="mt-6 rounded-2xl border border-emerald-200 bg-white p-6"><div className="flex justify-between"><div><h2 className="text-xl font-bold">{editor.id?"Editar":"Nuevo"} objetivo anual</h2><p className="text-sm text-slate-500">El objetivo siempre corresponde al ciclo Anual.</p></div><button onClick={close} className="font-bold text-slate-500">Cerrar</button></div><div className="mt-5 grid gap-4 md:grid-cols-3"><Field label="Año"><input type="number" value={f.year} onChange={e=>set("year",e.target.value)} className="control mt-2 w-full"/></Field><Sel label="Nivel" value={f.levelId} items={(options.catalogs.NIVEL_OBJETIVO??[]).filter(x=>editor.id||x.code!=="EQUIPO")} change={v=>set("levelId",v)}/><Sel label="Área de enfoque" value={f.focusAreaId} items={options.catalogs.AREA_ENFOQUE??[]} change={v=>set("focusAreaId",v)}/>{["NEGOCIO","PROGRAMA"].includes(code)&&<Sel label="Equipo" value={f.teamId} items={teams.map(x=>({id:x.id,name:`${x.sourceId} · ${x.name}`}))} change={v=>set("teamId",v)}/>} {code==="PROGRAMA"&&<Sel label="Objetivo Corporativo" value={f.corporateObjectiveId} items={parents.map(x=>({id:x.id,name:`#${x.sourceId} · ${x.objective}`}))} change={v=>set("corporateObjectiveId",v)}/>}<Sel label="Tipo" value={f.typeId} items={options.catalogs.TIPO_OBJETIVO??[]} change={v=>set("typeId",v)}/><Sel label="Estado" value={f.recordStatusId} items={options.catalogs.ESTADO_REGISTRO_OBJETIVO??[]} change={v=>set("recordStatusId",v)}/></div><Field label="Objetivo"><textarea rows={3} value={f.objective} onChange={e=>set("objective",e.target.value)} className="control mt-2 w-full"/></Field>{!editor.id&&existing.length>0&&<div className="mt-5 rounded-xl border border-amber-200 bg-amber-50 p-4"><b>Objetivos anuales existentes en este contexto</b>{existing.map(x=><div key={x.id} className="mt-2 flex justify-between rounded-lg bg-white p-3"><span>#{x.sourceId} · {x.objective}</span><button onClick={()=>edit(x)} className="font-bold text-emerald-700">Editar</button></div>)}</div>}<div className="mt-5 flex justify-end gap-3 border-t pt-5"><button onClick={close} className="rounded-xl border px-5 py-3 font-bold">Cancelar</button><button disabled={!valid||busy} onClick={save} className="rounded-xl bg-emerald-600 px-5 py-3 font-bold text-white disabled:bg-slate-300">{busy?"Guardando…":"Guardar objetivo anual"}</button></div></section>}

function KeyResultEditor({editor,options,set,save,close,busy}:{editor:{objectiveId:string;id:string|null;form:KF};options:Options;set:(k:keyof KF,v:string)=>void;save:()=>void;close:()=>void;busy:boolean}){const f=editor.form,valid=Boolean(f.cycleId&&f.keyResult&&f.directionId&&f.recordStatusId);return <section className="mt-5 rounded-2xl border border-sky-200 bg-white p-6"><div className="flex justify-between"><h2 className="text-xl font-bold">{editor.id?"Editar":"Agregar"} resultado clave</h2><button onClick={close} className="font-bold text-slate-500">Cerrar</button></div><div className="mt-5 grid gap-4 md:grid-cols-3"><Sel label="Ciclo" value={f.cycleId} items={options.catalogs.CICLO??[]} change={v=>set("cycleId",v)}/><Sel label="Dirección" value={f.directionId} items={options.catalogs.DIRECCION_INDICADOR??[]} change={v=>set("directionId",v)}/><Sel label="Unidad" value={f.unitId} items={options.catalogs.UNIDAD_KR??[]} change={v=>set("unitId",v)}/></div><Field label="Resultado clave"><textarea rows={3} value={f.keyResult} onChange={e=>set("keyResult",e.target.value)} className="control mt-2 w-full"/></Field><div className="mt-4 grid gap-4 md:grid-cols-3">{([['baseline','Línea base'],['target','Meta'],['actual','Valor actual']] as const).map(([k,l])=><Field key={k} label={l}><input type="number" step="any" value={f[k]} onChange={e=>set(k,e.target.value)} className="control mt-2 w-full"/></Field>)}<Field label="Fecha de línea base"><input type="date" value={f.baselineDate} onChange={e=>set("baselineDate",e.target.value)} className="control mt-2 w-full"/></Field><Field label="Fecha de corte"><input type="date" value={f.cutoffDate} onChange={e=>set("cutoffDate",e.target.value)} className="control mt-2 w-full"/></Field><Sel label="Estado del resultado" value={f.resultStatusId} items={options.catalogs.ESTADO_RESULTADO_CLAVE??[]} change={v=>set("resultStatusId",v)}/><Sel label="Estado del registro" value={f.recordStatusId} items={options.catalogs.ESTADO_REGISTRO_OBJETIVO??[]} change={v=>set("recordStatusId",v)}/></div><div className="mt-5 flex justify-end gap-3 border-t pt-5"><button onClick={close} className="rounded-xl border px-5 py-3 font-bold">Cancelar</button><button disabled={!valid||busy} onClick={save} className="rounded-xl bg-sky-700 px-5 py-3 font-bold text-white disabled:bg-slate-300">{busy?"Guardando…":"Guardar resultado clave"}</button></div></section>}

function Card({refresh,item,cycleFilter,expanded,toggle,edit,add,editKr,canEdit,canCreate}:{refresh:()=>Promise<void>;item:Objective;cycleFilter:string;expanded:boolean;toggle:()=>void;edit:()=>void;add:()=>void;editKr:(k:KR)=>void;canEdit:boolean;canCreate:boolean}){
 const scope=item.team?`${item.team.sourceId} · ${item.team.name}`:"Corporativo";
 return <article className="overflow-hidden rounded-2xl border bg-white">
  <div className="p-4 sm:p-5">
   <div className="flex flex-col justify-between gap-4 sm:flex-row sm:items-start">
    <div className="min-w-0">
     <p className="text-sm font-bold text-emerald-700">#{item.sourceId} · {item.year} · {item.level.name} · {scope}</p>
     <h3 className="mt-2 text-lg font-bold">{item.objective}</h3>
     {item.corporateObjective&&<p className="mt-2 text-sm text-slate-600"><b>Objetivo Corporativo</b> #{item.corporateObjective.sourceId} · {item.corporateObjective.objective}</p>}
    </div>
    <div className="flex shrink-0 flex-wrap gap-2">
     <button type="button" onClick={toggle} aria-expanded={expanded} className="inline-flex items-center gap-2 rounded-xl border px-3 py-2 text-sm font-bold">{item.keyResults.length} KR {expanded?<ChevronDown size={16}/>:<ChevronRight size={16}/>}</button>
     <button type="button" disabled={!canEdit} onClick={edit} className="inline-flex items-center gap-2 rounded-xl border px-3 py-2 text-sm font-bold disabled:opacity-40"><Edit3 size={16}/>Editar</button><DeleteTransaction kind="objectives" id={item.id} name={item.objective} refresh={refresh}/>
    </div>
   </div>
   <ObjectiveMetrics item={item}/>
  </div>
  {expanded&&<div className="border-t bg-slate-50 p-3 sm:p-5">
   <ObjectiveKeyResults refresh={refresh} results={item.keyResults} cycleFilter={cycleFilter} edit={editKr} canEdit={canEdit} add={add} canCreate={canCreate}/>
  </div>}
 </article>
}
