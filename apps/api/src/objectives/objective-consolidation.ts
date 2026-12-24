import { Prisma } from "@prisma/client";

export interface ObjectiveConsolidationGroup {
  principal: string;
  redundant: string[];
  approvedTypes?: Record<string, string>;
  approvedHierarchy?: {
    original: Record<string, { parent: string | null; corporate: string | null }>;
    corporate: string | null;
  };
  expectedKeyResultIds?: string[];
  expectedInitiativeIds?: string[];
  expectedInitiativeCount?: number;
}

const normalizeTitle = (title: string) =>
  title.normalize("NFC").trim().replace(/\s+/g, " ").toLocaleLowerCase("es");

export async function consolidateObjectives(
  tx: Prisma.TransactionClient,
  groups: ObjectiveConsolidationGroup[],
  apply = false,
) {
  const requestedIds = groups.flatMap(group => [group.principal, ...group.redundant]);
  if (
    !groups.length || groups.some(group => !group.redundant.length) ||
    requestedIds.some(id => !/^[1-9]\d*$/.test(id)) ||
    new Set(requestedIds).size !== requestedIds.length
  ) {
    throw new Error("El plan debe tener IDs positivos y cada objetivo debe aparecer en un solo grupo");
  }

  const result = [];
  for (const group of groups) {
    const records = await tx.objective.findMany({
      where: { sourceId: { in: [group.principal, ...group.redundant].map(id => BigInt(id)) } },
      include: {
        level: { select: { code: true } },
        type: { select: { name: true } },
        parent: { select: { sourceId: true, level: { select: { code: true } } } },
        corporateObjective: { select: { sourceId: true, level: { select: { code: true } } } },
        team: { select: { strategicType: true } },
        keyResults: { orderBy: { sourceId: "asc" }, select: { id: true, sourceId: true, objectiveId: true } },
      },
    });
    const principal = records.find(row => String(row.sourceId) === group.principal);
    if (!principal || records.length !== group.redundant.length + 1) {
      throw new Error(`Grupo #${group.principal}: faltan registros en la base destino`);
    }
    const hierarchy = group.approvedHierarchy;
    const context = (row: typeof principal) => JSON.stringify([
      row.year, row.teamId, row.levelId, row.focusAreaId, normalizeTitle(row.objective),
      row.recordStatusId, row.businessId, row.programId,
      ...(hierarchy ? [] : [row.parentId, row.corporateObjectiveId]),
    ]);
    if (
      !principal.team || principal.team.strategicType !== principal.level.code ||
      !["NEGOCIO", "PROGRAMA"].includes(principal.level.code) ||
      (principal.level.code === "PROGRAMA" && !hierarchy && !principal.corporateObjectiveId) ||
      records.some(row => row.isSystemPlaceholder || row.consolidatedIntoId || context(row) !== context(principal))
    ) {
      throw new Error(`Grupo #${group.principal}: contexto distinto, objetivo protegido o registro ya consolidado`);
    }
    let finalCorporateId: string | null = null;
    if (hierarchy) {
      const sourceId = (link: { sourceId: bigint } | null) => link ? String(link.sourceId) : null;
      if (
        Object.keys(hierarchy.original).length !== records.length ||
        records.some(row => {
          const expected = hierarchy.original[String(row.sourceId)];
          return !expected || expected.parent !== sourceId(row.parent) ||
            expected.corporate !== sourceId(row.corporateObjective) ||
            (row.parent && row.parent.level.code !== "CORPORATIVO") ||
            (row.corporateObjective && row.corporateObjective.level.code !== "CORPORATIVO");
        })
      ) {
        throw new Error(`Grupo #${group.principal}: los vínculos actuales no coinciden con los aprobados`);
      }
      if (principal.level.code === "NEGOCIO" && hierarchy.corporate !== null) {
        throw new Error(`Grupo #${group.principal}: Negocio debe quedar sin corporativo`);
      }
      if (principal.level.code === "PROGRAMA") {
        if (!hierarchy.corporate || !/^[1-9]\d*$/.test(hierarchy.corporate) ||
          !records.some(row => sourceId(row.corporateObjective) === hierarchy.corporate)) {
          throw new Error(`Grupo #${group.principal}: el corporativo debe existir en los vínculos aprobados`);
        }
        const corporate = await tx.objective.findFirst({
          where: {
            sourceId: BigInt(hierarchy.corporate), year: principal.year, focusAreaId: principal.focusAreaId,
            level: { code: "CORPORATIVO" }, recordStatus: { code: "ACTIVO" },
            isSystemPlaceholder: false, consolidatedIntoId: null,
          },
          select: { id: true },
        });
        if (!corporate) throw new Error(`Grupo #${group.principal}: corporativo no vigente para el año y área`);
        finalCorporateId = corporate.id;
      }
    }
    const approvedTypes = group.approvedTypes;
    if (approvedTypes) {
      if (
        Object.keys(approvedTypes).length !== records.length ||
        records.some(row => approvedTypes[String(row.sourceId)] !== row.type.name)
      ) {
        throw new Error(`Grupo #${group.principal}: los tipos actuales no coinciden con los aprobados`);
      }
    } else if (records.some(row => row.typeId !== principal.typeId)) {
      throw new Error(`Grupo #${group.principal}: hay tipos distintos sin aprobación explícita`);
    }
    const redundant = records.filter(row => row.id !== principal.id);
    const redundantIds = redundant.map(row => row.id);
    if (records.some(row => !row.keyResults.length)) {
      throw new Error(`Grupo #${group.principal}: hay objetivos sin resultados clave`);
    }
    const keyResults = redundant.flatMap(row => row.keyResults);
    const keyResultIds = keyResults.map(kr => kr.id);
    const dependentObjectives = await tx.objective.count({
      where: { consolidatedIntoId: null, OR: [
        { parentId: { in: redundantIds } }, { corporateObjectiveId: { in: redundantIds } },
      ] },
    });
    const initiatives = await tx.initiative.findMany({
      where: { OR: [{ objectiveId: { in: redundantIds } }, { keyResultId: { in: keyResultIds } }] },
      select: {
        id: true, sourceId: true, objectiveId: true, keyResultId: true,
        keyResultLink: { select: { objectiveId: true } },
      },
      orderBy: { sourceId: "asc" },
    });
    if (dependentObjectives || initiatives.some(row =>
      row.keyResultLink && row.objectiveId !== row.keyResultLink.objectiveId,
    )) {
      throw new Error(`Grupo #${group.principal}: hay referencias que necesitan revisión manual`);
    }

    const detail = {
      principal: group.principal,
      redundant: group.redundant,
      keyResults: keyResults.map(row => String(row.sourceId)),
      initiatives: initiatives.map(row => String(row.sourceId)),
      ...(hierarchy ? { corporate: hierarchy.corporate } : {}),
    };
    const sameIds = (expected: string[], actual: string[]) =>
      expected.length === actual.length && new Set(expected).size === expected.length &&
      actual.every(id => expected.includes(id));
    if (
      (group.expectedKeyResultIds && !sameIds(group.expectedKeyResultIds, detail.keyResults)) ||
      (group.expectedInitiativeIds && !sameIds(group.expectedInitiativeIds, detail.initiatives)) ||
      (group.expectedInitiativeCount !== undefined && group.expectedInitiativeCount !== detail.initiatives.length)
    ) {
      throw new Error(`Grupo #${group.principal}: las referencias cambian con respecto al plan aprobado`);
    }
    if (apply) {
      await tx.keyResult.updateMany({ where: { id: { in: keyResultIds } }, data: { objectiveId: principal.id } });
      await tx.initiative.updateMany({
        where: { objectiveId: { in: redundantIds } },
        data: { objectiveId: principal.id },
      });
      await tx.objective.updateMany({
        where: { id: { in: redundantIds } },
        data: { consolidatedIntoId: principal.id },
      });
      if (hierarchy && (principal.parentId !== finalCorporateId || principal.corporateObjectiveId !== finalCorporateId)) {
        await tx.objective.update({
          where: { id: principal.id },
          data: { parentId: finalCorporateId, corporateObjectiveId: finalCorporateId },
        });
      }
      await tx.audit.create({ data: {
        occurredAt: new Date(),
        action: "CONSOLIDATE",
        entity: "ANNUAL_OBJECTIVE",
        recordId: principal.id,
        oldValue: {
          redundant: redundant.map(row => ({ id: row.id, sourceId: String(row.sourceId) })),
          approvedTypes: approvedTypes ?? undefined,
          hierarchy: hierarchy?.original,
          keyResults: keyResults.map(({ id, objectiveId }) => ({ id, objectiveId })),
          initiatives: initiatives.map(({ id, objectiveId, keyResultId }) => ({ id, objectiveId, keyResultId })),
        },
        newValue: detail,
        result: "OK",
        origin: "OBJECTIVE_CONSOLIDATION",
      } });
    }
    result.push(detail);
  }
  return result;
}
