import { BadRequestException, Injectable, NotFoundException } from "@nestjs/common";
import { Prisma } from "@prisma/client";
import { PrismaService } from "../database/prisma.service";

type Input = Record<string, unknown>;
const quarterRank: Readonly<Record<string, number | undefined>> = {
  Q1: 1,
  Q2: 2,
  Q3: 3,
  Q4: 4,
};

@Injectable()
export class AnnualObjectivesRepository {
  constructor(private readonly prisma: PrismaService) {}

  importTransaction<T>(run: (transaction: Prisma.TransactionClient) => Promise<T>) {
    return this.prisma.$transaction(run, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable, timeout: 30000 });
  }

  private text(input: Input, key: string, required = true) {
    const value = typeof input[key] === "string" ? String(input[key]).trim() : "";
    if (required && !value) throw new BadRequestException(`${key} es obligatorio`);
    return value || null;
  }
  private number(input: Input, key: string, required = false) {
    const raw = input[key];
    if (raw === "" || raw === null || raw === undefined) {
      if (required) throw new BadRequestException(`${key} es obligatorio`);
      return null;
    }
    const value = Number(raw);
    if (!Number.isFinite(value)) throw new BadRequestException(`${key} debe ser numérico`);
    return value;
  }
  private date(input: Input, key: string) {
    const raw = this.text(input, key, false);
    if (!raw) return null;
    const value = new Date(`${raw}T00:00:00.000Z`);
    if (Number.isNaN(value.getTime())) throw new BadRequestException(`${key} no es una fecha válida`);
    return value;
  }
  private snapshot(value: unknown) {
    return JSON.parse(JSON.stringify(value, (_, item) => typeof item === "bigint" ? item.toString() : item)) as Prisma.InputJsonValue;
  }
  private async catalog(catalog: string, code: string, db: Prisma.TransactionClient = this.prisma) {
    const value = await db.catalogValue.findFirst({ where: { code, active: true, catalog: { code: catalog, active: true } } });
    if (!value) throw new BadRequestException(`No se encontró ${catalog}:${code}`);
    return value;
  }
  private async level(levelId: string, allowHistoricalEquipo = false, db: Prisma.TransactionClient = this.prisma) {
    const value = await db.catalogValue.findFirst({ where: { id: levelId, active: true, catalog: { code: "NIVEL_OBJETIVO" } } });
    const allowed = allowHistoricalEquipo ? ["CORPORATIVO", "NEGOCIO", "PROGRAMA", "EQUIPO"] : ["CORPORATIVO", "NEGOCIO", "PROGRAMA"];
    if (!value || !allowed.includes(value.code)) throw new BadRequestException("El nivel debe ser Corporativo, Negocio o Programa");
    return value;
  }
  private scopeWhere(teamIds: string[] | null): Pick<Prisma.ObjectiveWhereInput, "teamId"> {
    return teamIds === null ? {} : { teamId: { in: teamIds } };
  }
  private async validateObjective(input: Input, isAdmin: boolean, allowHistoricalEquipo = false, db: Prisma.TransactionClient = this.prisma) {
    const year = this.number(input, "year", true)!;
    if (!Number.isInteger(year) || year < 2000 || year > 2100) throw new BadRequestException("Año inválido");
    const levelId = this.text(input, "levelId")!;
    const level = await this.level(levelId, allowHistoricalEquipo, db);
    const teamId = this.text(input, "teamId", false);
    const focusAreaId = this.text(input, "focusAreaId")!;
    const requestedCorporateId = this.text(input, "corporateObjectiveId", false);
    const corporateObjectiveId = level.code === "NEGOCIO" ? null : requestedCorporateId;
    if (level.code === "CORPORATIVO") {
      if (!isAdmin) throw new BadRequestException("Solo un administrador puede crear o editar objetivos corporativos");
      if (teamId || corporateObjectiveId) throw new BadRequestException("Un objetivo corporativo no debe tener Negocio, Programa ni Objetivo Corporativo");
    }
    if (level.code === "EQUIPO") {
      if (teamId || corporateObjectiveId) throw new BadRequestException("Un objetivo histórico de nivel Equipo pendiente de clasificación debe permanecer sin equipo");
      return { year, level, levelId, teamId, corporateObjectiveId };
    }
    if (level.code !== "CORPORATIVO") {
      if (!teamId) throw new BadRequestException(`Un objetivo de ${level.name} requiere seleccionar un ${level.name}`);
      const team = await db.team.findUnique({ where: { id: teamId }, select: { strategicType: true } });
      if (!team || team.strategicType !== level.code) throw new BadRequestException(`El equipo seleccionado debe estar clasificado como ${level.name}`);
    }
    if (level.code === "PROGRAMA") {
      if (!corporateObjectiveId) throw new BadRequestException("Objetivo Corporativo es obligatorio");
      const parent = await db.objective.findFirst({ where: { id: corporateObjectiveId, year, focusAreaId, level: { code: "CORPORATIVO" }, recordStatus: { code: "ACTIVO" }, deletedAt: null, isSystemPlaceholder: false, consolidatedIntoId: null } });
      if (!parent) throw new BadRequestException("El Objetivo Corporativo debe estar activo y pertenecer al mismo año y área de enfoque");
    }
    return { year, level, levelId, teamId, corporateObjectiveId };
  }

  async options(teamIds: string[] | null = null, db: Prisma.TransactionClient = this.prisma) {
    const [values, teams, corporateObjectives, companies] = await Promise.all([
      db.catalogValue.findMany({ where: { active: true, catalog: { code: { in: ["NIVEL_OBJETIVO", "AREA_ENFOQUE", "CICLO", "DIRECCION_INDICADOR", "TIPO_OBJETIVO", "UNIDAD_KR", "ESTADO_RESULTADO_CLAVE", "ESTADO_REGISTRO_OBJETIVO"] } } }, orderBy: [{ catalog: { code: "asc" } }, { sortOrder: "asc" }, { name: "asc" }], select: { id: true, code: true, name: true, catalog: { select: { code: true } } } }),
      db.team.findMany({ where: { status: { code: "ACTIVO" }, id: teamIds === null ? undefined : { in: teamIds } }, orderBy: { sourceId: "asc" }, select: { id: true, sourceId: true, name: true, strategicType: true, company: { select: { id: true, code: true, name: true } }, unit: { select: { name: true } } } }),
      db.objective.findMany({ where: { deletedAt: null, isSystemPlaceholder: false, consolidatedIntoId: null, level: { code: "CORPORATIVO" }, recordStatus: { code: "ACTIVO" } }, orderBy: [{ year: "desc" }, { sourceId: "desc" }], select: { id: true, sourceId: true, year: true, objective: true, focusAreaId: true } }),
      db.company.findMany({ where: { active: true, teams: { some: { status: { code: "ACTIVO" }, id: teamIds === null ? undefined : { in: teamIds } } } }, orderBy: { name: "asc" }, select: { id: true, code: true, name: true } }),
    ]);
    const catalogs = Object.fromEntries(["NIVEL_OBJETIVO", "AREA_ENFOQUE", "CICLO", "DIRECCION_INDICADOR", "TIPO_OBJETIVO", "UNIDAD_KR", "ESTADO_RESULTADO_CLAVE", "ESTADO_REGISTRO_OBJETIVO"].map(code => [code, values.filter(value => value.catalog.code === code).map(({ catalog: _, ...value }) => value)]));
    return { catalogs, teams, companies, corporateObjectives: corporateObjectives.map(item => ({ ...item, sourceId: String(item.sourceId) })) };
  }

  async list(years: number[] = [], search = "", teamIds: string[] | null = null, db: Prisma.TransactionClient = this.prisma) {
    const where: Prisma.ObjectiveWhereInput = { deletedAt: null, isSystemPlaceholder: false, consolidatedIntoId: null, year: years.length ? { in: years } : undefined, ...this.scopeWhere(teamIds), OR: search.trim() ? [{ objective: { contains: search.trim(), mode: "insensitive" } }, { keyResults: { some: { keyResult: { contains: search.trim(), mode: "insensitive" } } } }] : undefined };
    const company = { select: { id: true, code: true, name: true } };
    const rows = await db.objective.findMany({
      where,
      orderBy: [{ year: "desc" }, { sourceId: "desc" }],
      include: {
        level: true,
        team: { select: { id: true, sourceId: true, name: true, strategicType: true, company, unit: { select: { company } } } },
        business: { include: { company } },
        program: true,
        focusArea: true,
        type: true,
        recordStatus: true,
        corporateObjective: { select: { id: true, sourceId: true, objective: true } },
        keyResults: {
          where: { deletedAt: null },
          include: { cycle: true, direction: true, unit: true, resultStatus: true, recordStatus: true },
          orderBy: [{ cycle: { sortOrder: "asc" } }, { sourceId: "asc" }],
        },
        _count: { select: { initiatives: { where: { deletedAt: null } }, keyResults: { where: { deletedAt: null } } } },
      },
    });
    return rows.map(row => ({
      ...row,
      sourceId: String(row.sourceId),
      corporateObjective: row.corporateObjective ? { ...row.corporateObjective, sourceId: String(row.corporateObjective.sourceId) } : null,
      keyResults: row.keyResults
        .toSorted((a, b) => (quarterRank[b.cycle.code] ?? 0) - (quarterRank[a.cycle.code] ?? 0))
        .map(kr => ({
          ...kr,
          sourceId: String(kr.sourceId),
          baseline: kr.baseline === null ? null : Number(kr.baseline),
          target: kr.target === null ? null : Number(kr.target),
          actual: kr.actual === null ? null : Number(kr.actual),
          achievement: kr.achievement === null ? null : Number(kr.achievement),
        })),
    }));
  }

  async create(input: Input, teamIds: string[] | null, userId: string | undefined, isAdmin: boolean, transaction?: Prisma.TransactionClient) {
    const db = transaction ?? this.prisma;
    const validated = await this.validateObjective(input, isAdmin, false, db);
    if (teamIds !== null && (!validated.teamId || !teamIds.includes(validated.teamId))) throw new BadRequestException("El equipo no está permitido para esta cuenta");
    const objective = this.text(input, "objective")!;
    const focusAreaId = this.text(input, "focusAreaId")!;
    const typeId = this.text(input, "typeId")!;
    const recordStatusId = this.text(input, "recordStatusId")!;
    const [annualCycle, direct] = await Promise.all([this.catalog("CICLO", "ANUAL", db), this.catalog("DIRECCION_INDICADOR", "DIRECTO", db)]);
    const write = async (tx: Prisma.TransactionClient) => {
      const maximum = await tx.objective.aggregate({ _max: { sourceId: true } });
      const row = await tx.objective.create({ data: { sourceId: (maximum._max.sourceId ?? 0n) + 1n, year: validated.year, levelId: validated.levelId, teamId: validated.teamId, corporateObjectiveId: validated.corporateObjectiveId, parentId: validated.corporateObjectiveId, focusAreaId, objective, typeId, recordStatusId, cycleId: annualCycle.id, keyResult: "Gestionado en resultados clave", directionId: direct.id }, include: { level: true, team: true, focusArea: true, type: true, recordStatus: true } });
      await tx.audit.create({ data: { occurredAt: new Date(), userId, action: "CREATE", entity: "ANNUAL_OBJECTIVE", recordId: row.id, newValue: this.snapshot(row), result: "OK", origin: "WEB" } });
      return { ...row, sourceId: String(row.sourceId) };
    };
    return transaction ? write(transaction) : this.prisma.$transaction(write, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable });
  }

  async update(id: string, input: Input, teamIds: string[] | null, userId: string | undefined, isAdmin: boolean) {
    const current = await this.prisma.objective.findUnique({ where: { id, deletedAt: null, ...this.scopeWhere(teamIds) } });
    if (!current || current.isSystemPlaceholder || current.consolidatedIntoId) throw new NotFoundException("No se encontró el objetivo anual");
    const merged: Input = { year: input.year ?? current.year, levelId: input.levelId ?? current.levelId, focusAreaId: input.focusAreaId === undefined ? current.focusAreaId : input.focusAreaId, teamId: input.teamId === undefined ? current.teamId : input.teamId, corporateObjectiveId: input.corporateObjectiveId === undefined ? current.corporateObjectiveId : input.corporateObjectiveId };
    const currentLevel = await this.prisma.catalogValue.findUnique({ where: { id: current.levelId }, select: { code: true } });
    const requestedLevelId = String(merged.levelId ?? "");
    const validated = await this.validateObjective(merged, isAdmin, currentLevel?.code === "EQUIPO" && requestedLevelId === current.levelId);
    if (teamIds !== null && (!validated.teamId || !teamIds.includes(validated.teamId))) throw new BadRequestException("El equipo no está permitido para esta cuenta");
    const data: Prisma.ObjectiveUpdateInput = { year: validated.year, level: { connect: { id: validated.levelId } }, team: validated.teamId ? { connect: { id: validated.teamId } } : { disconnect: true }, business: { disconnect: true }, program: { disconnect: true }, corporateObjective: validated.corporateObjectiveId ? { connect: { id: validated.corporateObjectiveId } } : { disconnect: true }, parent: validated.corporateObjectiveId ? { connect: { id: validated.corporateObjectiveId } } : { disconnect: true } };
    if (validated.level.code === "NEGOCIO" && current.parentId && current.parentId !== current.corporateObjectiveId) {
      const legacyParent = await this.prisma.objective.findUnique({ where: { id: current.parentId }, select: { level: { select: { code: true } } } });
      if (legacyParent?.level.code !== "CORPORATIVO") delete data.parent;
    }
    if (input.objective !== undefined) data.objective = this.text(input, "objective")!;
    if (input.focusAreaId !== undefined) data.focusArea = { connect: { id: this.text(input, "focusAreaId")! } };
    if (input.typeId !== undefined) data.type = { connect: { id: this.text(input, "typeId")! } };
    if (input.recordStatusId !== undefined) data.recordStatus = { connect: { id: this.text(input, "recordStatusId")! } };
    return this.prisma.$transaction(async tx => { const row = await tx.objective.update({ where: { id, deletedAt: null, consolidatedIntoId: null, ...this.scopeWhere(teamIds) }, data }); await tx.audit.create({ data: { occurredAt: new Date(), userId, action: "UPDATE", entity: "ANNUAL_OBJECTIVE", recordId: id, oldValue: this.snapshot(current), newValue: this.snapshot(row), result: "OK", origin: "WEB" } }); return { ...row, sourceId: String(row.sourceId) }; });
  }

  private async keyResultData(input: Input, current?: { directionId: string; target: Prisma.Decimal | null; actual: Prisma.Decimal | null }, db: Prisma.TransactionClient = this.prisma) {
    const directionId = this.text(input, "directionId", false) ?? current?.directionId;
    if (!directionId) throw new BadRequestException("directionId es obligatorio");
    const target = input.target === undefined ? current?.target ?? null : this.number(input, "target");
    const actual = input.actual === undefined ? current?.actual ?? null : this.number(input, "actual");
    let achievement: number | null = null;
    if (target !== null && actual !== null) { const direction = await db.catalogValue.findUnique({ where: { id: directionId } }); const goal = Number(target), executed = Number(actual); achievement = direction?.code === "INVERSO" ? (executed === 0 ? 100 : goal / executed * 100) : (goal === 0 ? (executed === 0 ? 100 : 0) : executed / goal * 100); achievement = Math.round(Math.max(0, Math.min(100, achievement)) * 100) / 100; }
    return { directionId, target, actual, achievement };
  }

  async createKeyResult(objectiveId: string, input: Input, userId?: string, teamIds: string[] | null = null, transaction?: Prisma.TransactionClient) {
    const db = transaction ?? this.prisma;
    const objective = await db.objective.findFirst({ where: { id: objectiveId, deletedAt: null, isSystemPlaceholder: false, consolidatedIntoId: null, ...this.scopeWhere(teamIds) } });
    if (!objective) throw new NotFoundException("No se encontró el objetivo anual");
    const calculated = await this.keyResultData(input, undefined, db);
    const cycleId = this.text(input, "cycleId")!, keyResult = this.text(input, "keyResult")!, recordStatusId = this.text(input, "recordStatusId")!;
    const write = async (tx: Prisma.TransactionClient) => { const maximum = await tx.keyResult.aggregate({ _max: { sourceId: true } }); const row = await tx.keyResult.create({ data: { sourceId: (maximum._max.sourceId ?? 0n) + 1n, objectiveId, cycleId, keyResult, directionId: calculated.directionId, unitId: this.text(input, "unitId", false), baseline: this.number(input, "baseline"), baselineDate: this.date(input, "baselineDate"), target: calculated.target, actual: calculated.actual, cutoffDate: this.date(input, "cutoffDate"), resultStatusId: this.text(input, "resultStatusId", false), recordStatusId, achievement: calculated.achievement } }); await tx.audit.create({ data: { occurredAt: new Date(), userId, action: "CREATE", entity: "KEY_RESULT", recordId: row.id, newValue: this.snapshot(row), result: "OK", origin: "WEB" } }); return { ...row, sourceId: String(row.sourceId) }; };
    return transaction ? write(transaction) : this.prisma.$transaction(write, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable });
  }

  async updateKeyResult(id: string, input: Input, userId?: string, teamIds: string[] | null = null, transaction?: Prisma.TransactionClient) {
    const db = transaction ?? this.prisma;
    const current = await db.keyResult.findUnique({ where: { id, deletedAt: null, objective: { deletedAt: null, isSystemPlaceholder: false, ...this.scopeWhere(teamIds) } } });
    if (!current) throw new NotFoundException("No se encontró el resultado clave");
    const calculated = await this.keyResultData(input, current, db);
    const data: Prisma.KeyResultUpdateInput = { direction: { connect: { id: calculated.directionId } }, target: calculated.target, actual: calculated.actual, achievement: calculated.achievement };
    if (input.cycleId !== undefined) data.cycle = { connect: { id: this.text(input, "cycleId")! } };
    if (input.keyResult !== undefined) data.keyResult = this.text(input, "keyResult")!;
    if (input.unitId !== undefined) data.unit = this.text(input, "unitId", false) ? { connect: { id: this.text(input, "unitId")! } } : { disconnect: true };
    for (const key of ["baseline", "baselineDate", "cutoffDate"] as const) if (input[key] !== undefined) (data as any)[key] = key === "baseline" ? this.number(input, key) : this.date(input, key);
    if (input.resultStatusId !== undefined) data.resultStatus = this.text(input, "resultStatusId", false) ? { connect: { id: this.text(input, "resultStatusId")! } } : { disconnect: true };
    if (input.recordStatusId !== undefined) data.recordStatus = { connect: { id: this.text(input, "recordStatusId")! } };
    const write = async (tx: Prisma.TransactionClient) => { const row = await tx.keyResult.update({ where: { id }, data }); await tx.audit.create({ data: { occurredAt: new Date(), userId, action: "UPDATE", entity: "KEY_RESULT", recordId: id, oldValue: this.snapshot(current), newValue: this.snapshot(row), result: "OK", origin: "WEB" } }); return { ...row, sourceId: String(row.sourceId) }; };
    return transaction ? write(transaction) : this.prisma.$transaction(write);
  }
}
