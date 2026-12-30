import { BadRequestException, Body, ConflictException, Controller, Delete, Get, Headers, NotFoundException, Param, ParseUUIDPipe, Post, SetMetadata } from "@nestjs/common";
import { REQUIRED_PROFILE_KEY } from "../access/access.decorators";
import { AccessService } from "../access/access.service";
import { PrismaService } from "../database/prisma.service";

const kinds = ["assignments", "objectives", "key-results", "initiatives"] as const;
type Kind = typeof kinds[number];

@Controller("transaction-deletions")
@SetMetadata(REQUIRED_PROFILE_KEY, "SYSTEM")
export class TransactionsController {
  constructor(private readonly db: PrismaService, private readonly access: AccessService) {}

  private kind(value: string): Kind {
    const kind = kinds.find(item => item === value);
    if (!kind) throw new NotFoundException("Tipo de transacción desconocido");
    return kind;
  }

  @Get(":kind")
  async deleted(@Param("kind") input: string, @Headers("x-mochelab-demo-user-email") email?: string) {
    await this.access.getUserId("SYSTEM", email);
    const entity = this.kind(input);
    const events = await this.db.audit.findMany({
      where: { entity: `TRANSACTION:${entity}`, action: { in: ["DELETE", "RESTORE"] } },
      orderBy: [{ occurredAt: "desc" }, { id: "desc" }],
      distinct: ["recordId"],
    });
    return events.filter(event => event.action === "DELETE").map(event => ({ id: event.recordId, at: event.occurredAt, details: event.newValue }));
  }

  @Delete(":kind/:id")
  remove(@Param("kind") input: string, @Param("id", ParseUUIDPipe) id: string, @Body("reason") reason: unknown, @Headers("x-mochelab-demo-user-email") email?: string) {
    if (typeof reason !== "string" || !reason.trim() || reason.trim().length > 240) throw new BadRequestException("Indica un motivo de hasta 240 caracteres");
    return this.change(this.kind(input), id, reason.trim(), email);
  }

  @Post(":kind/:id/restore")
  restore(@Param("kind") input: string, @Param("id", ParseUUIDPipe) id: string, @Headers("x-mochelab-demo-user-email") email?: string) {
    return this.change(this.kind(input), id, null, email);
  }

  private async change(kind: Kind, id: string, reason: string | null, email?: string) {
    const userId = await this.access.getUserId("SYSTEM", email);
    const occurredAt = new Date();
    const deleting = reason !== null;
    const where = { id, deletedAt: deleting ? null : { not: null } };
    const data = { deletedAt: deleting ? occurredAt : null };
    return this.db.$transaction(async tx => {
      let name: string;
      let count: number;
      switch (kind) {
        case "assignments": {
          const row = await tx.personRole.findFirst({ where, include: { person: true, role: true, team: true, _count: { select: { courses: true, maturities: true, selfAssessments: true, communications: true, initiativeResponsibilities: { where: { initiative: { deletedAt: null } } } } } } });
          if (!row) throw new NotFoundException("Asignación no disponible");
          if (deleting && Object.values(row._count).some(Boolean)) throw new ConflictException("La asignación tiene cursos, evaluaciones, comunicaciones o iniciativas vinculadas");
          name = `${row.person.names} · ${row.role.name} · ${row.team.sourceId}`;
          ({ count } = await tx.personRole.updateMany({ where, data }));
          break;
        }
        case "objectives": {
          const row = await tx.objective.findFirst({ where: { ...where, isSystemPlaceholder: false }, include: { _count: { select: { children: { where: { deletedAt: null } }, alignedObjectives: { where: { deletedAt: null } }, keyResults: { where: { deletedAt: null } }, initiatives: { where: { deletedAt: null } } } } } });
          if (!row) throw new NotFoundException("Objetivo no disponible");
          if (deleting && Object.values(row._count).some(Boolean)) throw new ConflictException("El objetivo tiene objetivos, resultados clave o iniciativas vinculadas");
          if (!deleting && await tx.objective.count({ where: { id: { in: [row.parentId, row.corporateObjectiveId].filter((value): value is string => Boolean(value)) }, deletedAt: { not: null } } })) throw new ConflictException("Restaura primero el objetivo superior");
          name = row.objective;
          ({ count } = await tx.objective.updateMany({ where, data }));
          break;
        }
        case "key-results": {
          const row = await tx.keyResult.findFirst({ where, include: { objective: true, _count: { select: { progress: true, initiatives: { where: { deletedAt: null } } } } } });
          if (!row) throw new NotFoundException("Resultado clave no disponible");
          if (deleting && Object.values(row._count).some(Boolean)) throw new ConflictException("El resultado clave tiene avances o iniciativas vinculadas");
          if (!deleting && row.objective.deletedAt) throw new ConflictException("Restaura primero el objetivo");
          name = row.keyResult;
          ({ count } = await tx.keyResult.updateMany({ where, data }));
          break;
        }
        case "initiatives": {
          const row = await tx.initiative.findFirst({ where, include: { objectiveLink: true, keyResultLink: true, responsibilities: { include: { personRole: true } } } });
          if (!row) throw new NotFoundException("Iniciativa no disponible");
          if (!deleting && (row.objectiveLink.deletedAt || row.keyResultLink?.deletedAt || row.responsibilities.some(item => item.personRole.deletedAt))) throw new ConflictException("Restaura primero el objetivo, resultado clave o asignación vinculada");
          name = row.name;
          ({ count } = await tx.initiative.updateMany({ where, data }));
          break;
        }
      }
      if (count !== 1) throw new ConflictException("El registro cambió. Actualiza el listado e inténtalo de nuevo");
      await tx.audit.create({ data: { userId, occurredAt, action: deleting ? "DELETE" : "RESTORE", entity: `TRANSACTION:${kind}`, recordId: id, newValue: { name, reason }, result: "OK", origin: "WEB" } });
      return { id };
    }, { isolationLevel: "Serializable" });
  }
}
