import { readFile } from "node:fs/promises";
import { PrismaPg } from "@prisma/adapter-pg";
import { Prisma, PrismaClient } from "@prisma/client";
import { consolidateObjectives, type ObjectiveConsolidationGroup } from "../src/objectives/objective-consolidation";

async function main() {
  const [planPath, flag, ...extra] = process.argv.slice(2);
  if (!planPath || (flag && flag !== "--apply-local") || extra.length) {
    throw new Error("Uso: tsx scripts/consolidate-objectives-local.ts <plan.json> [--apply-local]");
  }
  const url = new URL(process.env.DATABASE_URL ?? "");
  if (!["localhost", "127.0.0.1", "[::1]"].includes(url.hostname) || url.pathname !== "/mochelab_local") {
    throw new Error("Este comando requiere exclusivamente la base local mochelab_local");
  }
  const groups: unknown = JSON.parse(await readFile(planPath, "utf8"));
  if (!Array.isArray(groups) || !groups.every((group: ObjectiveConsolidationGroup) =>
    group && typeof group.principal === "string" &&
    Array.isArray(group.redundant) && group.redundant.every(id => typeof id === "string"),
  )) {
    throw new Error("El plan debe incluir los campos principal y redundant con IDs de origen como texto");
  }
  const apply = flag === "--apply-local";
  const prisma = new PrismaClient({ adapter: new PrismaPg({ connectionString: url.href }) });
  try {
    const result = await prisma.$transaction(async tx => {
      const [connection] = await tx.$queryRaw<{ db: string }[]>`SELECT current_database() AS db`;
      if (connection?.db !== "mochelab_local") throw new Error("La conexión no corresponde a mochelab_local");
      return consolidateObjectives(tx, groups, apply);
    }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable, timeout: 60_000 });
    console.log(JSON.stringify({ database: "mochelab_local", mode: apply ? "apply" : "preview", groups: result }, null, 2));
  } finally {
    await prisma.$disconnect();
  }
}

main().catch(error => {
  console.error(error instanceof Error ? error.message : "No se pudo consolidar");
  process.exitCode = 1;
});
