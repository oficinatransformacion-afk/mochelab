type EvaluatedRole = "SPONSOR" | "FOCUS" | "EAD" | "PROGRAM" | "PRODUCT";
type ReviewRole = EvaluatedRole | "ATF";
type Team = { id: string; sourceId: string; name: string };

export type ReviewAssignment = {
  id: string; personId: string; roleId: string; teamId: string; standard: boolean;
  role: { name: string }; team: Team; person: { names: string; userId: string | null };
};

const roleNames: Record<ReviewRole, string> = {
  SPONSOR: "Sponsor", FOCUS: "Líder de área de enfoque", EAD: "Líder EAD",
  PROGRAM: "Dueño de programa", PRODUCT: "Dueño de producto", ATF: "ATF",
};

type Requirement = readonly ReviewRole[];
const programOrEad = ["PROGRAM", "EAD"] as const;
const rules: Record<EvaluatedRole, readonly Requirement[]> = {
  SPONSOR: [programOrEad],
  FOCUS: [["PROGRAM"]],
  EAD: [["SPONSOR"]],
  PROGRAM: [["FOCUS"], ["SPONSOR"]],
  PRODUCT: [programOrEad, ["ATF"]],
};

export function teamReviewRole(name: string): ReviewRole | null {
  const normalized = name.normalize("NFD").replace(/[\u0300-\u036f]/g, "").trim().replace(/\s+/g, " ").toUpperCase();
  switch (normalized) {
    case "SPONSOR": return "SPONSOR";
    case "LIDER AE":
    case "LIDER DE AREA DE ENFOQUE":
    case "LIDER DE ENFOQUE": return "FOCUS";
    case "LIDER EAD":
    case "LIDER DE EAD": return "EAD";
    case "DUENO DE PROGRAMA": return "PROGRAM";
    case "DUENO DE PRODUCTO": return "PRODUCT";
    case "ATF": return "ATF";
    default: return null;
  }
}

export function usesTeamReviewRules(name: string) {
  const role = teamReviewRole(name);
  return role !== null && role !== "ATF";
}

export type ReviewerTeam = { teamId: string; team: string; role: string };
type Reviewer = { reviewerId: string; reviewerName: string; teams: ReviewerTeam[] };
export type PlannedTeamCase = {
  personId: string; person: string; roleId: string; role: string; assignmentIds: string[];
  teams: Team[]; reviewers: Reviewer[]; issues: Array<{ team: string; reason: string }>;
};

export function planTeamReviews(assignments: ReviewAssignment[], configuredRoles: ReadonlySet<string>): PlannedTeamCase[] {
  const byTeam = new Map<string, ReviewAssignment[]>();
  const byPersonRole = new Map<string, ReviewAssignment[]>();
  for (const assignment of assignments) {
    const team = byTeam.get(assignment.teamId) ?? [];
    team.push(assignment);
    byTeam.set(assignment.teamId, team);
    if (assignment.standard && configuredRoles.has(assignment.roleId) && usesTeamReviewRules(assignment.role.name)) {
      const key = `${assignment.personId}:${assignment.roleId}`;
      const group = byPersonRole.get(key) ?? [];
      group.push(assignment);
      byPersonRole.set(key, group);
    }
  }

  return [...byPersonRole.values()].map(group => {
    const subject = group[0];
    const rule = rules[teamReviewRole(subject.role.name) as EvaluatedRole];
    const reviewers = new Map<string, Reviewer>();
    const issues: PlannedTeamCase["issues"] = [];
    for (const assignment of group) {
      const team = `${assignment.team.sourceId} · ${assignment.team.name}`;
      const representatives: Array<{ candidate: ReviewAssignment; role: ReviewRole }> = [];
      for (const requirement of rule) {
        const label = requirement.map(role => roleNames[role]).join(" o ");
        const eligible = (byTeam.get(assignment.teamId) ?? []).filter(member => {
          const role = teamReviewRole(member.role.name);
          return role !== null && requirement.includes(role);
        });
        if (eligible.length !== 1) {
          issues.push({ team, reason: eligible.length ? `Hay más de una asignación para ${label}` : `Falta ${label}` });
          continue;
        }
        const candidate = eligible[0];
        if (candidate.personId === subject.personId || !candidate.person.userId) {
          issues.push({ team, reason: candidate.personId === subject.personId
            ? `${label} coincide con la persona evaluada`
            : `${candidate.person.names} (${label}) no tiene una cuenta activa de Participante vinculada` });
          continue;
        }
        representatives.push({ candidate, role: teamReviewRole(candidate.role.name)! });
      }
      if (new Set(representatives.map(item => item.candidate.personId)).size !== representatives.length) {
        issues.push({ team, reason: "Los dos roles evaluadores deben corresponder a personas distintas" });
        continue;
      }
      for (const { candidate, role } of representatives) {
        const reviewerId = candidate.person.userId!;
        const reviewer = reviewers.get(reviewerId) ?? { reviewerId, reviewerName: candidate.person.names, teams: [] };
        reviewer.teams.push({ teamId: assignment.teamId, team, role: roleNames[role] });
        reviewers.set(reviewerId, reviewer);
      }
    }
    return {
      personId: subject.personId, person: subject.person.names, roleId: subject.roleId, role: subject.role.name,
      assignmentIds: group.map(item => item.id), teams: group.map(item => item.team), reviewers: [...reviewers.values()], issues,
    };
  }).sort((a,b) => a.role.localeCompare(b.role,"es") || a.person.localeCompare(b.person,"es"));
}
