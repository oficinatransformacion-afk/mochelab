import { describe, expect, it } from "vitest";
import { planTeamReviews, type ReviewAssignment } from "./team-review-rules";

function assignment(personId: string, roleName: string, teamId: string): ReviewAssignment {
  return {
    id: `${personId}-${roleName}-${teamId}`, personId, roleId: roleName, teamId, standard: true,
    person: { names: personId, userId: `user-${personId}` },
    role: { name: roleName }, team: { id: teamId, sourceId: teamId, name: `Equipo ${teamId}` },
  };
}

const roster = [
  assignment("Sponsor", "SPONSOR", "A"), assignment("Sponsor", "SPONSOR", "B"),
  assignment("Programa", "DUEÑO DE PROGRAMA", "A"), assignment("EAD", "LIDER EAD", "B"),
  assignment("Enfoque", "LIDER AE", "A"), assignment("Producto", "DUEÑO DE PRODUCTO", "A"),
  assignment("ATF", "ATF", "A"),
];

describe("matriz de evaluación por equipo", () => {
  it("aplica los cinco roles y mantiene al ATF fuera como evaluado", () => {
    const cases = planTeamReviews(roster, new Set(roster.map(item => item.roleId)));
    const names = (person: string) => cases.find(item => item.person === person)?.reviewers.map(row => row.reviewerName).sort();
    expect(names("Sponsor")).toEqual(["EAD", "Programa"]);
    expect(names("Enfoque")).toEqual(["Programa"]);
    expect(names("EAD")).toEqual(["Sponsor"]);
    expect(names("Programa")).toEqual(["Enfoque", "Sponsor"]);
    expect(names("Producto")).toEqual(["ATF", "Programa"]);
    expect(names("ATF")).toBeUndefined();
    expect(cases).toHaveLength(5);
    expect(cases.every(item => item.issues.length === 0)).toBe(true);
  });

  it("consolida en un solo evaluador a la misma persona en dos equipos", () => {
    const cases = planTeamReviews([
      ...roster, assignment("Producto", "DUEÑO DE PRODUCTO", "B"), assignment("ATF", "ATF", "B"),
    ], new Set(["DUEÑO DE PRODUCTO"]));
    expect(cases).toHaveLength(1);
    expect(cases[0].reviewers).toHaveLength(3);
    expect(cases[0].reviewers.find(row => row.reviewerName === "ATF")?.teams.map(row => row.teamId)).toEqual(["A","B"]);
  });

  it("marca roles ambiguos, faltantes y personas sin cuenta", () => {
    const assignments = [
      ...roster.filter(item => item.personId !== "EAD"),
      assignment("Segundo EAD", "LIDER EAD", "A"),
      { ...assignment("Programa B", "DUEÑO DE PROGRAMA", "B"), person: { names: "Programa B", userId: null } },
    ];
    const [item] = planTeamReviews(assignments, new Set(["SPONSOR"]));
    expect(item.reviewers).toEqual([]);
    expect(item.issues.map(issue => issue.reason)).toEqual([
      "Hay más de una asignación para Dueño de programa o Líder EAD",
      "Programa B (Dueño de programa o Líder EAD) no tiene una cuenta activa de Participante vinculada",
    ]);
    const [missing] = planTeamReviews(roster.filter(row => row.personId !== "Programa" && row.personId !== "EAD"), new Set(["SPONSOR"]));
    expect(missing.issues).toHaveLength(2);
  });
});
