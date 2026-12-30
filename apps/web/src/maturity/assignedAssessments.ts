export type AssignedAssessment = {
  assessmentId: string;
  person: string;
  role: string;
  team: string;
  period: string;
  canSubmit: boolean;
  submittedAt: string | null;
};

export function groupAssignedAssessments(tasks: AssignedAssessment[]) {
  return {
    pending: tasks.filter(task => !task.submittedAt && task.canSubmit),
    sent: tasks.filter(task => task.submittedAt).sort((a, b) => Date.parse(b.submittedAt!) - Date.parse(a.submittedAt!)),
    closed: tasks.filter(task => !task.submittedAt && !task.canSubmit),
  };
}
