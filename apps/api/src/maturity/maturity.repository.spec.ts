import { describe, expect, it, vi } from "vitest";
import { MaturityRepository } from "./maturity.repository";
import { MaturityScoringService } from "./maturity-scoring.service";

const personRoleId = "11111111-1111-4111-8111-111111111111";
const periodId = "22222222-2222-4222-8222-222222222222";

describe("MaturityRepository person-role identity", () => {
  it("blocks a final calibration while a required leader review is missing", async () => {
    const prisma = {
      requireConnection: vi.fn(),
      roleMaturity: { findUnique: vi.fn().mockResolvedValue({
        id: "maturity",
        calibratedAt: null,
        period: { status: { code: "CALIBRACION" } },
        selfAssessment: { id: "self", modelVersionId: "version", requiresLeaderReview: true, leaderReview: null },
      }) },
    };
    const repository = new MaturityRepository(prisma as never, new MaturityScoringService(), {} as never);
    await expect(repository.calibrate({ roleMaturityId: "maturity", calibratedScore: 1.4 }, "administrator"))
      .rejects.toThrow("Falta la evaluación del líder");
  });

  it.each([
    { score: 1.7, comments: undefined, adjustment: 0 },
    { score: 1.85, comments: "Sustento del ajuste", adjustment: 0.15 },
  ])("calibrates against the average of the submitted reviewers ($score)", async ({ score, comments, adjustment }) => {
    const submittedAt = new Date();
    const update = vi.fn().mockResolvedValue({ id: "maturity", score, calibrationComments: comments });
    const audit = vi.fn();
    const prisma = {
      requireConnection: vi.fn(),
      roleMaturity: {
        findUnique: vi.fn().mockResolvedValue({
          id: "maturity", calibratedAt: null, selfAssessmentScore: 1.8,
          period: { status: { code: "CALIBRACION" } },
          selfAssessment: { modelVersionId: "version", teamCase: { reviewers: [
            { submittedAt, score: 1.4 }, { submittedAt, score: 2 },
          ] } },
        }),
        findFirst: vi.fn().mockResolvedValue(null),
      },
      periodRoleEligibility: { findMany: vi.fn().mockResolvedValue([]) },
      personRole: { findMany: vi.fn().mockResolvedValue([]) },
      catalogValue: { findFirst: vi.fn().mockResolvedValue({ id: "official" }) },
      $transaction: (callback: (tx: unknown) => unknown) => callback({
        roleMaturity: { update }, audit: { create: audit },
        communicationTemplate: { findFirst: vi.fn().mockResolvedValue(null) },
      }),
    };
    const repository = new MaturityRepository(prisma as never, new MaturityScoringService(), {} as never);
    if (adjustment) {
      await expect(repository.calibrate({ roleMaturityId: "maturity", calibratedScore: score }, "admin"))
        .rejects.toThrow("Se requiere un comentario para modificar el puntaje");
      expect(update).not.toHaveBeenCalled();
    }

    await expect(repository.calibrate({ roleMaturityId: "maturity", calibratedScore: score, comments }, "admin"))
      .resolves.toMatchObject({ score, level: "OFICIAL" });
    expect(audit).toHaveBeenCalledWith(expect.objectContaining({
      data: expect.objectContaining({ newValue: expect.objectContaining({ referenceScore: 1.7, scoreAdjustment: adjustment }) }),
    }));
  });

  it("withholds the reference until every external reviewer has a submitted score", async () => {
    const reviewers = [
      { id: "review-a", reviewerName: "Martín", submittedAt: new Date(), score: 0 },
      { id: "review-b", reviewerName: "Elena", submittedAt: null, score: null },
    ];
    const prisma = {
      requireConnection: vi.fn(),
      roleMaturity: { findUnique: vi.fn().mockResolvedValue({
        id: "maturity", person: { id: "person" }, role: { name: "Sponsor" }, level: { code: "POSTULANTE" },
        selfAssessmentScore: 1.8, calibratedScore: null, period: { status: { code: "CALIBRACION" } },
        selfAssessment: { modelVersionId: "version", modelVersion: { assessmentModel: {} }, responses: [], resultDetails: [], teamCase: { reviewers } },
      }) },
      person: { findMany: vi.fn().mockResolvedValue([]) },
      periodRoleEligibility: { findMany: vi.fn().mockResolvedValue([]) },
      personRole: { findMany: vi.fn().mockResolvedValue([]) },
      teamMaturity: { findMany: vi.fn().mockResolvedValue([]) },
    };
    const repository = new MaturityRepository(prisma as never, new MaturityScoringService(), {} as never);

    await expect(repository.getCalibration("maturity")).resolves.toMatchObject({
      originalScore: 1.8, externalReviewAverage: null,
      externalReviews: [{ score: 0 }, { score: null }], integrity: { canCalibrate: false },
    });
    await expect(repository.calibrate({ roleMaturityId: "maturity", calibratedScore: 1.8 }, "admin"))
      .rejects.toThrow("Faltan evaluaciones externas");
  });

  it("uses the versioned weights to calculate the leader score", async () => {
    const item = (id: string, weight: number) => ({ id, behaviorId: id, weight, responseScale: null });
    const responseScale = { options: [1,2].map(value => ({ id: String(value), numericValue: value, isPositive: true })) };
    const section = (code: string, weight: number, items: ReturnType<typeof item>[]) => ({
      code, name: code, weight, responseScale, dimensions: [{ code: "dimension", name: "Dimensión", weight: 1, items }],
    });
    const version = { version: "v1", status: "PUBLISHED", sections: [
      section("A", 2, [item("first", 1), item("second", 3)]),
      section("B", 1, [item("third", 1)]),
    ] };
    const updateMany = vi.fn().mockResolvedValue({ count: 1 });
    const prisma = {
      maturityTeamReview: { findUnique: vi.fn().mockResolvedValue(null) },
      maturityLeaderReview: { findUnique: vi.fn().mockResolvedValue({
        submittedAt: null, assessment: { submittedAt: new Date(), modelVersionId: "version", period: { active: true, status: { code: "AUTOEVALUACION" } } },
      }) },
      periodAssessmentModel: { findFirst: vi.fn().mockResolvedValue({ modelVersionId: "version", modelVersion: version }) },
      $transaction: (fn: (tx: unknown) => unknown) => fn({
        maturityLeaderReview: { updateMany }, audit: { create: vi.fn() },
      }),
    };
    const repository = new MaturityRepository(prisma as never, new MaturityScoringService(), {} as never);
    const result = await repository.submitLeaderAssessment("assessment", "leader", [
      { behaviorId: "first", score: 1 }, { behaviorId: "second", score: 2 }, { behaviorId: "third", score: 1 },
    ]);
    expect(result.score).toBe(1.5);
    expect(updateMany).toHaveBeenCalledWith(expect.objectContaining({ where: expect.objectContaining({ assessmentId: "assessment", leaderId: "leader", submittedAt: null }) }));
  });

  it("lists and accepts an assigned team review before the self-assessment is submitted", async () => {
    const openPeriod = { name: "Madurez", active: true, status: { code: "AUTOEVALUACION" } };
    const review = {
      id: "team-review", submittedAt: null, teams: [],
      case: { periodId, roleId: "sponsor", selfAssessment: null, person: { names: "Sofía" }, role: { name: "Sponsor" }, period: openPeriod },
    };
    const updateMany = vi.fn().mockResolvedValue({ count: 1 });
    const prisma = {
      maturityTeamReview: { findMany: vi.fn().mockResolvedValue([review]), findUnique: vi.fn().mockResolvedValue(review) },
      maturityLeaderReview: { findMany: vi.fn().mockResolvedValue([]) },
      periodAssessmentModel: { findFirst: vi.fn().mockResolvedValue({
        modelVersionId: "version", usesTeamReviewRules: true,
        modelVersion: { status: "PUBLISHED", version: "v1", sections: [{
          code: "A", name: "Integral", weight: 1, responseScale: { options: [{ id: "2", numericValue: 2, isPositive: true }] },
          dimensions: [{ id: "dimension", code: "D", name: "Dimensión", weight: 1, items: [{ id: "item", behaviorId: "behavior", weight: 1, responseScale: null }] }],
        }] },
      }) },
      $transaction: (callback: (tx: unknown) => unknown) => callback({ maturityTeamReview: { updateMany }, audit: { create: vi.fn() } }),
    };
    const repository = new MaturityRepository(prisma as never, new MaturityScoringService(), {} as never);

    await expect(repository.leaderAssessments("leader")).resolves.toMatchObject([{ assessmentId: "team-review", canSubmit: true }]);
    await expect(repository.leaderAssessmentForm("team-review", "leader")).resolves.toMatchObject({
      person: "Sofía", canSubmit: true, dimensions: [{ behaviors: [{ id: "behavior" }] }],
    });
    await expect(repository.submitLeaderAssessment("team-review", "leader", [{ behaviorId: "behavior", score: 2 }]))
      .resolves.toMatchObject({ score: 2 });
    expect(updateMany).toHaveBeenCalledWith(expect.objectContaining({
      where: { id: "team-review", reviewerId: "leader", submittedAt: null, case: { period: { active: true, status: { code: "AUTOEVALUACION" } } } },
    }));
  });

  it("counts outstanding external reviews before the self-assessment is submitted", async () => {
    const prisma = {
      period: { findUnique: vi.fn().mockResolvedValue({ startDate: new Date(), endDate: new Date() }) },
      periodAssessmentModel: { count: vi.fn().mockResolvedValue(1) },
      periodRoleEligibility: { findMany: vi.fn().mockResolvedValue([{ personId: "person", roleId: "sponsor" }]) },
      personRole: { findMany: vi.fn().mockResolvedValue([]) },
      roleSelfAssessment: { findMany: vi.fn().mockResolvedValue([]) },
      roleMaturity: { findMany: vi.fn().mockResolvedValue([]) },
      maturityTeamCase: { findMany: vi.fn().mockResolvedValue([{
        selfAssessment: null, reviewers: [{ submittedAt: new Date(), score: 0 }, { submittedAt: null, score: null }],
      }]) },
    };
    const repository = new MaturityRepository(prisma as never, new MaturityScoringService(), {} as never);
    const population = await (repository as unknown as { periodPopulation: (id: string) => Promise<unknown> }).periodPopulation(periodId);

    expect(population).toMatchObject({ eligibleRoles: 1, pendingSubmission: 1, pendingLeader: 1 });
  });

  it("counts period participation once per person and role", async () => {
    const prisma = {
      period:{findUnique:vi.fn().mockResolvedValue({startDate:new Date("2026-07-16T00:00:00Z"),endDate:new Date("2027-01-15T00:00:00Z")})},
      periodAssessmentModel:{count:vi.fn().mockResolvedValue(1)},
      periodRoleEligibility:{findMany:vi.fn().mockResolvedValue([])},
      personRole:{findMany:vi.fn().mockResolvedValue([{personId:"person-1",roleId:"role-1"},{personId:"person-2",roleId:"role-1"}])},
      roleSelfAssessment:{findMany:vi.fn().mockResolvedValue([
        {personId:"person-1",roleId:"role-1",requiresLeaderReview:true,leaderReview:null},
        {personId:"person-1",roleId:"role-1",requiresLeaderReview:false,leaderReview:null},
      ])},
      roleMaturity:{findMany:vi.fn().mockResolvedValue([{calibratedAt:null,selfAssessmentId:"assessment-1",legacyRecord:false,personId:"person-1",roleId:"role-1"}])},
      maturityTeamCase:{findMany:vi.fn().mockResolvedValue([])},
    };
    const repository = new MaturityRepository(prisma as never, new MaturityScoringService(), {} as never);
    const population=await (repository as unknown as {periodPopulation:(id:string)=>Promise<unknown>}).periodPopulation(periodId);
    expect(population).toEqual({eligibleRoles:2,submitted:1,pendingSubmission:1,pendingLeader:1,results:1,calibrated:0,pendingCalibration:1});
    expect(prisma.personRole.findMany).toHaveBeenCalledWith(expect.objectContaining({distinct:["personId","roleId"]}));
    expect(prisma.personRole.findMany).toHaveBeenCalledWith(expect.objectContaining({where:expect.objectContaining({developmentPathMode:"STANDARD",AND:[{person:{status:{code:"ACTIVO"}}},{OR:[{startDate:null},{startDate:{lte:new Date("2027-01-15T00:00:00Z")}}]},{OR:[{endDate:null},{endDate:{gte:new Date("2026-07-16T00:00:00Z")}}]}]})}));
  });

  it("uses the existing period roster and combines teams and reviewer progress per person and role", async () => {
    const person = { names: "Sponsor", dni: "LOCAL" };
    const role = { name: "Sponsor" };
    const row = { personId: "person", roleId: "sponsor" };
    const prisma = {
      period: { findUnique: vi.fn().mockResolvedValue({
        eligibilitySnapshot: ["program", "ead"].map(id => ({
          ...row, personRole: { person, role, team: { id, sourceId: id } },
        })),
        selfAssessments: [],
        maturityTeamCases: [{ ...row, reviewers: [{ submittedAt: new Date(), score: 0 }, { submittedAt: null, score: null }] }],
      }) },
    };
    const repository = new MaturityRepository(prisma as never, new MaturityScoringService(), {} as never);

    await expect(repository.maturityPopulation(periodId, null)).resolves.toEqual({
      roster: "FROZEN",
      cases: [{
        ...row, person: person.names, personDni: person.dni, role: role.name, teamId: "program",
        teamIds: ["program", "ead"], team: "program, ead", selfSubmitted: false, reviewersPending: 1,
      }],
    });
    await expect(repository.maturityPopulation(periodId, ["another"])).resolves.toEqual({ roster: "FROZEN", cases: [] });
  });

  it("includes assignments touching either boundary of the work window", () => {
    const repository = new MaturityRepository({} as never, new MaturityScoringService(), {} as never);
    const overlaps=(repository as unknown as {assignmentOverlapsPeriod:(assignment:{startDate:Date|null;endDate:Date|null},period:{startDate:Date;endDate:Date})=>boolean}).assignmentOverlapsPeriod.bind(repository);
    const period={startDate:new Date("2026-07-16T00:00:00Z"),endDate:new Date("2027-01-15T00:00:00Z")};

    expect(overlaps({startDate:new Date("2026-01-01T00:00:00Z"),endDate:new Date("2026-07-16T00:00:00Z")},period)).toBe(true);
    expect(overlaps({startDate:new Date("2027-01-15T00:00:00Z"),endDate:new Date("2027-02-01T00:00:00Z")},period)).toBe(true);
    expect(overlaps({startDate:new Date("2026-01-01T00:00:00Z"),endDate:new Date("2026-07-15T00:00:00Z")},period)).toBe(false);
    expect(overlaps({startDate:new Date("2027-01-16T00:00:00Z"),endDate:null},period)).toBe(false);
  });

  it("uses the frozen population and treats imported results as final", async () => {
    const prisma = {
      period:{findUnique:vi.fn().mockResolvedValue({startDate:new Date("2026-07-16T00:00:00Z"),endDate:new Date("2027-01-15T00:00:00Z")})},
      periodAssessmentModel:{count:vi.fn().mockResolvedValue(1)},
      periodRoleEligibility:{findMany:vi.fn().mockResolvedValue([{personId:"person-1",roleId:"role-1"}])},
      personRole:{findMany:vi.fn().mockResolvedValue([{personId:"person-1",roleId:"role-1"},{personId:"person-2",roleId:"role-1"}])},
      roleSelfAssessment:{findMany:vi.fn().mockResolvedValue([{personId:"person-1",roleId:"role-1"}])},
      roleMaturity:{findMany:vi.fn().mockResolvedValue([
        {calibratedAt:null,selfAssessmentId:null,legacyRecord:true,personId:"legacy-person",roleId:"role-1"},
        {calibratedAt:null,selfAssessmentId:"assessment-1",legacyRecord:false,personId:"person-1",roleId:"role-1"},
      ])},
      maturityTeamCase:{findMany:vi.fn().mockResolvedValue([])},
    };
    const repository = new MaturityRepository(prisma as never, new MaturityScoringService(), {} as never);

    const population=await (repository as unknown as {periodPopulation:(id:string)=>Promise<unknown>}).periodPopulation(periodId);

    expect(population).toEqual({eligibleRoles:1,submitted:1,pendingSubmission:0,pendingLeader:0,results:2,calibrated:1,pendingCalibration:1});
  });

  it("rejects a second self-assessment for the same person, role and period on another assignment", async () => {
    const prisma = {
      requireConnection:vi.fn(),
      period:{ findUnique:vi.fn().mockResolvedValue({ id:periodId, configurationVersion:"v1", active:true, status:{code:"AUTOEVALUACION"} }) },
      personRole:{ findUnique:vi.fn().mockResolvedValue({ id:personRoleId, personId:"person-1", roleId:"role-1", developmentPathMode:"STANDARD", status:{code:"ACTIVO"} }) },
      periodRoleEligibility:{count:vi.fn().mockResolvedValue(0)},
      roleSelfAssessment:{ findFirst:vi.fn().mockResolvedValue({ id:"existing-assessment" }) },
    };
    const repository = new MaturityRepository(prisma as never, new MaturityScoringService(), {} as never);
    vi.spyOn(repository as unknown as {versionedModel:()=>Promise<unknown>}, "versionedModel").mockResolvedValue(null);

    await expect(repository.submitSelfAssessment({ personRoleId, periodId, configurationVersion:"v1", answers:[] },{mode:"SELF",submittedById:"33333333-3333-4333-8333-333333333333"}))
      .rejects.toThrow("La autoevaluación de esta persona, rol y modelo ya fue enviada para el período");
    expect(prisma.roleSelfAssessment.findFirst).toHaveBeenCalledWith({ where:{ periodId, personId:"person-1", roleId:"role-1", modelVersionId:null }, select:{ id:true } });
  });

  it("rejects a second final calibration for the same person, role and period", async () => {
    const prisma = {
      requireConnection:vi.fn(),
      roleMaturity:{
        findUnique:vi.fn().mockResolvedValue({ id:"maturity-2", personId:"person-1",roleId:"role-1",modelVersionId:"model-v1", periodId, calibratedAt:null, score:1.2, selfAssessmentScore:1.2, selfAssessment:{id:"assessment-2",modelVersionId:"model-v1"},period:{status:{code:"CALIBRACION"}}, personRole:{personId:"person-1",roleId:"role-1",person:{},role:{},team:{}} }),
        findFirst:vi.fn().mockResolvedValue({ id:"maturity-1" }),
      },
    };
    const repository = new MaturityRepository(prisma as never, new MaturityScoringService(), {} as never);

    await expect(repository.calibrate({ roleMaturityId:personRoleId, calibratedScore:1.2 }, "admin-1"))
      .rejects.toThrow("Esta persona y rol ya tienen una calibración final para el período");
  });

  it("rejects calibration when the historical model version is missing", async () => {
    const prisma = {
      requireConnection:vi.fn(),
      roleMaturity:{
        findUnique:vi.fn().mockResolvedValue({ id:"maturity-2", personId:"person-1",roleId:"role-1",modelVersionId:null, periodId, calibratedAt:null, score:1.2, selfAssessmentScore:1.2, selfAssessment:{id:"assessment-2",modelVersionId:null},period:{status:{code:"CALIBRACION"}}, personRole:{personId:"person-1",roleId:"role-1",person:{},role:{},team:{}} }),
      },
    };
    const repository = new MaturityRepository(prisma as never, new MaturityScoringService(), {} as never);

    await expect(repository.calibrate({ roleMaturityId:personRoleId, calibratedScore:1.2 }, "admin-1"))
      .rejects.toThrow("No se puede calibrar porque no se identificó la versión del modelo utilizada");
  });

  it("reopens a closed period for calibration with an audited justification", async () => {
    const tx={
      period:{
        findUnique:vi.fn().mockResolvedValue({id:periodId,status:{code:"CERRADO",name:"Cerrado"}}),
        update:vi.fn().mockResolvedValue({id:periodId,status:{code:"CALIBRACION",name:"En calibración"},_count:{selfAssessments:6,roleMaturities:6}}),
      },
      catalogValue:{findFirst:vi.fn().mockResolvedValue({id:"calibration-status"})},
      audit:{create:vi.fn().mockResolvedValue({id:"audit-1"})},
    };
    const prisma={$transaction:vi.fn((callback:(client:typeof tx)=>unknown)=>callback(tx))};
    const repository = new MaturityRepository(prisma as never, new MaturityScoringService(), {} as never);
    const result=await repository.reopenPeriodForCalibration(periodId,"Carga histórica validada", "admin-1");
    expect(result.status.code).toBe("CALIBRACION");
    expect(tx.audit.create).toHaveBeenCalledWith({data:expect.objectContaining({action:"REOPEN_FOR_CALIBRATION",entity:"MATURITY_PERIOD",recordId:periodId})});
  });

  it("does not open self-assessment without a published model per role", async () => {
    const tx={
      period:{findUnique:vi.fn().mockResolvedValue({id:periodId,status:{code:"PLANIFICADO"}})},
      periodAssessmentModel:{findMany:vi.fn().mockResolvedValue([])},
    };
    const prisma={$transaction:vi.fn((callback:(client:typeof tx)=>unknown)=>callback(tx))};
    const repository = new MaturityRepository(prisma as never, new MaturityScoringService(), {validateTransition:vi.fn()} as never);

    await expect(repository.transitionPeriod(periodId,"AUTOEVALUACION","admin-1"))
      .rejects.toThrow("el período no tiene modelos por rol");
  });

  it("only edits periods that remain planned and without activity", async () => {
    const prisma={period:{findUnique:vi.fn().mockResolvedValue({id:periodId,code:"FEB-2027",status:{code:"AUTOEVALUACION"},assessmentModels:[],_count:{selfAssessments:0,roleMaturities:0,eligibilitySnapshot:0,teamEligibilitySnapshot:0}})}};
    const repository=new MaturityRepository(prisma as never,new MaturityScoringService(),{} as never);
    await expect(repository.updatePeriod(periodId,{code:"FEB-2027",name:"Febrero 2027",startDate:"2026-07-16",endDate:"2027-01-15",selfAssessmentOpensAt:"2027-01-16T08:00:00-05:00",selfAssessmentClosesAt:"2027-01-31T23:59:00-05:00",calibrationClosesAt:"2027-02-15T23:59:00-05:00",roleModels:[]},"admin-1")).rejects.toThrow("Solo se pueden editar períodos planificados");
  });

  it("updates a planned period in place and audits its previous definition", async () => {
    const current={id:periodId,code:"FEB-2027",name:"Febrero 2027",status:{code:"PLANIFICADO"},assessmentModels:[{roleId:"role-1",modelVersionId:"version-1"}],_count:{selfAssessments:0,roleMaturities:0,eligibilitySnapshot:0,teamEligibilitySnapshot:0}};
    const tx={period:{update:vi.fn().mockResolvedValue({...current,name:"Febrero 2027 ajustado",status:{code:"PLANIFICADO",name:"Planificado"},_count:{selfAssessments:0,roleMaturities:0}})},periodAssessmentModel:{deleteMany:vi.fn(),createMany:vi.fn()},audit:{create:vi.fn()}};
    const prisma={period:{findUnique:vi.fn().mockResolvedValue(current),findFirst:vi.fn().mockResolvedValue(null)},assessmentModelVersion:{findMany:vi.fn().mockResolvedValue([{id:"version-1",version:"2027-v1",status:"PUBLISHED",assessmentModel:{roleId:"role-1"}}])},$transaction:vi.fn((callback:(client:typeof tx)=>unknown)=>callback(tx))};
    const periodService={validateDates:vi.fn()};
    const repository=new MaturityRepository(prisma as never,new MaturityScoringService(),periodService as never);
    await repository.updatePeriod(periodId,{code:"FEB-2027",name:"Febrero 2027 ajustado",startDate:"2026-07-16",endDate:"2027-01-15",selfAssessmentOpensAt:"2027-01-16T08:00:00-05:00",selfAssessmentClosesAt:"2027-01-31T23:59:00-05:00",calibrationClosesAt:"2027-02-15T23:59:00-05:00",roleModels:[{roleId:"role-1",modelVersionId:"version-1"}]},"admin-1");
    expect(tx.period.update).toHaveBeenCalledWith(expect.objectContaining({where:{id:periodId},data:expect.objectContaining({name:"Febrero 2027 ajustado"})}));
    expect(tx.audit.create).toHaveBeenCalledWith({data:expect.objectContaining({action:"UPDATE",entity:"MATURITY_PERIOD",recordId:periodId,oldValue:expect.any(Object)})});
  });

  it("retires the previous published version before publishing the draft", async () => {
    const version={
      id:"version-2",assessmentModelId:"model-1",status:"DRAFT",assessmentModel:{id:"model-1"},
      sections:[{id:"section-1",code:"INTEGRAL",name:"Integral",type:"INTEGRAL",weight:1,responseScaleId:"scale-1",dimensions:[{id:"dimension-1",code:"COMPROMISO",name:"Compromiso",description:null,weight:1,items:[{behaviorId:"behavior-1",weight:1,required:true,responseScaleId:null,maturityLevelId:null}]}]}],
    };
    const tx={
      assessmentModelVersion:{
        updateMany:vi.fn().mockResolvedValue({count:1}),
        update:vi.fn().mockResolvedValue({...version,status:"PUBLISHED"}),
      },
      audit:{create:vi.fn().mockResolvedValue({id:"audit-1"})},
    };
    const prisma={assessmentModelVersion:{findUnique:vi.fn().mockResolvedValue(version)},$transaction:vi.fn((callback:(client:typeof tx)=>unknown)=>callback(tx))};
    const repository=new MaturityRepository(prisma as never,new MaturityScoringService(),{} as never);

    const result=await repository.publishAssessmentModelVersion("version-2","admin-1");

    expect(result.status).toBe("PUBLISHED");
    expect(tx.assessmentModelVersion.updateMany).toHaveBeenCalledWith(expect.objectContaining({where:{assessmentModelId:"model-1",status:"PUBLISHED",id:{not:"version-2"}},data:expect.objectContaining({status:"RETIRED"})}));
    expect(tx.assessmentModelVersion.update).toHaveBeenCalledWith(expect.objectContaining({where:{id:"version-2"},data:expect.objectContaining({status:"PUBLISHED"})}));
  });
});
