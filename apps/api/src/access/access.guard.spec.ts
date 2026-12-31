import { ForbiddenException, UnauthorizedException } from "@nestjs/common";
import type { ExecutionContext } from "@nestjs/common";
import { describe, expect, it, vi } from "vitest";
import { AccessGuard } from "./access.guard";

function context(profile?: string, token?: string): ExecutionContext {
  const headers: Record<string, string | undefined> = {
    "x-mochelab-demo-profile": profile,
    authorization: token ? "Bearer " + token : undefined,
  };
  return {
    getHandler: () => function handler() {},
    getClass: () => class Controller {},
    switchToHttp: () => ({
      getRequest: () => ({ header: (name: string) => headers[name], headers }),
    }),
  } as unknown as ExecutionContext;
}

describe("AccessGuard", () => {
  const reflection = (profile?: string) => ({ getAllAndOverride: (key: string) => key.includes("requiredProfile") ? profile : undefined });
  const access={getCapabilities:(profile:string)=>({profile,modules:[]})};
  const auth = { verifySession: (profile: string) => ({ profile, email: "test@example.invalid" }) };
  const guard = new AccessGuard(reflection("ADMIN") as never,access as never,auth as never);

  it("allows a signed administrator", async () => {
    await expect(guard.canActivate(context(undefined, "ADMIN"))).resolves.toBe(true);
  });

  it("rejects a regular user", async () => {
    await expect(guard.canActivate(context(undefined, "COLABORADOR"))).rejects.toThrow(ForbiddenException);
  });

  it("rejects a request without identity", async () => {
    await expect(guard.canActivate(context())).rejects.toThrow(UnauthorizedException);
  });

  it("requires a signed SYSTEM identity for official operations and ignores a conflicting header", async () => {
    const systemGuard = new AccessGuard(reflection("SYSTEM") as never, access as never, auth as never);
    await expect(systemGuard.canActivate(context("SYSTEM"))).rejects.toThrow(UnauthorizedException);
    await expect(systemGuard.canActivate(context("SYSTEM", "ADMIN"))).rejects.toThrow(ForbiddenException);
    await expect(systemGuard.canActivate(context("SYSTEM", "FACILITADOR"))).rejects.toThrow(ForbiddenException);
    await expect(systemGuard.canActivate(context("FACILITADOR", "SYSTEM"))).resolves.toBe(true);
  });

  it("rejects a functional permission not granted to the profile", async () => {
    const permissionReflector={getAllAndOverride:vi.fn((key:string)=>key.includes("requiredPermission")?{moduleCode:"CURSOS",action:"create"}:undefined)};
    const permissionGuard=new AccessGuard(permissionReflector as never,new (class {getCapabilities(){return {profile:"COLABORADOR",modules:[{code:"CURSOS",canView:true,canCreate:false,canEdit:false,canDelete:false}]}}})() as never, auth as never);
    await expect(permissionGuard.canActivate(context(undefined, "COLABORADOR"))).rejects.toThrow(ForbiddenException);
  });
});
