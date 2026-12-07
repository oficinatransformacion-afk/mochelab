import { describe, expect, it, vi } from "vitest";
import { InitiativesRepository } from "./initiatives.repository";

describe("InitiativesRepository responsables", () => {
  it("acepta un Sponsor activo del mismo equipo como responsable opcional", async () => {
    const prisma = {
      personRole: {
        findFirst: vi.fn().mockImplementation(({ where }: { where: { id: string } }) => Promise.resolve({
          person: { names: where.id === "owner-id" ? "Dueño" : "Sponsor" },
          role: { name: where.id === "owner-id" ? "DUEÑO DE PRODUCTO" : "SPONSOR" },
        })),
      },
    };
    const repository = new InitiativesRepository(prisma as never);

    const result = await (repository as any).resolveResponsibles({ productOwnerPersonRoleId: "owner-id", sponsorPersonRoleId: "sponsor-id" }, "team-id");

    expect(result.rows).toEqual([
      { personRoleId: "owner-id", responsibilityType: "PRODUCT_OWNER" },
      { personRoleId: "sponsor-id", responsibilityType: "SPONSOR" },
    ]);
    expect(prisma.personRole.findFirst).toHaveBeenLastCalledWith(expect.objectContaining({ where: expect.objectContaining({ id: "sponsor-id", teamId: "team-id" }) }));
  });

  it("rechaza una asignación que no corresponde al rol Sponsor", async () => {
    const prisma = {
      personRole: {
        findFirst: vi.fn().mockImplementation(({ where }: { where: { id: string } }) => Promise.resolve({
          person: { names: "Persona" },
          role: { name: where.id === "owner-id" ? "DUEÑO DE PRODUCTO" : "ATF" },
        })),
      },
    };
    const repository = new InitiativesRepository(prisma as never);

    await expect((repository as any).resolveResponsibles({ productOwnerPersonRoleId: "owner-id", sponsorPersonRoleId: "not-sponsor-id" }, "team-id")).rejects.toThrow("El responsable no corresponde al rol SPONSOR");
  });

  it("conserva al Dueño de Producto histórico inactivo de una iniciativa cerrada", async () => {
    const prisma = {
      personRole: {
        findFirst: vi.fn()
          .mockResolvedValueOnce(null)
          .mockResolvedValueOnce({ person: { names: "Dueño histórico" }, role: { name: "DUEÑO DE PRODUCTO" } }),
      },
    };
    const repository = new InitiativesRepository(prisma as never);

    const result = await (repository as any).resolveResponsibles(
      { productOwnerPersonRoleId: "inactive-owner-id" },
      "team-id",
      new Map([["inactive-owner-id", "PRODUCT_OWNER"]]),
    );

    expect(result.rows).toEqual([{ personRoleId: "inactive-owner-id", responsibilityType: "PRODUCT_OWNER" }]);
    expect(result.legacy.productOwner).toBe("Dueño histórico");
    expect(prisma.personRole.findFirst).toHaveBeenCalledTimes(2);
  });

  it("rechaza una asignación inactiva nueva", async () => {
    const prisma = { personRole: { findFirst: vi.fn().mockResolvedValue(null) } };
    const repository = new InitiativesRepository(prisma as never);

    await expect((repository as any).resolveResponsibles({ productOwnerPersonRoleId: "inactive-owner-id" }, "team-id")).rejects.toThrow("El responsable no corresponde al rol DUEÑO DE PRODUCTO");
  });

  it("permite Gestión interna sin objetivo ni resultado clave", async () => {
    const catalogValues=[
      {id:"cycle",code:"Q4",catalog:{code:"CICLO"}},
      {id:"focus",code:"INNOVACION",catalog:{code:"AREA_ENFOQUE"}},
      {id:"level",code:"PROGRAMA",catalog:{code:"NIVEL_OBJETIVO"}},
      {id:"internal",code:"GESTION_INTERNA",catalog:{code:"TIPO_INICIATIVA"}},
      {id:"execution",code:"OPERACIONES",catalog:{code:"AREA_EJECUCION_INICIATIVA"}},
    ];
    const prisma={
      catalogValue:{findMany:vi.fn().mockResolvedValue(catalogValues),findUnique:vi.fn(),findFirst:vi.fn().mockResolvedValue({code:"PROGRAMA"})},
      company:{count:vi.fn().mockResolvedValue(1)},
      team:{findUnique:vi.fn().mockResolvedValue({programId:"program-1",strategicType:"PROGRAMA"})},
      objective:{findUnique:vi.fn(),findFirst:vi.fn()},
      keyResult:{findFirst:vi.fn()},
    };
    const repository = new InitiativesRepository(prisma as never);

    const result=await (repository as any).validate({companyId:"company-1",year:2026,cycleId:"cycle",focusAreaId:"focus",levelId:"level",teamId:"team-1",typeId:"internal",executionAreaId:"execution",objectiveId:"",keyResultId:"legacy-key-result"});

    expect(result).toEqual(expect.objectContaining({isInternal:true,programId:"program-1",objectiveId:null,keyResultId:null}));
    expect(prisma.objective.findFirst).not.toHaveBeenCalled();
    expect(prisma.keyResult.findFirst).not.toHaveBeenCalled();
  });
});
