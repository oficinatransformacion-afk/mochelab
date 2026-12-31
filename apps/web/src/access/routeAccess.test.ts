import { describe,expect,it } from "vitest";
import { isParticipantPath, isSystemPath, moduleForPath } from "./routeAccess";

describe("route access",()=>{
  it("maps public module routes to their capability",()=>{
    expect(moduleForPath("/personas/abc")).toBe("PERSONAS");
    expect(moduleForPath("/objetivos/metas")).toBe("METAS");
    expect(moduleForPath("/madurez/equipos")).toBe("MADUREZ");
  });
  it("does not turn an unknown route into Inicio",()=>expect(moduleForPath("/ruta-inexistente")).toBeNull());
  it("reserves maturity management and leaves results available for consultation",()=>{
    for (const route of ["/madurez/asistida", "/madurez/periodos", "/madurez/calibraciones", "/madurez/configuracion", "/configuracion/auditoria"]) {
      expect(isSystemPath(route)).toBe(true);
    }
    expect(isSystemPath("/madurez/equipos")).toBe(false);
    expect(isSystemPath("/configuracion/procesos")).toBe(false);
  });
  it("gives participants only their own profile and evaluation routes",()=>{
    expect(isParticipantPath("/personas/propia", "propia")).toBe(true);
    expect(isParticipantPath("/madurez", "propia")).toBe(true);
    for (const route of ["/personas", "/personas/otra", "/personas/reportes", "/madurez/equipos", "/equipos"]) {
      expect(isParticipantPath(route, "propia")).toBe(false);
    }
  });
});
