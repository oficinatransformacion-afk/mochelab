type CatalogValue = { id: string; code: string; name: string };

export type KeyResult = {
  id: string;
  sourceId: string;
  keyResult: string;
  baseline: number | null;
  target: number | null;
  actual: number | null;
  achievement: number | null;
  baselineDate: string | null;
  cutoffDate: string | null;
  cycle: CatalogValue;
  direction: CatalogValue;
  unit: CatalogValue | null;
  resultStatus: CatalogValue | null;
  recordStatus: CatalogValue;
};

type AccumulatedResult = Pick<KeyResult, "target" | "actual" | "achievement"> & {
  through: string;
  method: "sum" | "latest";
};
type GroupedResult = {
  key: string;
  title: string;
  unit: KeyResult["unit"];
  quarters: KeyResult[];
  accumulated: AccumulatedResult | null;
};

export type KeyResultDisplayItem = GroupedResult | { key: string; individual: KeyResult };

const quartersDescending = ["Q4", "Q3", "Q2", "Q1"];
const additiveUnits = new Set([
  "NUMERO", "UNIDAD", "INICIATIVA", "MILLAR", "MILES", "MILLONES", "USD", "MILES_USD", "MILLONES_USD",
  "TONELADA", "TONELADA_EXPORTADA", "GRAMO", "KILOGRAMO", "MILES_KILOGRAMOS", "MILLONES_KILOGRAMOS",
  "MILLONES_KG_MMPP", "MILLONES_KG_EXPORTADOS", "MILES_METROS_CUBICOS", "FCL",
]);
// These indicators report a value as of the quarter rather than an increment during it.
const useLatestValue = /\b(?:acumul\p{L}*|ytd|a la fecha|promedios?|tasas?|ratios?|porcentajes?|saldos?|stocks?)\b/iu;

function indicatorTitle(text: string) {
  const normalized = text.normalize("NFC").replace(/[\u200B\uFEFF]/g, "").trim();
  return normalized.replace(
    /^(?:(?:O|OBJ)\s*\d+\s*(?:[-–.:]\s*|(?=KR)))?(?:(?:ANUAL|Q[1-4])\s*[-–.:]\s*)?(?:#?\s*KR\s*#?\s*(?:[A-Z]+\s*)?\d+(?:\.\d+)*\s*[:.)–-]\s*)?/i,
    "",
  ).replace(/\s+/g, " ").trim() || normalized;
}

function groupingKey(result: KeyResult) {
  const title = indicatorTitle(result.keyResult).replace(/\.$/, "").toLocaleLowerCase("es");
  return JSON.stringify([title, result.unit?.id ?? null, result.direction.id]);
}

function calculateAchievement(target: number | null, actual: number, direction: string) {
  if (target === null || (direction !== "DIRECTO" && direction !== "INVERSO")) return null;
  const ratio = direction === "INVERSO" ? (actual === 0 ? 1 : target / actual)
    : target === 0 ? (actual === 0 ? 1 : 0) : actual / target;
  return Math.round(Math.max(0, Math.min(1, ratio)) * 10000) / 100;
}

function summarizeQuarters(title: string, quarters: KeyResult[]): AccumulatedResult | null {
  const reported = quarters.filter((result): result is KeyResult & { actual: number } => result.actual !== null);
  const latest = reported[0];
  if (!latest) return null;

  const through = latest.cycle.code;
  const direction = latest.direction.code;
  if (!latest.unit || !additiveUnits.has(latest.unit.code) || useLatestValue.test(title)) {
    const { actual, target, achievement } = latest;
    return { actual, target, achievement: achievement ?? calculateAchievement(target, actual, direction), through, method: "latest" };
  }

  const actual = reported.reduce((sum, result) => sum + result.actual, 0);
  const target = reported.every(result => result.target !== null)
    ? reported.reduce((sum, result) => sum + (result.target ?? 0), 0)
    : null;
  return { actual, target, achievement: calculateAchievement(target, actual, direction), through, method: "sum" };
}

export function displayKeyResults(results: KeyResult[], cycleFilter: string): KeyResultDisplayItem[] {
  const groups = new Map<string, KeyResult[]>();
  const individuals: KeyResultDisplayItem[] = [];
  for (const result of results) {
    if (!quartersDescending.includes(result.cycle.code)) {
      if (!cycleFilter || result.cycle.id === cycleFilter) individuals.push({ key: result.id, individual: result });
      continue;
    }
    const key = groupingKey(result);
    const group = groups.get(key);
    if (group) group.push(result);
    else groups.set(key, [result]);
  }

  const items: KeyResultDisplayItem[] = [];
  const rank = (result: KeyResult) => quartersDescending.indexOf(result.cycle.code);
  for (const [key, group] of groups) {
    const sorted = [...group].sort((a, b) => rank(a) - rank(b));
    const visible = sorted.filter(result => !cycleFilter || result.cycle.id === cycleFilter);
    if (!visible.length) continue;
    if (new Set(sorted.map(result => result.cycle.code)).size !== sorted.length) {
      items.push(...visible.map(result => ({ key: result.id, individual: result })));
      continue;
    }

    const { keyResult, unit } = sorted[0];
    const title = indicatorTitle(keyResult);
    items.push({ key, title, unit, quarters: visible, accumulated: summarizeQuarters(title, sorted) });
  }
  return [...items, ...individuals];
}
