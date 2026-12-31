import type { ModuleCode } from "@mochelab/shared";

export function moduleForPath(path:string):ModuleCode|null{
  if(path==="/")return"INICIO";
  if(path==="/personas"||path==="/personas/reportes"||/^\/personas\/[^/]+$/.test(path))return"PERSONAS";
  if(path==="/asignaciones")return"ASIGNACIONES";
  if(path==="/equipos")return"EQUIPOS";
  if(["/roles","/configuracion/mallas","/cursos/catalogo","/cursos","/cursos/avance","/rutas"].includes(path))return"CURSOS";
  if(path==="/objetivos/metas")return"METAS";
  if(path==="/objetivos")return"OBJETIVOS";
  if(path==="/portafolio")return"PORTAFOLIO";
  if(path==="/configuracion/procesos")return"PROCESOS";
  if(path.startsWith("/madurez"))return"MADUREZ";
  if(path==="/configuracion/catalogos"||path==="/configuracion/maestros")return"CATALOGOS";
  if(path==="/configuracion/usuarios"||path==="/configuracion/cuentas"||path==="/configuracion/comunicaciones"||path==="/comunicaciones")return"USUARIOS";
  if(path==="/configuracion/auditoria")return"AUDITORIA";
  if(path==="/calidad-datos")return"PROCESOS";
  if(path==="/configuracion/jobs"||path==="/configuracion/migraciones")return"MIGRACIONES";
  return null;
}

export function isSystemPath(path: string) {
  return (path.startsWith("/configuracion/") && path !== "/configuracion/procesos")
    || path === "/comunicaciones"
    || path.startsWith("/madurez/calibracion")
    || ["/madurez/asistida", "/madurez/periodos", "/madurez/configuracion"].includes(path);
}

export function isParticipantPath(path: string, personId?: string | null) {
  return path === "/madurez" || path === "/cuenta/contrasena" || Boolean(personId && path === "/personas/" + personId);
}
