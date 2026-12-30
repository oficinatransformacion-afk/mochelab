import { describe, expect, it } from "vitest";
import { groupAssignedAssessments, type AssignedAssessment } from "./assignedAssessments";

function task(assessmentId: string, canSubmit: boolean, submittedAt: string | null = null): AssignedAssessment {
  return { assessmentId, canSubmit, submittedAt, person: "Ejemplo", role: "Sponsor", team: "Equipo A", period: "Período de prueba" };
}

describe("bandeja de evaluaciones de madurez", () => {
  it("separa pendientes, enviadas y períodos cerrados sin respuesta", () => {
    const result = groupAssignedAssessments([
      task("pending", true),
      task("closed", false),
      task("sent-earlier", false, "2026-12-01T00:00:00Z"),
      task("sent-later", false, "2026-12-03T00:00:00Z"),
    ]);
    expect(result.pending.map(item => item.assessmentId)).toEqual(["pending"]);
    expect(result.sent.map(item => item.assessmentId)).toEqual(["sent-later", "sent-earlier"]);
    expect(result.closed.map(item => item.assessmentId)).toEqual(["closed"]);
  });
});
