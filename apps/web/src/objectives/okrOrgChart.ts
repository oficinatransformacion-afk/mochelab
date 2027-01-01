import type { KeyResult } from "./keyResultGroups";

export type OrgLabel = { id: string; name: string; code?: string };

const companyLabels: Record<string, string> = {
  DANPER_TRUJILLO_SAC: "Danper",
  DOMINUS_SAC: "Dominus",
  ALL_SEASON_FOODS: "ASF",
  EUROANDES: "Euroandes",
};

export const strategicCompanyLabel = (company: OrgLabel) => ({
  ...company,
  name: companyLabels[company.code ?? ""] ?? company.name,
});

export type OrgObjective = {
  id: string;
  sourceId: string;
  objective: string;
  level: { code: string };
  focusArea: OrgLabel;
  team: (OrgLabel & {
    strategicType: "NEGOCIO" | "PROGRAMA";
    company?: OrgLabel | null;
    unit?: { company: OrgLabel | null } | null;
  }) | null;
  business?: (OrgLabel & { company?: OrgLabel | null }) | null;
  program?: OrgLabel | null;
  keyResults: KeyResult[];
};

type ObjectiveGroup = { label: OrgLabel; objectives: OrgObjective[] };
type Branch = { company: OrgLabel; objectives: OrgObjective[] };

export const unlinked: OrgLabel = { id: "unlinked", name: "Sin empresa vinculada" };
export const corporate: OrgLabel = { id: "corporate", name: "Objetivos corporativos" };

const programFor = (item: OrgObjective) => item.team ?? item.program ?? { id: "no-program", name: "Sin programa vinculado" };
const businessFor = (item: OrgObjective) => item.business ?? item.team ?? { id: "no-business", name: "Sin negocio vinculado" };
const isBusiness = (item: OrgObjective) => item.level.code === "NEGOCIO" || item.team?.strategicType === "NEGOCIO";
const normalize = (value: string) => value.normalize("NFD").replace(/\p{Diacritic}/gu, "").toLocaleLowerCase("es");
const byName = (a: string, b: string) => a.localeCompare(b, "es", { numeric: true });

export function buildOrgChart(items: OrgObjective[], companies: OrgLabel[], search: string) {
  const keywords = normalize(search).trim().split(/\s+/).filter(Boolean);
  const matches = (fields: string[]) => {
    const text = normalize(fields.join(" "));
    return keywords.every(word => text.includes(word));
  };
  const branches = new Map<string, Branch>();
  for (const company of companies) branches.set(company.id, { company: strategicCompanyLabel(company), objectives: [] });
  const corporateItems: OrgObjective[] = [];

  for (const item of items) {
    const owner = item.team ? item.team.company : item.business?.company;
    const company = owner ? strategicCompanyLabel(owner) : unlinked;
    const principal = isBusiness(item) ? businessFor(item) : programFor(item);
    const scopeName = item.level.code === "CORPORATIVO" ? corporate.name : company.name;
    const context = [scopeName, owner?.name ?? "", principal.name, item.focusArea.name, item.sourceId, item.objective];
    if (!matches(context) && !item.keyResults.some(kr => matches([...context, kr.sourceId, kr.keyResult, kr.cycle.name]))) continue;

    if (item.level.code === "CORPORATIVO") {
      corporateItems.push(item);
      continue;
    }
    const branch = branches.get(company.id) ?? { company, objectives: [] };
    branch.objectives.push(item);
    branches.set(company.id, branch);
  }

  return {
    corporateItems,
    companies: [...branches.values()]
      .filter(branch => branch.objectives.length || matches([branch.company.name]))
      .sort((a, b) => Number(b.company.id === unlinked.id) - Number(a.company.id === unlinked.id)
        || byName(a.company.name, b.company.name)),
  };
}

function groupObjectives(items: OrgObjective[], labelFor: (item: OrgObjective) => OrgLabel): ObjectiveGroup[] {
  const groups = new Map<string, ObjectiveGroup>();
  for (const objective of items) {
    const label = labelFor(objective);
    const group = groups.get(label.id) ?? { label, objectives: [] };
    group.objectives.push(objective);
    groups.set(label.id, group);
  }
  return [...groups.values()].sort((a, b) => byName(a.label.name, b.label.name));
}

export function describeBranch(items: OrgObjective[]) {
  return {
    areas: groupObjectives(items.filter(item => !isBusiness(item)), item => item.focusArea)
      .map(area => ({ ...area, children: groupObjectives(area.objectives, programFor) })),
    businesses: groupObjectives(items.filter(isBusiness), businessFor)
      .map(business => ({ ...business, children: groupObjectives(business.objectives, item => item.focusArea) })),
  };
}
