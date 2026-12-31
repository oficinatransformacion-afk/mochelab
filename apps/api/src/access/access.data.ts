import type { ModuleCapability } from "@mochelab/shared";

type ModuleDefinition = Pick<
  ModuleCapability,
  "code" | "name" | "route" | "icon" | "sortOrder"
>;

export const MODULES: ModuleDefinition[] = [
  { code: "INICIO", name: "Inicio", route: "/", icon: "home", sortOrder: 10 },
  { code: "PERSONAS", name: "Personas", route: "/personas", icon: "users", sortOrder: 20 },
  { code: "ASIGNACIONES", name: "Asignaciones", route: "/asignaciones", icon: "clipboard-list", sortOrder: 25 },
  { code: "EQUIPOS", name: "Equipos", route: "/equipos", icon: "users-round", sortOrder: 30 },
  { code: "CURSOS", name: "Cursos", route: "/cursos", icon: "book-open", sortOrder: 40 },
  { code: "MADUREZ", name: "Madurez", route: "/madurez", icon: "gauge", sortOrder: 50 },
  { code: "OBJETIVOS", name: "Objetivos", route: "/objetivos", icon: "target", sortOrder: 60 },
  { code: "METAS", name: "Metas", route: "/objetivos/metas", icon: "bar-chart-3", sortOrder: 65 },
  { code: "PORTAFOLIO", name: "Portafolio", route: "/portafolio", icon: "briefcase-business", sortOrder: 70 },
  { code: "PROCESOS", name: "Procesos", route: "/configuracion/procesos", icon: "workflow", sortOrder: 75 },
  { code: "CATALOGOS", name: "Catálogos", route: "/configuracion/catalogos", icon: "list", sortOrder: 80 },
  { code: "USUARIOS", name: "Usuarios", route: "/configuracion/usuarios", icon: "user-cog", sortOrder: 90 },
  { code: "MIGRACIONES", name: "Migraciones", route: "/configuracion/migraciones", icon: "database", sortOrder: 100 },
  { code: "AUDITORIA", name: "Auditoría", route: "/configuracion/auditoria", icon: "history", sortOrder: 110 },
];

export const OPERATIONAL_WRITE_MODULES = new Set(["ASIGNACIONES", "CURSOS", "OBJETIVOS", "PORTAFOLIO"]);
