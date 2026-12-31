import { BadRequestException, ConflictException, ForbiddenException, Injectable, NotFoundException } from "@nestjs/common";
import type { CalibrateRoleMaturity, SubmitSelfAssessment } from "@mochelab/shared";
import type { Prisma } from "@prisma/client";
import { randomUUID } from "node:crypto";
import { PrismaService } from "../database/prisma.service";
import { MaturityScoringService } from "./maturity-scoring.service";
import { MaturityPeriodService, type MaturityPeriodStatus } from "./maturity-period.service";
import { planTeamReviews, usesTeamReviewRules, type ReviewerTeam } from "./team-review-rules";

type ModelItemInput={behaviorId:string;weight:number;required?:boolean;responseScaleId?:string|null;maturityLevelId?:string|null};
type ModelDimensionInput={code:string;name:string;description?:string;weight:number;items:ModelItemInput[]};
type ModelSectionInput={code:string;name:string;type:"INTEGRAL"|"TECHNICAL"|"SOFT";weight:number;responseScaleId:string;dimensions:ModelDimensionInput[]};
type ModelDefinitionInput={sections:ModelSectionInput[]};

function averageOfSubmittedReviews(reviews: readonly { submittedAt: Date | null; score: Prisma.Decimal | null }[]): number | null {
  if (!reviews.length) return null;

  // Scores are stored to four decimal places. Sum at that precision before rounding the mean.
  let total = 0;
  for (const review of reviews) {
    if (!review.submittedAt || review.score === null) return null;
    total += Math.round(Number(review.score) * 10_000);
  }
  return Math.round(total / reviews.length) / 10_000;
}

function acceptsEvaluations(period: { active: boolean; status: { code: string } }): boolean {
  return period.active && period.status.code === "AUTOEVALUACION";
}

type PeriodTeam = { id: string; sourceId: string };

function teamsInScope(teams: PeriodTeam[], allowed: string[] | null): PeriodTeam[] {
  const unique = new Map(teams.filter(team => allowed === null || allowed.includes(team.id)).map(team => [team.id, team]));
  return [...unique.values()];
}

function resultTeams(teams: PeriodTeam[]) {
  return { teamId: teams[0]?.id ?? null, teamIds: teams.map(team => team.id), team: teams.map(team => team.sourceId).join(", ") || "Sin equipo registrado" };
}
@Injectable()
export class MaturityRepository {
  constructor(
    private readonly prisma: PrismaService,
    private readonly scoring: MaturityScoringService,
    private readonly periods: MaturityPeriodService,
  ) {}
  private snapshot(value:unknown){return JSON.parse(JSON.stringify(value,(_,item)=>typeof item==="bigint"?item.toString():item))}

  private assignmentWindowWhere(period:{startDate:Date;endDate:Date}){
    return{
      developmentPathMode:"STANDARD" as const,
      AND:[
        {person:{status:{code:"ACTIVO"}}},
        {OR:[{startDate:null},{startDate:{lte:period.endDate}}]},
        {OR:[{endDate:null},{endDate:{gte:period.startDate}}]},
      ],
    };
  }

  private assignmentOverlapsPeriod(assignment:{startDate:Date|null;endDate:Date|null},period:{startDate:Date;endDate:Date}){
    return(!assignment.startDate||assignment.startDate<=period.endDate)&&(!assignment.endDate||assignment.endDate>=period.startDate);
  }

  private async assignmentEligibilityWhere(period:{id:string;startDate:Date;endDate:Date}){
    const snapshot=await this.prisma.periodRoleEligibility.findMany({where:{periodId:period.id},select:{personRoleId:true}});
    return snapshot.length
      ? {id:{in:snapshot.map(item=>item.personRoleId)},developmentPathMode:"STANDARD" as const,AND:[{person:{status:{code:"ACTIVO"}}}]}
      : this.assignmentWindowWhere(period);
  }

  private async periodPopulation(periodId: string, db: Prisma.TransactionClient = this.prisma) {
    const period = await db.period.findUnique({ where: { id: periodId }, select: { startDate: true, endDate: true } });
    if (!period) throw new NotFoundException("No se encontró el período");
    const configuredModels = await db.periodAssessmentModel.count({ where: { periodId, active: true } });
    const roleFilter = configuredModels ? { periodAssessmentModels: { some: { periodId, active: true } } } :
      { observableBehaviors: { some: { active: true, behavior: { active: true, dimension: { active: true } } } } };
    const [snapshotRows, dynamicRows, submissions, results, cases] = await Promise.all([
      db.periodRoleEligibility.findMany({ where: { periodId }, distinct: ["personId", "roleId"], select: { personId: true, roleId: true } }),
      db.personRole.findMany({ where: { deletedAt: null, ...this.assignmentWindowWhere(period), role: roleFilter }, distinct: ["personId", "roleId"], select: { personId: true, roleId: true } }),
      db.roleSelfAssessment.findMany({ where: { periodId, role: roleFilter, person: { status: { code: "ACTIVO" } } },
        select: { personId: true, roleId: true, requiresLeaderReview: true, leaderReview: { select: { submittedAt: true, score: true } } } }),
      db.roleMaturity.findMany({ where: { periodId, role: roleFilter, person: { status: { code: "ACTIVO" } } },
        select: { personId: true, roleId: true, calibratedAt: true, selfAssessmentId: true } }),
      db.maturityTeamCase.findMany({ where: { periodId }, select: { reviewers: { select: { submittedAt: true, score: true } } } }),
    ]);
    const key = (row: { personId: string; roleId: string }) => row.personId + ":" + row.roleId;
    const eligible = snapshotRows.length ? snapshotRows : dynamicRows;
    const submissionIds = new Set(submissions.map(key));
    const resultIds = new Set(results.map(key));
    const pendingCalibration = new Set(results.filter(row => row.selfAssessmentId !== null && row.calibratedAt === null).map(key)).size;
    const pendingLeader = submissions.filter(row => row.requiresLeaderReview && (!row.leaderReview?.submittedAt || row.leaderReview.score === null)).length
      + cases.reduce((sum, item) => sum + item.reviewers.filter(review => !review.submittedAt || review.score === null).length, 0);
    return { eligibleRoles: eligible.length, submitted: submissionIds.size, pendingSubmission: eligible.filter(row => !submissionIds.has(key(row))).length,
      pendingLeader, results: resultIds.size, calibrated: Math.max(resultIds.size - pendingCalibration, 0), pendingCalibration };
  }

  private async proposedTeamReviews(periodId: string, startDate: Date, endDate: Date, db: Prisma.TransactionClient) {
    const models = await db.periodAssessmentModel.findMany({
      where: { periodId, active: true }, select: { roleId: true, role: { select: { name: true } } },
    });
    const configured = new Set(models.filter(model => usesTeamReviewRules(model.role.name)).map(model => model.roleId));
    if (!configured.size) return { configured, cases: [] };
    const assignments = await db.personRole.findMany({
      where: {
        deletedAt: null, status: { code: "ACTIVO" }, team: { status: { code: "ACTIVO" } },
        role: { status: { code: "ACTIVO" } }, person: { status: { code: "ACTIVO" } },
        AND: [{ OR: [{ startDate: null }, { startDate: { lte: endDate } }] }, { OR: [{ endDate: null }, { endDate: { gte: startDate } }] }],
      },
      select: { id: true, personId: true, roleId: true, teamId: true, developmentPathMode: true, role: { select: { name: true } },
        team: { select: { id: true, sourceId: true, name: true } }, person: { select: { names: true, user: { select: { id: true, status: { select: { code: true } }, profile: { select: { code: true } } } } } } },
      orderBy: [{ team: { sourceId: "asc" } }, { id: "asc" }],
    });
    return { configured, cases: planTeamReviews(assignments.map(row => ({
      ...row, standard: row.developmentPathMode === "STANDARD",
      person: { names: row.person.names, userId: row.person.user?.status.code === "ACTIVO" && row.person.user.profile.code === "COLABORADOR" ? row.person.user.id : null },
    })), configured) };
  }

  async teamReviewPreview(periodId: string) {
    const period = await this.prisma.period.findUnique({ where: { id: periodId }, include: { status: true } });
    if (!period) throw new NotFoundException("No se encontró el período");
    if (period.status.code === "PLANIFICADO") {
      const { cases } = await this.proposedTeamReviews(periodId, period.startDate, period.endDate, this.prisma);
      return { frozen: false, cases };
    }
    const cases = await this.prisma.maturityTeamCase.findMany({
      where: { periodId }, include: { person: { select: { names: true } }, role: { select: { name: true } },
        reviewers: { select: { reviewerId: true, reviewerName: true, teams: true } } },
      orderBy: [{ role: { name: "asc" } }, { person: { names: "asc" } }],
    });
    return { frozen: true, cases: cases.map(item => ({ personId: item.personId, person: item.person.names, roleId: item.roleId, role: item.role.name,
      teams: item.teams, reviewers: item.reviewers, issues: [] })) };
  }

  private async catalogValueId(catalogCode: string, valueCode: string): Promise<string> {
    const value = await this.prisma.catalogValue.findFirst({
      where: { code: valueCode, active: true, catalog: { code: catalogCode, active: true } },
      select: { id: true },
    });
    if (!value) throw new BadRequestException(`Falta configurar ${catalogCode}.${valueCode}`);
    return value.id;
  }

  async assertPersonRoleScope(personRoleId:string,teamIds:string[]|null,personId:string|null=null){
    const assignment=await this.prisma.personRole.findUnique({where:{id:personRoleId},select:{teamId:true,personId:true}});
    if(!assignment||(teamIds!==null&&!teamIds.includes(assignment.teamId))||(personId!==null&&assignment.personId!==personId))throw new BadRequestException("La asignación no pertenece a la cuenta o a un equipo permitido");
  }

  async listPeriods() {
    this.prisma.requireConnection();
    const periods=await this.prisma.period.findMany({
      orderBy: { startDate: "desc" },
      include: {
        status: { select: { code: true, name: true } },
        _count: { select: { selfAssessments: true, roleMaturities: true } },
      },
    });
    return Promise.all(periods.map(async period=>{const[population,models]=await Promise.all([this.periodPopulation(period.id),this.prisma.periodAssessmentModel.findMany({where:{periodId:period.id,active:true},include:{role:{select:{id:true,name:true}},modelVersion:{select:{id:true,version:true,assessmentModel:{select:{name:true}}}}},orderBy:{role:{name:"asc"}}})]);return{...period,_count:{...period._count,roleMaturities:population.results},models:models.map(item=>({roleId:item.roleId,role:item.role.name,modelVersionId:item.modelVersionId,model:item.modelVersion.assessmentModel.name,version:item.modelVersion.version})),summary:population}}));
  }

  async listPeriodModelOptions(){
    const versions=await this.prisma.assessmentModelVersion.findMany({where:{OR:[{status:"PUBLISHED"},{periodLinks:{some:{active:true,period:{status:{code:"PLANIFICADO"}}}}}],assessmentModel:{active:true,role:{status:{code:"ACTIVO"}}}},include:{assessmentModel:{include:{role:{select:{id:true,sourceId:true,name:true}}}},_count:{select:{sections:true}}},orderBy:[{assessmentModel:{role:{name:"asc"}}},{version:"desc"}]});
    return versions.map(item=>({roleId:item.assessmentModel.role.id,roleSourceId:item.assessmentModel.role.sourceId,role:item.assessmentModel.role.name,modelVersionId:item.id,version:item.version,model:item.assessmentModel.name,sectionCount:item._count.sections,status:item.status}));
  }

  async periodEligibilityPreview(periodId:string){
    const period=await this.prisma.period.findUnique({where:{id:periodId},include:{status:true}});
    if(!period)throw new NotFoundException("No se encontró el período");
    const snapshot=await this.prisma.periodRoleEligibility.findMany({where:{periodId,personRole:{person:{status:{code:"ACTIVO"}}}},include:{personRole:{include:{person:{include:{status:true}},role:true,team:true,status:true}}}});
    const assignments=snapshot.length?snapshot.map(item=>item.personRole):await this.prisma.personRole.findMany({where:{deletedAt:null,...this.assignmentWindowWhere(period),role:{periodAssessmentModels:{some:{periodId,active:true}}}},include:{person:{include:{status:true}},role:true,team:true,status:true},orderBy:[{person:{names:"asc"}},{role:{name:"asc"}},{team:{sourceId:"asc"}}]});
    const previousPeriods=await this.prisma.period.findMany({where:{id:{not:periodId},createdAt:{lt:period.createdAt},status:{code:"CERRADO"}},select:{id:true,name:true,createdAt:true},orderBy:{createdAt:"desc"}});
    const previousIds=previousPeriods.map(item=>item.id);
    const [previousEligibility,previousResults,previousAssessments]=previousIds.length?await Promise.all([
      this.prisma.periodRoleEligibility.findMany({where:{periodId:{in:previousIds}},select:{periodId:true,personId:true,roleId:true}}),
      this.prisma.roleMaturity.findMany({where:{periodId:{in:previousIds}},select:{periodId:true,personId:true,roleId:true}}),
      this.prisma.roleSelfAssessment.findMany({where:{periodId:{in:previousIds}},select:{periodId:true,personId:true,roleId:true}}),
    ]):[[],[],[]];
    const eligiblePrevious=new Set(previousEligibility.map(item=>`${item.periodId}|${item.personId}|${item.roleId}`));
    const evaluatedPrevious=new Set([...previousResults,...previousAssessments].map(item=>`${item.periodId}|${item.personId}|${item.roleId}`));
    const groups=new Map<string,typeof assignments>();
    for(const assignment of assignments){const key=`${assignment.personId}|${assignment.roleId}`;groups.set(key,[...(groups.get(key)??[]),assignment]);}
    const items=[...groups.values()].map(group=>{
      const first=group[0];
      const previousMissing=previousPeriods.find(previous=>eligiblePrevious.has(`${previous.id}|${first.personId}|${first.roleId}`)&&!evaluatedPrevious.has(`${previous.id}|${first.personId}|${first.roleId}`));
      return{personId:first.personId,dni:first.person.dni,person:first.person.names,personStatus:first.person.status.name,roleId:first.roleId,role:first.role.name,teams:group.map(item=>({id:item.teamId,code:item.team.sourceId,name:item.team.name,assignmentStatus:item.status.name,startDate:item.startDate?.toISOString().slice(0,10)??null,endDate:item.endDate?.toISOString().slice(0,10)??null})),previousMissingPeriod:previousMissing?.name??null};
    }).sort((a,b)=>a.role.localeCompare(b.role,"es")||a.person.localeCompare(b.person,"es"));
    return{period:{id:period.id,name:period.name,status:period.status.code,startDate:period.startDate.toISOString().slice(0,10),endDate:period.endDate.toISOString().slice(0,10),frozen:snapshot.length>0},summary:{uniquePersonRoles:items.length,assignmentEvidence:assignments.length,previousMissing:items.filter(item=>item.previousMissingPeriod).length},items};
  }

  async createPeriod(input: { code: string; name: string; startDate: string; endDate: string; selfAssessmentOpensAt: string; selfAssessmentClosesAt: string; calibrationClosesAt: string; configurationVersion?: string; roleModels?:{roleId:string;modelVersionId:string}[] },administratorId:string) {
    const code = input.code?.trim().toUpperCase();
    const name = input.name?.trim();
    const roleModels=[...new Map((input.roleModels??[]).map(item=>[item.modelVersionId,item])).values()];
    if (!code || !name || roleModels.length===0) throw new BadRequestException("Código, nombre y al menos un modelo por rol son obligatorios");
    const versions=await this.prisma.assessmentModelVersion.findMany({where:{id:{in:roleModels.map(item=>item.modelVersionId)},status:"PUBLISHED"},include:{assessmentModel:{select:{roleId:true}}}});
    if(versions.length!==roleModels.length||versions.some(version=>roleModels.find(item=>item.modelVersionId===version.id)?.roleId!==version.assessmentModel.roleId))throw new BadRequestException("Los modelos seleccionados no corresponden a versiones publicadas de sus roles");
    const configurationVersion=input.configurationVersion?.trim()||([...new Set(versions.map(item=>item.version))].length===1?versions[0].version:"POR_ROL");
    const dates = {
      startDate: new Date(input.startDate), endDate: new Date(input.endDate),
      selfAssessmentOpensAt: new Date(input.selfAssessmentOpensAt), selfAssessmentClosesAt: new Date(input.selfAssessmentClosesAt),
      calibrationClosesAt: new Date(input.calibrationClosesAt),
    };
    if (Object.values(dates).some((date) => Number.isNaN(date.getTime()))) throw new BadRequestException("Todas las fechas del período son obligatorias y deben ser válidas");
    this.periods.validateDates(dates);
    const overlappingPeriod=await this.prisma.period.findFirst({where:{status:{code:{not:"CANCELADO"}},startDate:{lte:dates.endDate},endDate:{gte:dates.startDate}},select:{name:true,startDate:true,endDate:true}});
    if(overlappingPeriod)throw new BadRequestException(`La ventana de trabajo se cruza con el período ${overlappingPeriod.name}`);
    const statusId = await this.catalogValueId("ESTADO_PERIODO_MADUREZ", "PLANIFICADO");
    try {
      return await this.prisma.$transaction(async tx=>{const period=await tx.period.create({ data: { code, name, ...dates, configurationVersion, statusId }, include: { status: { select: { code: true, name: true } }, _count: { select: { selfAssessments: true, roleMaturities: true } } } });await tx.periodAssessmentModel.createMany({data:roleModels.map(item=>({periodId:period.id,roleId:item.roleId,modelVersionId:item.modelVersionId,active:true}))});await tx.audit.create({data:{occurredAt:new Date(),userId:administratorId,action:"CREATE",entity:"MATURITY_PERIOD",recordId:period.id,newValue:{...this.snapshot(period),roleModels},result:"OK",origin:"WEB"}});return period});
    } catch (error: unknown) {
      if (typeof error === "object" && error && "code" in error && error.code === "P2002") throw new BadRequestException("Ya existe un período con ese código");
      throw error;
    }
  }

  async updatePeriod(id:string,input:{code:string;name:string;startDate:string;endDate:string;selfAssessmentOpensAt:string;selfAssessmentClosesAt:string;calibrationClosesAt:string;configurationVersion?:string;roleModels?:{roleId:string;modelVersionId:string}[]},administratorId:string){
    const current=await this.prisma.period.findUnique({
      where:{id},
      include:{
        status:{select:{code:true}},
        assessmentModels:{where:{active:true},select:{roleId:true,modelVersionId:true}},
        _count:{select:{selfAssessments:true,roleMaturities:true,eligibilitySnapshot:true,teamEligibilitySnapshot:true}},
      },
    });
    if(!current)throw new NotFoundException("No se encontró el período");
    if(current.status.code!=="PLANIFICADO")throw new BadRequestException("Solo se pueden editar períodos planificados");
    if(current._count.selfAssessments||current._count.roleMaturities||current._count.eligibilitySnapshot||current._count.teamEligibilitySnapshot)throw new BadRequestException("El período ya tiene actividad o población congelada y no puede editarse");
    const code=input.code?.trim().toUpperCase(),name=input.name?.trim();
    if(code!==current.code)throw new BadRequestException("El código del período no puede modificarse");
    const roleModels=[...new Map((input.roleModels??[]).map(item=>[item.modelVersionId,item])).values()];
    if(!name||roleModels.length===0)throw new BadRequestException("Nombre y al menos un modelo por rol son obligatorios");
    const existingVersionIds=new Set(current.assessmentModels.map(item=>item.modelVersionId));
    const versions=await this.prisma.assessmentModelVersion.findMany({where:{id:{in:roleModels.map(item=>item.modelVersionId)}},include:{assessmentModel:{select:{roleId:true}}}});
    if(versions.length!==roleModels.length||versions.some(version=>(version.status!=="PUBLISHED"&&!existingVersionIds.has(version.id))||roleModels.find(item=>item.modelVersionId===version.id)?.roleId!==version.assessmentModel.roleId))throw new BadRequestException("Los modelos seleccionados no corresponden a versiones publicadas de sus roles");
    const configurationVersion=input.configurationVersion?.trim()||([...new Set(versions.map(item=>item.version))].length===1?versions[0].version:"POR_ROL");
    const dates={startDate:new Date(input.startDate),endDate:new Date(input.endDate),selfAssessmentOpensAt:new Date(input.selfAssessmentOpensAt),selfAssessmentClosesAt:new Date(input.selfAssessmentClosesAt),calibrationClosesAt:new Date(input.calibrationClosesAt)};
    if(Object.values(dates).some(date=>Number.isNaN(date.getTime())))throw new BadRequestException("Todas las fechas del período son obligatorias y deben ser válidas");
    this.periods.validateDates(dates);
    const overlap=await this.prisma.period.findFirst({where:{id:{not:id},status:{code:{not:"CANCELADO"}},startDate:{lte:dates.endDate},endDate:{gte:dates.startDate}},select:{name:true}});
    if(overlap)throw new BadRequestException(`La ventana de trabajo se cruza con el período ${overlap.name}`);
    return this.prisma.$transaction(async tx=>{
      const oldValue={...this.snapshot(current),roleModels:current.assessmentModels};
      const period=await tx.period.update({where:{id},data:{name,...dates,configurationVersion},include:{status:{select:{code:true,name:true}},_count:{select:{selfAssessments:true,roleMaturities:true}}}});
      await tx.periodAssessmentModel.deleteMany({where:{periodId:id}});
      await tx.periodAssessmentModel.createMany({data:roleModels.map(item=>({periodId:id,roleId:item.roleId,modelVersionId:item.modelVersionId,active:true}))});
      await tx.audit.create({data:{occurredAt:new Date(),userId:administratorId,action:"UPDATE",entity:"MATURITY_PERIOD",recordId:id,oldValue,newValue:{...this.snapshot(period),roleModels},result:"OK",origin:"WEB"}});
      return period;
    });
  }

  async transitionPeriod(id: string, nextValue: string,administratorId:string) {
    const statuses: MaturityPeriodStatus[] = ["PLANIFICADO", "AUTOEVALUACION", "CALIBRACION", "CERRADO", "CANCELADO"];
    if (!statuses.includes(nextValue as MaturityPeriodStatus)) throw new BadRequestException("Estado de período inválido");
    const next = nextValue as MaturityPeriodStatus;
    return this.prisma.$transaction(async (tx) => {
      const period = await tx.period.findUnique({ where: { id }, include: { status: { select: { code: true } } } });
      if (!period) throw new NotFoundException("No se encontró el período");
      const current = period.status.code as MaturityPeriodStatus;
      this.periods.validateTransition(current, next);
      if (next === "AUTOEVALUACION") {
        const configuredModels=await tx.periodAssessmentModel.findMany({where:{periodId:id,active:true},select:{modelVersion:{select:{status:true}}}});
        if(configuredModels.length===0)throw new BadRequestException("No se puede abrir la autoevaluación: el período no tiene modelos por rol");
        if(configuredModels.some(item=>item.modelVersion.status==="DRAFT"))throw new BadRequestException("No se puede abrir la autoevaluación: los modelos no pueden estar en borrador");
        const anotherOpen = await tx.period.count({ where: { id: { not: id }, active: true, status: { code: "AUTOEVALUACION", catalog: { code: "ESTADO_PERIODO_MADUREZ" } } } });
        if (anotherOpen > 0) throw new BadRequestException("Ya existe otro período con la autoevaluación abierta");
        const snapshotCount=await tx.periodRoleEligibility.count({where:{periodId:id}});
        if(snapshotCount===0){
          const eligibleAssignments=await tx.personRole.findMany({where:{deletedAt:null,...this.assignmentWindowWhere(period),role:{periodAssessmentModels:{some:{periodId:id,active:true}}}},select:{id:true,personId:true,roleId:true,teamId:true,startDate:true,endDate:true}});
          if(eligibleAssignments.length)await tx.periodRoleEligibility.createMany({data:eligibleAssignments.map(item=>({periodId:id,personRoleId:item.id,personId:item.personId,roleId:item.roleId,teamId:item.teamId,assignmentStartDate:item.startDate,assignmentEndDate:item.endDate}))});
        }
        const teamSnapshotCount=await tx.periodTeamEligibility.count({where:{periodId:id}});
        if(teamSnapshotCount===0){
          const eligibleTeams=await tx.team.findMany({where:{status:{code:"ACTIVO"}},select:{id:true}});
          if(eligibleTeams.length)await tx.periodTeamEligibility.createMany({data:eligibleTeams.map(item=>({periodId:id,teamId:item.id}))});
        }
        const { configured, cases } = await this.proposedTeamReviews(id, period.startDate, period.endDate, tx);
        const invalid = cases.filter(item => item.issues.length);
        if (invalid.length) throw new BadRequestException(`Hay ${invalid.length} casos con evaluadores por resolver. Revisa «Evaluadores por equipo» antes de abrir el período.`);
        if (configured.size) {
          await tx.periodAssessmentModel.updateMany({ where: { periodId: id, active: true, roleId: { in: [...configured] } }, data: { usesTeamReviewRules: true } });
          const frozenCases = cases.map(item => ({ id: randomUUID(), item }));
          await tx.maturityTeamCase.createMany({ data: frozenCases.map(({ id: caseId, item }) => ({
            id: caseId, periodId: id, personId: item.personId, roleId: item.roleId, assignmentIds: item.assignmentIds, teams: item.teams,
          })) });
          await tx.maturityTeamReview.createMany({ data: frozenCases.flatMap(({ id: caseId, item }) =>
            item.reviewers.map(reviewer => ({ ...reviewer, caseId }))) });
        }
        const population=await this.periodPopulation(id,tx);
        if(population.eligibleRoles===0)throw new BadRequestException("No se puede abrir la autoevaluación: no existen personas y roles elegibles");
      }
      if(next==="CALIBRACION"){
        const population=await this.periodPopulation(id,tx);
        if(population.pendingSubmission)throw new BadRequestException(`No se puede iniciar la calibración: faltan ${population.pendingSubmission} autoevaluaciones`);
        if(population.pendingLeader)throw new BadRequestException(`No se puede iniciar la calibración: faltan ${population.pendingLeader} evaluaciones externas`);
      }
      if (next === "CERRADO") {
        const population=await this.periodPopulation(id,tx);
        if (population.pendingCalibration > 0) throw new BadRequestException(`No se puede cerrar: quedan ${population.pendingCalibration} calibraciones pendientes`);
      }
      const status = await tx.catalogValue.findFirst({ where: { code: next, active: true, catalog: { code: "ESTADO_PERIODO_MADUREZ", active: true } }, select: { id: true } });
      if (!status) throw new BadRequestException(`Falta configurar ESTADO_PERIODO_MADUREZ.${next}`);
      const updated=await tx.period.update({ where: { id }, data: { statusId: status.id, active: !["CERRADO", "CANCELADO"].includes(next) }, include: { status: { select: { code: true, name: true } }, _count: { select: { selfAssessments: true, roleMaturities: true } } } });
      await tx.audit.create({data:{occurredAt:new Date(),userId:administratorId,action:"STATUS_CHANGE",entity:"MATURITY_PERIOD",recordId:id,oldValue:this.snapshot(period),newValue:this.snapshot(updated),result:"OK",origin:"WEB"}});
      return updated;
    }, { isolationLevel: "Serializable" });
  }

  async reopenPeriodForCalibration(id:string,justification:string,administratorId:string){
    const reason=justification?.trim();
    if(!reason||reason.length<10)throw new BadRequestException("La justificación de reapertura debe tener al menos 10 caracteres");
    return this.prisma.$transaction(async tx=>{
      const period=await tx.period.findUnique({where:{id},include:{status:{select:{code:true,name:true}}}});
      if(!period)throw new NotFoundException("No se encontró el período");
      if(period.status.code!=="CERRADO")throw new BadRequestException("Solo puede reabrirse un período cerrado");
      const status=await tx.catalogValue.findFirst({where:{code:"CALIBRACION",active:true,catalog:{code:"ESTADO_PERIODO_MADUREZ",active:true}},select:{id:true}});
      if(!status)throw new BadRequestException("Falta configurar ESTADO_PERIODO_MADUREZ.CALIBRACION");
      const updated=await tx.period.update({where:{id},data:{statusId:status.id,active:true},include:{status:{select:{code:true,name:true}},_count:{select:{selfAssessments:true,roleMaturities:true}}}});
      await tx.audit.create({data:{occurredAt:new Date(),userId:administratorId,action:"REOPEN_FOR_CALIBRATION",entity:"MATURITY_PERIOD",recordId:id,oldValue:this.snapshot(period),newValue:{...this.snapshot(updated),justification:reason},result:"OK",origin:"WEB"}});
      return updated;
    });
  }

  async listConfiguration() {
    this.prisma.requireConnection();
    return this.prisma.maturityDimension.findMany({
      orderBy: [{ sortOrder: "asc" }, { name: "asc" }],
      include: {
        behaviors: {
          orderBy: [{ sortOrder: "asc" }, { code: "asc" }],
          include: {
            roles: {
              where: { active: true },
              include: { role: { select: { id: true, sourceId: true, name: true } } },
            },
          },
        },
      },
    });
  }

  async listAssessmentModels() {
    this.prisma.requireConnection();
    return this.prisma.assessmentModel.findMany({
      orderBy: { role: { name: "asc" } },
      include: {
        role: { select: { id: true, sourceId: true, name: true } },
        versions: {
          orderBy: { createdAt: "desc" },
          include: {
            sections: {
              orderBy: { sortOrder: "asc" },
              include: {
                responseScale: { include: { options: { where: { active: true }, orderBy: { sortOrder: "asc" } } } },
                dimensions: {
                  where: { active: true },
                  orderBy: { sortOrder: "asc" },
                  include: { items: { where: { active: true }, orderBy: { sortOrder: "asc" }, include: { maturityLevel: { select: { code: true, name: true } } } } },
                },
              },
            },
          },
        },
      },
    });
  }

  async listAssessmentModelOptions(){
    this.prisma.requireConnection();
    const [scales,levels]=await Promise.all([
      this.prisma.responseScale.findMany({where:{active:true},include:{options:{where:{active:true},orderBy:{sortOrder:"asc"}}},orderBy:{name:"asc"}}),
      this.prisma.catalogValue.findMany({where:{active:true,catalog:{code:"NIVEL_MADUREZ",active:true}},select:{id:true,code:true,name:true,sortOrder:true},orderBy:{sortOrder:"asc"}}),
    ]);
    return{scales,levels};
  }

  async createAssessmentModel(input:{roleId:string;code:string;name:string;version:string},administratorId:string){
    const roleId=input.roleId?.trim(),code=input.code?.trim().toUpperCase().replace(/[^A-Z0-9]+/g,"_"),name=input.name?.trim(),version=input.version?.trim();
    if(!roleId||!code||!name||!version)throw new BadRequestException("Rol, código, nombre y versión son obligatorios");
    try{return await this.prisma.$transaction(async tx=>{
      const model=await tx.assessmentModel.create({data:{roleId,code,name,versions:{create:{version,status:"DRAFT"}}},include:{versions:true,role:{select:{id:true,sourceId:true,name:true}}}});
      await tx.audit.create({data:{occurredAt:new Date(),userId:administratorId,action:"CREATE",entity:"ASSESSMENT_MODEL",recordId:model.id,newValue:this.snapshot(model),result:"OK",origin:"WEB"}});
      return model;
    })}catch(error:unknown){if(typeof error==="object"&&error&&"code" in error&&error.code==="P2002")throw new BadRequestException("El rol o código ya tiene un modelo de madurez");throw error}
  }

  async createAssessmentModelVersion(modelId:string,input:{version:string;cloneFromVersionId?:string},administratorId:string){
    const version=input.version?.trim();if(!version)throw new BadRequestException("La versión es obligatoria");
    const source=input.cloneFromVersionId?await this.prisma.assessmentModelVersion.findFirst({where:{id:input.cloneFromVersionId,assessmentModelId:modelId},include:{sections:{orderBy:{sortOrder:"asc"},include:{dimensions:{orderBy:{sortOrder:"asc"},include:{items:{orderBy:{sortOrder:"asc"}}}}}}}}):null;
    if(input.cloneFromVersionId&&!source)throw new BadRequestException("La versión base no pertenece al modelo");
    try{return await this.prisma.$transaction(async tx=>{
      const created=await tx.assessmentModelVersion.create({data:{assessmentModelId:modelId,version,status:"DRAFT",calculationMethod:source?.calculationMethod??"WEIGHTED_SECTIONS",sections:source?{create:source.sections.map(section=>({responseScaleId:section.responseScaleId,code:section.code,name:section.name,type:section.type,weight:section.weight,sortOrder:section.sortOrder,dimensions:{create:section.dimensions.map(dimension=>({code:dimension.code,name:dimension.name,description:dimension.description,weight:dimension.weight,sortOrder:dimension.sortOrder,items:{create:dimension.items.map(item=>({behaviorId:item.behaviorId,responseScaleId:item.responseScaleId,maturityLevelId:item.maturityLevelId,code:item.code,statement:item.statement,helpText:item.helpText,weight:item.weight,required:item.required,sortOrder:item.sortOrder}))}}))}}))}:undefined},include:{sections:true}});
      await tx.audit.create({data:{occurredAt:new Date(),userId:administratorId,action:"CREATE",entity:"ASSESSMENT_MODEL_VERSION",recordId:created.id,newValue:this.snapshot(created),result:"OK",origin:"WEB"}});return created;
    })}catch(error:unknown){if(typeof error==="object"&&error&&"code" in error&&error.code==="P2002")throw new BadRequestException("Ya existe esa versión para el modelo");throw error}
  }

  private validateModelDefinition(input:ModelDefinitionInput){
    if(!Array.isArray(input.sections)||input.sections.length===0)throw new BadRequestException("El modelo debe tener al menos una sección");
    const sectionCodes=new Set<string>();
    for(const section of input.sections){section.code=section.code?.trim().toUpperCase().replace(/[^A-Z0-9]+/g,"_");section.name=section.name?.trim();if(!section.code||!section.name||!section.responseScaleId||!section.type||section.weight<=0)throw new BadRequestException("Cada sección requiere código, nombre, tipo, escala y peso positivo");if(sectionCodes.has(section.code))throw new BadRequestException(`Código de sección duplicado: ${section.code}`);sectionCodes.add(section.code);if(!section.dimensions?.length)throw new BadRequestException(`La sección ${section.name} debe tener al menos una dimensión`);const dimensionCodes=new Set<string>();for(const dimension of section.dimensions){dimension.code=dimension.code?.trim().toUpperCase().replace(/[^A-Z0-9]+/g,"_");dimension.name=dimension.name?.trim();if(!dimension.code||!dimension.name||dimension.weight<=0)throw new BadRequestException(`Cada dimensión de ${section.name} requiere código, nombre y peso positivo`);if(dimensionCodes.has(dimension.code))throw new BadRequestException(`Código de dimensión duplicado en ${section.name}: ${dimension.code}`);dimensionCodes.add(dimension.code);if(!dimension.items?.length)throw new BadRequestException(`La dimensión ${dimension.name} debe tener al menos una pregunta`);if(dimension.items.some(item=>!item.behaviorId||item.weight<=0))throw new BadRequestException(`Cada pregunta de ${dimension.name} requiere un comportamiento y peso positivo`);if(new Set(dimension.items.map(item=>item.behaviorId)).size!==dimension.items.length)throw new BadRequestException(`Hay preguntas repetidas en ${dimension.name}`)}}
  }

  async saveAssessmentModelVersion(versionId:string,input:ModelDefinitionInput,administratorId:string){
    this.validateModelDefinition(input);
    const current=await this.prisma.assessmentModelVersion.findUnique({where:{id:versionId},include:{assessmentModel:{select:{roleId:true}}}});if(!current)throw new NotFoundException("No se encontró la versión");if(current.status!=="DRAFT")throw new BadRequestException("Solo puede editarse una versión en borrador");
    const behaviorIds=[...new Set(input.sections.flatMap(section=>section.dimensions.flatMap(dimension=>dimension.items.map(item=>item.behaviorId))))];
    const scaleIds=[...new Set(input.sections.flatMap(section=>[section.responseScaleId,...section.dimensions.flatMap(dimension=>dimension.items.map(item=>item.responseScaleId).filter((id):id is string=>Boolean(id)))]))];
    const [behaviorRows,scaleCount]=await Promise.all([this.prisma.observableBehavior.findMany({where:{id:{in:behaviorIds},active:true,roles:{some:{roleId:current.assessmentModel.roleId,active:true}}},select:{id:true,code:true,statement:true,helpText:true}}),this.prisma.responseScale.count({where:{id:{in:scaleIds},active:true}})]);
    if(behaviorRows.length!==behaviorIds.length)throw new BadRequestException("Una o más preguntas no están activas o no corresponden al rol del modelo");if(scaleCount!==scaleIds.length)throw new BadRequestException("Una o más escalas no están activas");const behaviorMap=new Map(behaviorRows.map(item=>[item.id,item]));
    return this.prisma.$transaction(async tx=>{
      const sectionIds=(await tx.assessmentSection.findMany({where:{modelVersionId:versionId},select:{id:true}})).map(item=>item.id);
      const dimensionIds=(await tx.assessmentDimensionVersion.findMany({where:{sectionId:{in:sectionIds}},select:{id:true}})).map(item=>item.id);
      await tx.assessmentItemVersion.deleteMany({where:{dimensionId:{in:dimensionIds}}});
      await tx.assessmentDimensionVersion.deleteMany({where:{sectionId:{in:sectionIds}}});
      await tx.assessmentSection.deleteMany({where:{modelVersionId:versionId}});
      for(const [sectionIndex,section] of input.sections.entries()){
        await tx.assessmentSection.create({data:{
          modelVersionId:versionId,responseScaleId:section.responseScaleId,code:section.code,name:section.name,type:section.type,weight:section.weight,sortOrder:sectionIndex,
          dimensions:{create:section.dimensions.map((dimension,dimensionIndex)=>({
            code:dimension.code,name:dimension.name,description:dimension.description?.trim()||null,weight:dimension.weight,sortOrder:dimensionIndex,
            items:{create:dimension.items.map((item,itemIndex)=>{const behavior=behaviorMap.get(item.behaviorId)!;return{behaviorId:item.behaviorId,responseScaleId:item.responseScaleId||null,maturityLevelId:item.maturityLevelId||null,code:behavior.code,statement:behavior.statement,helpText:behavior.helpText,weight:item.weight,required:item.required!==false,sortOrder:itemIndex}})},
          }))},
        }});
      }
      await tx.audit.create({data:{occurredAt:new Date(),userId:administratorId,action:"UPDATE",entity:"ASSESSMENT_MODEL_VERSION",recordId:versionId,oldValue:this.snapshot(current),newValue:this.snapshot(input),result:"OK",origin:"WEB"}});
      return tx.assessmentModelVersion.findUnique({where:{id:versionId},include:{sections:{include:{dimensions:{include:{items:true}}}}}});
    });
  }

  async publishAssessmentModelVersion(versionId:string,administratorId:string){
    const version=await this.prisma.assessmentModelVersion.findUnique({where:{id:versionId},include:{sections:{include:{dimensions:{include:{items:true}}}},assessmentModel:true}});if(!version)throw new NotFoundException("No se encontró la versión");if(version.status!=="DRAFT")throw new BadRequestException("Solo puede publicarse una versión en borrador");this.validateModelDefinition({sections:version.sections.map(section=>({code:section.code,name:section.name,type:section.type,weight:Number(section.weight),responseScaleId:section.responseScaleId,dimensions:section.dimensions.map(dimension=>({code:dimension.code,name:dimension.name,description:dimension.description??undefined,weight:Number(dimension.weight),items:dimension.items.map(item=>({behaviorId:item.behaviorId,weight:Number(item.weight),required:item.required,responseScaleId:item.responseScaleId,maturityLevelId:item.maturityLevelId}))}))}))});
    return this.prisma.$transaction(async tx=>{await tx.assessmentModelVersion.updateMany({where:{assessmentModelId:version.assessmentModelId,status:"PUBLISHED",id:{not:versionId}},data:{status:"RETIRED",validTo:new Date()}});const published=await tx.assessmentModelVersion.update({where:{id:versionId},data:{status:"PUBLISHED",publishedAt:new Date(),validFrom:new Date(),validTo:null}});await tx.audit.create({data:{occurredAt:new Date(),userId:administratorId,action:"PUBLISH",entity:"ASSESSMENT_MODEL_VERSION",recordId:versionId,oldValue:this.snapshot(version),newValue:this.snapshot(published),result:"OK",origin:"WEB"}});return published});
  }

  private versionedModel(periodId: string, roleId: string) {
    return this.prisma.periodAssessmentModel.findFirst({
      where: { periodId, roleId, active:true },
      include: {
        modelVersion: {
          include: {
            sections: {
              where: { active: true },
              orderBy: { sortOrder: "asc" },
              include: {
                responseScale: { include: { options: { where: { active: true }, orderBy: { sortOrder: "asc" } } } },
                dimensions: {
                  where: { active: true },
                  orderBy: { sortOrder: "asc" },
                  include: {
                    items: {
                      where: { active: true },
                      orderBy: { sortOrder: "asc" },
                      include: {
                        behavior: true,
                        responseScale: { include: { options: { where: { active: true }, orderBy: { sortOrder: "asc" } } } },
                        maturityLevel: { select: { code: true, name: true } },
                      },
                    },
                  },
                },
              },
            },
          },
        },
      },
    });
  }

  private evaluateVersionedAssessment(configured: NonNullable<Awaited<ReturnType<MaturityRepository["versionedModel"]>>>, inputAnswers: SubmitSelfAssessment["answers"]) {
    const sections = configured.modelVersion.sections;
    const items = sections.flatMap(section => section.dimensions.flatMap(dimension =>
      dimension.items.map(item => ({ item, dimension, scale: item.responseScale ?? section.responseScale }))));
    const answers = new Map(inputAnswers.map(answer => [answer.behaviorId, answer]));
    if (items.length === 0 || answers.size !== items.length || inputAnswers.length !== items.length ||
        items.some(({ item }) => !answers.has(item.behaviorId))) {
      throw new BadRequestException("Se deben responder todos y únicamente los comportamientos aplicables al rol");
    }

    const selectedOptions = new Map<string, { id: string; value: number; positive: boolean }>();
    const levelGroups = new Map<string, { name: string; positive: number; total: number }>();
    for (const { item, scale } of items) {
      const answer = answers.get(item.behaviorId)!;
      const option = scale.options.find(candidate => Number(candidate.numericValue) === answer.score);
      if (!option) throw new BadRequestException(`La respuesta no pertenece a la escala configurada: ${item.statement}`);
      selectedOptions.set(item.id, { id: option.id, value: Number(option.numericValue), positive: option.isPositive });
      if (item.maturityLevel) {
        const { code, name } = item.maturityLevel;
        const group = levelGroups.get(code) ?? { name, positive: 0, total: 0 };
        group.total++;
        if (option.isPositive) group.positive++;
        levelGroups.set(code, group);
      }
    }

    const details: Array<{
      scopeType: "SECTION" | "DIMENSION" | "LEVEL" | "TOTAL";
      scopeCode: string; scopeName: string; score: number | null;
      positiveCount: number | null; responseCount: number; completionPercentage: number | null; weight: number;
    }> = [];
    const rounded = (value: number) => Math.round(value * 10_000) / 10_000;
    function weightedScore(entries: Array<{ score: number; weight: number }>) {
      const totalWeight = entries.reduce((sum, entry) => sum + entry.weight, 0);
      if (totalWeight <= 0) throw new BadRequestException("El modelo no tiene comportamientos activos con pesos válidos");
      return rounded(entries.reduce((sum, entry) => sum + entry.score * entry.weight, 0) / totalWeight);
    }
    const sectionScores = sections.map(section => {
      const dimensionScores = section.dimensions.map(dimension => {
        const weight = Number(dimension.weight);
        const score = weightedScore(dimension.items.map(item => ({ score: selectedOptions.get(item.id)!.value, weight: Number(item.weight) })));
        details.push({ scopeType: "DIMENSION", scopeCode: `${section.code}:${dimension.code}`, scopeName: dimension.name,
          score, positiveCount: null, responseCount: dimension.items.length, completionPercentage: null, weight });
        return { score, weight };
      });
      const score = weightedScore(dimensionScores);
      const weight = Number(section.weight);
      details.push({ scopeType: "SECTION", scopeCode: section.code, scopeName: section.name, score, positiveCount: null,
        responseCount: section.dimensions.reduce((total, dimension) => total + dimension.items.length, 0), completionPercentage: null, weight });
      return { score, weight };
    });
    for (const [code, group] of levelGroups) {
      details.push({ scopeType: "LEVEL", scopeCode: code, scopeName: group.name, score: null,
        positiveCount: group.positive, responseCount: group.total, completionPercentage: rounded(group.positive / group.total), weight: 1 });
    }
    const resultScore = weightedScore(sectionScores);
    details.push({ scopeType: "TOTAL", scopeCode: "GLOBAL", scopeName: "Puntaje global", score: resultScore,
      positiveCount: null, responseCount: items.length, completionPercentage: null, weight: 1 });
    return { items, answers, selectedOptions, details, resultScore };
  }

  async createDimension(input: { code: string; name: string; description?: string; weight: number }, administratorId: string) {
    if (!input.code.trim() || !input.name.trim() || input.weight <= 0) throw new BadRequestException("Código, nombre y peso positivo son obligatorios");
    return this.prisma.$transaction(async tx => { const row = await tx.maturityDimension.create({ data: { code: input.code.trim().toUpperCase().replace(/[^A-Z0-9]+/g, "_"), name: input.name.trim(), description: input.description?.trim() || null, weight: input.weight } }); await tx.audit.create({data:{occurredAt:new Date(),userId:administratorId,action:"CREATE",entity:"MATURITY_DIMENSION",recordId:row.id,newValue:this.snapshot(row),result:"OK",origin:"WEB"}}); return row; });
  }

  async updateDimension(id: string, input: { name?: string; description?: string; weight?: number; active?: boolean }, administratorId: string) {
    if (input.weight !== undefined && input.weight <= 0) throw new BadRequestException("El peso debe ser positivo");
    const current=await this.prisma.maturityDimension.findUnique({where:{id}});if(!current)throw new NotFoundException("No se encontró la dimensión");
    try { return await this.prisma.$transaction(async tx=>{const row=await tx.maturityDimension.update({ where: { id }, data: { name: input.name?.trim(), description: input.description?.trim(), weight: input.weight, active: input.active } });await tx.audit.create({data:{occurredAt:new Date(),userId:administratorId,action:"UPDATE",entity:"MATURITY_DIMENSION",recordId:id,oldValue:this.snapshot(current),newValue:this.snapshot(row),result:"OK",origin:"WEB"}});return row}); }
    catch { throw new NotFoundException("No se encontró la dimensión"); }
  }

  async createBehavior(input: { dimensionId: string; code: string; statement: string; helpText?: string; weight: number; roleIds: string[] }, administratorId: string) {
    if (!input.dimensionId || !input.code.trim() || !input.statement.trim() || input.weight <= 0 || input.roleIds.length === 0) throw new BadRequestException("Dimensión, código, comportamiento, peso y roles son obligatorios");
    const roles = [...new Set(input.roleIds)];
    const existingRoles = await this.prisma.role.count({ where: { id: { in: roles } } });
    if (existingRoles !== roles.length) throw new BadRequestException("Uno o más roles no existen");
    return this.prisma.$transaction(async tx => {const row=await tx.observableBehavior.create({ data: { dimensionId: input.dimensionId, code: input.code.trim().toUpperCase().replace(/[^A-Z0-9]+/g, "_"), statement: input.statement.trim(), helpText: input.helpText?.trim() || null, weight: input.weight, roles: { create: roles.map((roleId) => ({ roleId })) } }, include: { roles: true } });await tx.audit.create({data:{occurredAt:new Date(),userId:administratorId,action:"CREATE",entity:"OBSERVABLE_BEHAVIOR",recordId:row.id,newValue:this.snapshot(row),result:"OK",origin:"WEB"}});return row});
  }

  async updateBehavior(id: string, input: { statement?: string; helpText?: string; weight?: number; active?: boolean; roleIds?: string[] }, administratorId: string) {
    if (input.weight !== undefined && input.weight <= 0) throw new BadRequestException("El peso debe ser positivo");
    return this.prisma.$transaction(async (tx) => {
      const behavior = await tx.observableBehavior.findUnique({ where: { id } });
      if (!behavior) throw new NotFoundException("No se encontró el comportamiento");
      if (input.roleIds) {
        const roles = [...new Set(input.roleIds)];
        if (!roles.length) throw new BadRequestException("Debe seleccionar al menos un rol");
        await tx.observableBehaviorRole.deleteMany({ where: { behaviorId: id } });
        await tx.observableBehaviorRole.createMany({ data: roles.map((roleId) => ({ behaviorId: id, roleId })) });
      }
      const row=await tx.observableBehavior.update({ where: { id }, data: { statement: input.statement?.trim(), helpText: input.helpText?.trim(), weight: input.weight, active: input.active },include:{roles:true} });await tx.audit.create({data:{occurredAt:new Date(),userId:administratorId,action:"UPDATE",entity:"OBSERVABLE_BEHAVIOR",recordId:id,oldValue:this.snapshot(behavior),newValue:this.snapshot(row),result:"OK",origin:"WEB"}});return row;
    });
  }

  async listPendingCalibrations() {
    this.prisma.requireConnection();
    const rows=await this.prisma.roleMaturity.findMany({
      where: { calibratedAt: null, selfAssessmentId: { not: null } },
      orderBy: [{role:{name:"asc"}},{person:{names:"asc"}},{evaluatedAt:"desc"}],
      include: {
        level: { select: { code: true, name: true } },
        period: { select: { id: true, code: true, name: true } },
        person: { select: { id: true, dni: true, names: true } },
        role: { select: { id: true, sourceId: true, name: true } },
      },
    });
    return this.calibrationRows(rows);
  }

  async listCalibrations(){
    this.prisma.requireConnection();
    const rows=await this.prisma.roleMaturity.findMany({where:{selfAssessmentId:{not:null}},orderBy:[{role:{name:"asc"}},{person:{names:"asc"}},{evaluatedAt:"desc"}],include:{level:{select:{code:true,name:true}},period:{select:{id:true,code:true,name:true,status:{select:{code:true,name:true}}}},selfAssessment:{select:{configurationVersion:true,requiresLeaderReview:true,teamCase:{select:{reviewers:{select:{submittedAt:true}}}},leaderReview:{select:{submittedAt:true}},submissionMode:true,assistanceReason:true,submittedBy:{select:{name:true,email:true}},modelVersion:{select:{id:true,version:true,assessmentModel:{select:{name:true}}}}}},person:{select:{id:true,dni:true,names:true}},role:{select:{id:true,sourceId:true,name:true}}}});
    return this.calibrationRows(rows);
  }

  private async calibrationRows<T extends {personId:string;roleId:string}>(rows:T[]){
    const periodIds=[...new Set(rows.map(row=>(row as T&{periodId?:string}).periodId).filter((id):id is string=>Boolean(id)))];
    const[assignments,periods]=await Promise.all([
      this.prisma.personRole.findMany({where:{deletedAt:null,developmentPathMode:"STANDARD",OR:rows.map(row=>({personId:row.personId,roleId:row.roleId}))},include:{team:true}}),
      this.prisma.period.findMany({where:{id:{in:periodIds}},select:{id:true,startDate:true,endDate:true}}),
    ]);
    const periodById=new Map(periods.map(period=>[period.id,period]));
    return rows.map(row=>{const periodId=(row as T&{periodId?:string}).periodId,period=periodId?periodById.get(periodId):undefined;const teams=assignments.filter(item=>item.personId===row.personId&&item.roleId===row.roleId&&(!period||this.assignmentOverlapsPeriod(item,period)));return{...row,teamIds:teams.map(item=>item.teamId),team:teams.map(item=>item.team.sourceId).join(", ")||"Sin equipo en la ventana"}});
  }

  async teamMaturityOptions(teamIds:string[]|null=null){
    const[activeTeams,periods,snapshots]=await Promise.all([
      this.prisma.team.findMany({where:{status:{code:"ACTIVO"},id:teamIds===null?undefined:{in:teamIds}},include:{program:true},orderBy:{sourceId:"asc"}}),
      this.prisma.period.findMany({where:{status:{code:{not:"CANCELADO"}}},include:{status:true},orderBy:{startDate:"desc"}}),
      this.prisma.periodTeamEligibility.findMany({select:{periodId:true,teamId:true,team:{select:{id:true,name:true,sourceId:true}}}}),
    ]);
    const teamsById=new Map<string, { id: string; name: string; sourceId: string }>(activeTeams.map(team=>[team.id,team]));
    const allowedTeamIds=teamIds===null?null:new Set(teamIds);
    const activeTeamIds=activeTeams.map(team=>team.id);
    const snapshotIdsByPeriod=new Map<string,string[]>();
    for(const snapshot of snapshots){
      const roster=snapshotIdsByPeriod.get(snapshot.periodId)??[];
      if(allowedTeamIds===null||allowedTeamIds.has(snapshot.teamId)){
        teamsById.set(snapshot.teamId,snapshot.team);
        roster.push(snapshot.teamId);
      }
      snapshotIdsByPeriod.set(snapshot.periodId,roster);
    }
    return{
      teams:[...teamsById.values()].sort((a,b)=>a.sourceId.localeCompare(b.sourceId,"es",{numeric:true})).map(x=>({id:x.id,label:`${x.sourceId} · ${x.name}`})),
      periods:periods.map(x=>({id:x.id,label:x.name,code:x.code,active:x.active,status:x.status.code,teamIds:snapshotIdsByPeriod.get(x.id)??activeTeamIds})),
    };
  }

  async listTeamMaturities(filters:{periodId?:string;teamId?:string},teamIds:string[]|null=null){
    const teamId=teamIds===null?filters.teamId||undefined:{in:teamIds,...(filters.teamId?{equals:filters.teamId}:{})};
    return this.prisma.teamMaturity.findMany({where:{periodId:filters.periodId||undefined,teamId},include:{team:{include:{program:true}},period:true,level:true},orderBy:[{period:{startDate:"desc"}},{team:{sourceId:"asc"}}]});
  }

  async saveTeamMaturity(input:{teamId:string;periodId:string;score:number;comments?:string},administratorId:string){
    if(!Number.isFinite(input.score)||input.score<0||input.score>2)throw new BadRequestException("El puntaje del equipo debe estar entre 0 y 2");
    const[team,period,teamSnapshotCount]=await Promise.all([this.prisma.team.findUnique({where:{id:input.teamId},include:{status:true}}),this.prisma.period.findUnique({where:{id:input.periodId},include:{status:true}}),this.prisma.periodTeamEligibility.count({where:{periodId:input.periodId}})]);if(!team||!period)throw new NotFoundException("No se encontró el equipo o período");if(period.status.code==="CANCELADO")throw new BadRequestException("No se puede evaluar un período cancelado");
    if(teamSnapshotCount){const eligible=await this.prisma.periodTeamEligibility.findUnique({where:{periodId_teamId:{periodId:input.periodId,teamId:input.teamId}},select:{id:true}});if(!eligible)throw new BadRequestException("El equipo no pertenece a la población congelada del período");}
    else if(team.status.code!=="ACTIVO")throw new BadRequestException("El equipo no está activo ni pertenece a una población congelada");
    const level=this.scoring.levelFor(input.score,{trainedPerson:false,facilitatedCamp:false,teamIsOfficial:false});
    const levelId=await this.catalogValueId("NIVEL_MADUREZ",level);
    return this.prisma.$transaction(async tx=>{const current=await tx.teamMaturity.findUnique({where:{teamId_periodId:{teamId:input.teamId,periodId:input.periodId}}});const row=await tx.teamMaturity.upsert({where:{teamId_periodId:{teamId:input.teamId,periodId:input.periodId}},create:{teamId:input.teamId,periodId:input.periodId,evaluatedAt:new Date(),score:input.score,levelId,comments:input.comments?.trim()||null},update:{evaluatedAt:new Date(),score:input.score,levelId,comments:input.comments?.trim()||null},include:{team:true,period:true,level:true}});await tx.audit.create({data:{occurredAt:new Date(),userId:administratorId,action:current?"UPDATE":"CREATE",entity:"TEAM_MATURITY",recordId:row.id,oldValue:current?this.snapshot(current):undefined,newValue:this.snapshot(row),result:"OK",origin:"WEB"}});return row});
  }


  async maturityPopulation(periodId: string, teamIds: string[] | null) {
    const period = await this.prisma.period.findUnique({
      where: { id: periodId },
      select: {
        assessmentModels: { where: { active: true }, select: { usesTeamReviewRules: true } },
        eligibilitySnapshot: { select: {
          personId: true, roleId: true,
          personRole: { select: {
            person: { select: { names: true, dni: true } },
            role: { select: { name: true } },
            team: { select: { id: true, sourceId: true } },
          } },
        } },
        selfAssessments: { select: {
          personId: true, roleId: true, submittedAt: true, requiresLeaderReview: true,
          leaderReview: { select: { submittedAt: true, score: true } },
        } },
        maturityTeamCases: { select: {
          personId: true, roleId: true, teams: true,
          person: { select: { names: true, dni: true } },
          role: { select: { name: true } },
          selfAssessment: { select: { submittedAt: true } },
          reviewers: { select: { submittedAt: true, score: true, teams: true } },
        } },
      },
    });
    if (!period) throw new NotFoundException("No se encontró el período");
    const key = (row: { personId: string; roleId: string }) => row.personId + ":" + row.roleId;
    if (period.eligibilitySnapshot.length) {
      const assignments = new Map<string, typeof period.eligibilitySnapshot>();
      for (const row of period.eligibilitySnapshot) {
        const entries = assignments.get(key(row)) ?? [];
        entries.push(row);
        assignments.set(key(row), entries);
      }
      const assessments = new Map(period.selfAssessments.map(item => [key(item), item]));
      const teamCases = new Map(period.maturityTeamCases.map(item => [key(item), item]));
      const cases = [...assignments.values()].flatMap(rows => {
        const [row] = rows;
        if (!row) return [];
        const teams = teamsInScope(rows.map(item => item.personRole.team), teamIds);
        if (teamIds !== null && !teams.length) return [];
        const assessment = assessments.get(key(row));
        const teamCase = teamCases.get(key(row));
        return [{
          personId: row.personId, person: row.personRole.person.names, personDni: row.personRole.person.dni,
          roleId: row.roleId, role: row.personRole.role.name, ...resultTeams(teams),
          selfSubmitted: Boolean(assessment?.submittedAt),
          reviewersPending: teamCase?.reviewers.filter(review => (teamIds === null || (review.teams as unknown as ReviewerTeam[]).some(team => teamIds.includes(team.teamId))) && (!review.submittedAt || review.score === null)).length
            ?? Number(Boolean(assessment?.requiresLeaderReview && (!assessment.leaderReview?.submittedAt || assessment.leaderReview.score === null))),
        }];
      });
      return { roster: "FROZEN", cases };
    }
    const allModelsFrozen = period.assessmentModels.length > 0 && period.assessmentModels.every(model => model.usesTeamReviewRules);
    const roster = allModelsFrozen ? "FROZEN" : period.maturityTeamCases.length ? "PARTIAL" : "UNAVAILABLE";
    const cases = period.maturityTeamCases.flatMap(item => {
      const teams = teamsInScope(item.teams as unknown as PeriodTeam[], teamIds);
      if (teamIds !== null && !teams.length) return [];
      return [{
        personId: item.personId, person: item.person.names, personDni: item.person.dni, roleId: item.roleId, role: item.role.name,
        ...resultTeams(teams),
        selfSubmitted: Boolean(item.selfAssessment?.submittedAt),
        reviewersPending: item.reviewers.filter(review => (teamIds === null || (review.teams as unknown as ReviewerTeam[]).some(team => teamIds.includes(team.teamId))) && (!review.submittedAt || review.score === null)).length,
      }];
    });
    return { roster, cases };
  }

  async maturityHistory(filters: { periodId?: string; teamId?: string }, teamIds: string[] | null = null) {
    const [teams, results, assignments, eligibility] = await Promise.all([
      this.listTeamMaturities(filters, teamIds),
      this.prisma.roleMaturity.findMany({
        where: { periodId: filters.periodId || undefined },
        include: {
          period: true, level: true, person: true, role: true,
          personRole: { select: { team: { select: { id: true, sourceId: true } } } },
          selfAssessment: { select: {
            submittedAt: true, requiresLeaderReview: true,
            teamCase: { select: { teams: true, reviewers: { select: { submittedAt: true, score: true, teams: true } } } },
            leaderReview: { select: { submittedAt: true, score: true } },
          } },
        },
        orderBy: [{ role: { name: "asc" } }, { person: { names: "asc" } }, { evaluatedAt: "desc" }],
      }),
      this.prisma.personRole.findMany({
        where: { deletedAt: null, developmentPathMode: "STANDARD", teamId: teamIds === null ? undefined : { in: teamIds } },
        select: { personId: true, roleId: true, startDate: true, endDate: true, team: { select: { id: true, sourceId: true } } },
      }),
      this.prisma.periodRoleEligibility.findMany({
        where: { periodId: filters.periodId || undefined },
        include: { personRole: { include: { person: true, role: true, team: { include: { program: true } }, status: true } } },
      }),
    ]);
    const assignmentMap = new Map<string, typeof assignments>();
    for (const assignment of assignments) {
      const key = assignment.personId + ":" + assignment.roleId;
      const related = assignmentMap.get(key) ?? [];
      related.push(assignment);
      assignmentMap.set(key, related);
    }
    const eligibleTeams = new Map<string, PeriodTeam[]>();
    for (const row of eligibility) {
      const key = row.periodId + ":" + row.personId + ":" + row.roleId;
      const related = eligibleTeams.get(key) ?? [];
      related.push(row.personRole.team);
      eligibleTeams.set(key, related);
    }

    const roles = results.flatMap(result => {
      const assessment = result.selfAssessment;
      const frozen = assessment?.teamCase;
      const key = result.personId + ":" + result.roleId;
      const periodTeams = eligibleTeams.get(result.periodId + ":" + key);
      const assignmentTeams = (assignmentMap.get(key) ?? [])
        .filter(item => this.assignmentOverlapsPeriod(item, result.period)).map(item => item.team);
      const linkedTeams = frozen
        ? frozen.teams as unknown as PeriodTeam[]
        : periodTeams ?? (assignmentTeams.length ? assignmentTeams : [result.personRole.team]);
      const scopedTeams = teamsInScope(linkedTeams, teamIds).filter(team => !filters.teamId || team.id === filters.teamId);
      if (!scopedTeams.length && (teamIds !== null || filters.teamId)) return [];
      const pending = frozen?.reviewers.filter(review => (teamIds === null || (review.teams as unknown as ReviewerTeam[]).some(team => teamIds.includes(team.teamId))) && (!review.submittedAt || review.score === null)).length
        ?? Number(Boolean(assessment?.requiresLeaderReview && (!assessment.leaderReview?.submittedAt || assessment.leaderReview.score === null)));
      return [{
        id: result.id, personId: result.personId, person: result.person.names, personDni: result.person.dni, roleId: result.roleId, role: result.role.name,
        ...resultTeams(scopedTeams),
        period: result.period.name, periodId: result.periodId, score: Number(result.score),
        selfAssessmentScore: result.selfAssessmentScore === null ? null : Number(result.selfAssessmentScore),
        selfSubmitted: Boolean(assessment?.submittedAt) || (!assessment && result.selfAssessmentScore !== null),
        reviewersPending: pending,
        calibratedScore: result.calibratedScore === null ? null : Number(result.calibratedScore),
        calibratedAt: result.calibratedAt?.toISOString() ?? null, legacyRecord: result.legacyRecord,
        level: result.level.name, evaluatedAt: result.evaluatedAt.toISOString().slice(0, 10),
      }];
    });
    return {
      teams: teams.map(row => ({
        id: row.id, teamId: row.teamId, team: row.team.sourceId, program: row.team.name, period: row.period.name,
        periodId: row.periodId, score: Number(row.score), level: row.level.name,
        evaluatedAt: row.evaluatedAt.toISOString().slice(0, 10), comments: row.comments,
      })),
      roles,
      eligibility: eligibility.filter(item => (teamIds === null || teamIds.includes(item.teamId)) && (!filters.teamId || filters.teamId === item.teamId))
        .map(({ periodId, personRole: assignment }) => ({
          periodId, id: assignment.id, person: assignment.person, status: assignment.status,
          role: { id: assignment.role.id, name: assignment.role.name },
          team: { id: assignment.team.id, sourceId: assignment.team.sourceId,
            program: { name: assignment.team.program?.name ?? assignment.team.name } },
        })),
    };
  }


  async assessmentPerson(userId: string) {
    const user = await this.prisma.user.findUnique({
      where: { id: userId },
      select: { person: { select: { id: true, status: { select: { code: true } } } } },
    });
    if (!user?.person || user.person.status.code !== "ACTIVO") {
      throw new ForbiddenException("Tu cuenta debe estar vinculada a una persona activa del Directorio");
    }
    return user.person.id;
  }

  async leaderOptions(search: string | undefined) {
    const term = search?.trim().slice(0, 120);
    return this.prisma.user.findMany({
      where: {
        status: { code: "ACTIVO" },
        profile: { code: "COLABORADOR" },
        person: { status: { code: "ACTIVO" } },
        OR: term ? [
          { person: { names: { contains: term, mode: "insensitive" } } },
          { email: { contains: term, mode: "insensitive" } },
        ] : undefined,
      },
      select: { id: true, email: true, person: { select: { id: true, names: true } } },
      orderBy: [{ person: { names: "asc" } }, { id: "asc" }],
      take: 30,
    });
  }

  async assignLeader(maturityId: string, leaderId: string, administratorId: string) {
    return this.prisma.$transaction(async tx => {
      const maturity = await tx.roleMaturity.findUnique({
        where: { id: maturityId },
        select: {
          period: { select: { status: { select: { code: true } } } },
          calibratedAt: true,
          selfAssessment: { select: { id: true, personId: true, requiresLeaderReview: true, submittedAt: true, leaderReview: true } },
        },
      });
      const assessment = maturity?.selfAssessment;
      if (!maturity || !assessment) throw new NotFoundException("No se encontró la autoevaluación");
      if (!assessment.submittedAt || !assessment.requiresLeaderReview || maturity.calibratedAt || maturity.period.status.code !== "AUTOEVALUACION") {
        throw new ConflictException("Este caso no admite la asignación de un líder");
      }
      const previous = assessment.leaderReview;
      if (previous?.submittedAt) throw new ConflictException("El líder ya envió su evaluación");
      const leader = await tx.user.findFirst({
        where: { id: leaderId, profile: { code: "COLABORADOR" }, status: { code: "ACTIVO" }, person: { id: { not: assessment.personId }, status: { code: "ACTIVO" } } },
        select: { id: true },
      });
      if (!leader) throw new BadRequestException("Selecciona una cuenta activa de Participante vinculada a otra persona");
      if (previous?.leaderId === leaderId) return { assessmentId: assessment.id };
      const row = await tx.maturityLeaderReview.upsert({
        where: { assessmentId: assessment.id },
        create: { assessmentId: assessment.id, leaderId },
        update: { leaderId, assignedAt: new Date() },
      });
      await tx.audit.create({ data: {
        userId: administratorId, occurredAt: new Date(), action: "ASSIGN_LEADER", entity: "MATURITY_LEADER_REVIEW",
        recordId: assessment.id, oldValue: previous ? { leaderId: previous.leaderId } : undefined,
        newValue: { leaderId: row.leaderId }, result: "OK", origin: "WEB",
      } });
      return { assessmentId: row.assessmentId };
    }, { isolationLevel: "Serializable" });
  }

  async leaderAssessments(leaderId: string) {
    const [rows, automatic] = await Promise.all([this.prisma.maturityLeaderReview.findMany({
      where: { leaderId },
      select: { assessmentId: true, submittedAt: true, assessment: { select: {
        person: { select: { names: true } }, role: { select: { name: true } },
        personRole: { select: { team: { select: { sourceId: true, name: true } } } },
        period: { select: { name: true, active: true, status: { select: { code: true } } } },
      } } },
      orderBy: [{ submittedAt: { sort: "asc", nulls: "first" } }, { assignedAt: "desc" }],
    }), this.prisma.maturityTeamReview.findMany({
      where: { reviewerId: leaderId, OR: [
        { submittedAt: { not: null } },
        { case: { period: { active: true, status: { code: "AUTOEVALUACION" } } } },
        { case: { period: { status: { code: { in: ["CERRADO", "CANCELADO"] } } }, selfAssessment: { is: { submittedAt: { not: null } } } } },
      ] },
      include: { case: { select: {
        person: { select: { names: true } }, role: { select: { name: true } },
        period: { select: { name: true, active: true, status: { select: { code: true } } } },
      } } },
      orderBy: [{ submittedAt: { sort: "asc", nulls: "first" } }, { id: "asc" }],
    })]);
    const legacy = rows.map(({ assessmentId, submittedAt, assessment }) => ({
      assessmentId, submittedAt, person: assessment.person.names, role: assessment.role.name,
      team: `${assessment.personRole.team.sourceId} · ${assessment.personRole.team.name}`,
      period: assessment.period.name, canSubmit: !submittedAt && acceptsEvaluations(assessment.period),
    }));
    return [...automatic.map(row => ({
      assessmentId: row.id, submittedAt: row.submittedAt, person: row.case.person.names, role: row.case.role.name,
      team: (row.teams as unknown as ReviewerTeam[]).map(team => `${team.team} (${team.role})`).join(", "),
      period: row.case.period.name, canSubmit: !row.submittedAt && acceptsEvaluations(row.case.period),
    })), ...legacy];
  }

  private async leaderAssessmentModel(assessmentId: string, leaderId: string) {
    const automatic = await this.prisma.maturityTeamReview.findUnique({
      where: { id: assessmentId, reviewerId: leaderId }, include: { case: { select: {
        periodId: true, roleId: true, person: { select: { names: true } }, role: { select: { name: true } },
        period: { select: { name: true, active: true, status: { select: { code: true } } } },
        selfAssessment: { select: { modelVersionId: true } },
      } } },
    });
    const legacy = automatic ? null : await this.prisma.maturityLeaderReview.findUnique({
      where: { assessmentId, leaderId }, include: { assessment: { select: {
        periodId: true, roleId: true, modelVersionId: true, submittedAt: true,
        person: { select: { names: true } }, role: { select: { name: true } },
        period: { select: { name: true, active: true, status: { select: { code: true } } } },
      } } },
    });
    const review = automatic ?? legacy;
    const subject = automatic?.case ?? legacy?.assessment;
    if (!review || !subject || (!automatic && !legacy?.assessment.submittedAt)) {
      throw new NotFoundException("No se encontró una evaluación asignada a tu cuenta");
    }
    const model = await this.versionedModel(subject.periodId, subject.roleId);
    const recordedModel = automatic?.case.selfAssessment?.modelVersionId ?? legacy?.assessment.modelVersionId;
    if (!model || model.modelVersion.status === "DRAFT" || (automatic && !model.usesTeamReviewRules) ||
        ((recordedModel || legacy) && model.modelVersionId !== recordedModel)) {
      throw new ConflictException("No se encontró la versión del modelo asignada para este período y rol");
    }
    return { review, subject, model, automatic: Boolean(automatic), teams: automatic ? automatic.teams as unknown as ReviewerTeam[] : [] };
  }

  async leaderAssessmentForm(assessmentId: string, leaderId: string) {
    const { review, subject, model, teams } = await this.leaderAssessmentModel(assessmentId, leaderId);
    return {
      person: subject.person.names, role: subject.role.name, period: subject.period.name,
      canSubmit: !review.submittedAt && acceptsEvaluations(subject.period),
      submittedAt: review.submittedAt, answers: review.answers, score: review.score, teams,
      dimensions: model.modelVersion.sections.flatMap(section => section.dimensions.map(dimension => ({
        id: dimension.id, name: dimension.name, section: section.name,
        behaviors: dimension.items.map(item => ({
          id: item.behaviorId, statement: item.statement, helpText: item.helpText,
          options: (item.responseScale ?? section.responseScale).options.map(option => ({ id: option.id, label: option.label, value: Number(option.numericValue) })),
        })),
      }))),
    };
  }

  async submitLeaderAssessment(assessmentId: string, leaderId: string, answers: SubmitSelfAssessment["answers"]) {
    const { review, subject, model, automatic } = await this.leaderAssessmentModel(assessmentId, leaderId);
    if (review.submittedAt || !acceptsEvaluations(subject.period)) {
      throw new ConflictException("La evaluación del líder ya fue enviada o el período no admite cambios");
    }
    const { resultScore } = this.evaluateVersionedAssessment(model, answers);
    const submittedAt = new Date();
    return this.prisma.$transaction(async tx => {
      const data = { score: resultScore, answers, submittedAt };
      const saved = automatic ? await tx.maturityTeamReview.updateMany({
        where: { id: assessmentId, reviewerId: leaderId, submittedAt: null, case: { period: { active: true, status: { code: "AUTOEVALUACION" } } } }, data,
      }) : await tx.maturityLeaderReview.updateMany({
        where: { assessmentId, leaderId, submittedAt: null, assessment: { period: { active: true, status: { code: "AUTOEVALUACION" } } } },
        data,
      });
      if (!saved.count) throw new ConflictException("Cambió el estado de la evaluación. Vuelve a cargarla");
      await tx.audit.create({ data: {
        userId: leaderId, occurredAt: submittedAt, action: "SUBMIT_LEADER_ASSESSMENT", entity: automatic ? "MATURITY_TEAM_REVIEW" : "MATURITY_LEADER_REVIEW",
        recordId: assessmentId, newValue: { score: resultScore, modelVersionId: model.modelVersionId }, result: "OK", origin: "WEB",
      } });
      return { assessmentId, score: resultScore, level: this.scoring.levelFor(resultScore), submittedAt };
    });
  }

  async getCalibration(id: string) {
    const maturity = await this.prisma.roleMaturity.findUnique({ where: { id }, include: { level: true, period: {include:{status:true}}, person:true,role:true,selfAssessment: { include: { teamCase:{include:{reviewers:{orderBy:{reviewerName:"asc"}}}}, leaderReview: { include: { leader: { select: { name: true, email: true } } } }, submittedBy:{select:{name:true,email:true}},modelVersion:{include:{assessmentModel:{select:{name:true}}}},responses: { orderBy: [{ dimensionCode: "asc" }, { behaviorId: "asc" }] }, resultDetails: { orderBy: [{ scopeType: "asc" }, { scopeCode: "asc" }] } } } } });
    if (!maturity) throw new NotFoundException("No se encontró la calibración");
    const eligibilityWhere=await this.assignmentEligibilityWhere(maturity.period);
    const [people,relatedAssignments] = await Promise.all([
      this.prisma.person.findMany({ select: { id: true, names: true }, orderBy: { names: "asc" } }),
      this.prisma.personRole.findMany({where:{deletedAt:null,personId:maturity.personId,roleId:maturity.roleId,...eligibilityWhere},include:{team:true},orderBy:{team:{sourceId:"asc"}}}),
    ]);
    const frozenTeams = maturity.selfAssessment?.teamCase?.teams as Array<{ id: string; sourceId: string; name: string }> | undefined;
    const teams = frozenTeams ?? relatedAssignments.map(item => item.team);
    const officialTeamMaturities=await this.prisma.teamMaturity.findMany({ where: { teamId: {in:teams.map(item=>item.id)}, periodId: maturity.periodId, level: { code: "OFICIAL" } }, select: { id: true,teamId:true } });
    const modelVersion=maturity.selfAssessment?.modelVersion;
    const leaderReview = maturity.selfAssessment?.leaderReview;
    const requiresLeaderReview = maturity.selfAssessment?.requiresLeaderReview ?? false;
    const teamCase = maturity.selfAssessment?.teamCase;
    const automaticReview = Boolean(teamCase);
    const reviewers = teamCase?.reviewers ?? [];
    const externalReviews = reviewers.map(row => ({ id: row.id, name: row.reviewerName, teams: row.teams, submittedAt: row.submittedAt, score: row.score===null?null:Number(row.score), answers: row.answers }));
    const externalReviewAverage = averageOfSubmittedReviews(reviewers);
    const awaitingLeader = automaticReview ? externalReviewAverage === null : requiresLeaderReview && (!leaderReview?.submittedAt || leaderReview.score === null);
    const integrityReason=!maturity.selfAssessment?"No existe una autoevaluación asociada":!modelVersion?"No se puede identificar la versión del modelo utilizada":awaitingLeader?automaticReview?"Faltan evaluaciones externas":"Falta la evaluación del líder":maturity.period.status.code!=="CALIBRACION"?"El período no se encuentra en etapa de calibración":null;
    return { id: maturity.id, personId:maturity.person.id,person: maturity.person.names, role: maturity.role.name, team: teams.map(item=>item.sourceId).join(", ")||"Sin equipo activo",teams:teams.map(item=>({id:item.id,label:`${item.sourceId} · ${item.name}`})), period: maturity.period.name,periodStatus:maturity.period.status.code,submission:maturity.selfAssessment?{mode:maturity.selfAssessment.submissionMode,reason:maturity.selfAssessment.assistanceReason,submittedBy:maturity.selfAssessment.submittedBy?.name??maturity.selfAssessment.submittedBy?.email??null}:null,model:modelVersion?{id:modelVersion.id,name:modelVersion.assessmentModel.name,version:modelVersion.version}:null,integrity:{canCalibrate:integrityReason===null,reason:integrityReason}, originalScore: Number(maturity.selfAssessmentScore ?? maturity.score), requiresLeaderReview, automaticReview, externalReviews, externalReviewAverage, leaderReview:leaderReview ? { leaderId:leaderReview.leaderId, leaderName:leaderReview.leader.name??leaderReview.leader.email, submittedAt:leaderReview.submittedAt, score:leaderReview.score===null?null:Number(leaderReview.score), answers:leaderReview.answers } : null, calibrationStrengths:maturity.calibrationStrengths, calibrationOpportunities:maturity.calibrationOpportunities, calibratedScore:maturity.calibratedScore===null?null:Number(maturity.calibratedScore),calibratedAt:maturity.calibratedAt,calibrationComments:maturity.calibrationComments, level: maturity.level.code, responses: maturity.selfAssessment?.responses.map((r) => ({ behaviorId: r.behaviorId, statement: r.behaviorStatement, score: Number(r.score), comments: r.comments, dimensionCode: r.dimensionCode, dimensionName: r.dimensionName })) ?? [], resultDetails:maturity.selfAssessment?.resultDetails.map(detail=>({scopeType:detail.scopeType,scopeCode:detail.scopeCode,scopeName:detail.scopeName,score:detail.score===null?null:Number(detail.score),positiveCount:detail.positiveCount,responseCount:detail.responseCount,completionPercentage:detail.completionPercentage===null?null:Number(detail.completionPercentage),weight:Number(detail.weight)}))??[], people:people.filter(person=>person.id!==maturity.person.id), officialTeamMaturities };
  }

  private async assessmentAssignments(period: { id: string; startDate: Date; endDate: Date }, teamIds: string[] | null, personId: string | null, allowAnyPerson: boolean) {
    const [links, eligibility] = await Promise.all([
      this.prisma.periodAssessmentModel.findMany({ where: { periodId: period.id, active: true }, select: { roleId: true } }),
      this.assignmentEligibilityWhere(period),
    ]);
    return this.prisma.personRole.findMany({
      where: {
        ...eligibility, deletedAt: null, personId: personId ?? undefined,
        person: personId === null && !allowAnyPerson ? { dni: { startsWith: "DEMO" } } : undefined,
        teamId: teamIds === null ? undefined : { in: teamIds },
        roleId: links.length ? { in: links.map(link => link.roleId) } : undefined,
      },
      include: { person: true, role: true, team: true },
      orderBy: [{ person: { names: "asc" } }, { role: { name: "asc" } }, { team: { sourceId: "asc" } }],
    });
  }

  async getSelfAssessmentForm(personRoleId?: string,teamIds:string[]|null=null,personId:string|null=null,allowAnyPerson=false) {
    this.prisma.requireConnection();
    const period = await this.prisma.period.findFirst({
      where: { active: true, status: { code: "AUTOEVALUACION", catalog: { code: "ESTADO_PERIODO_MADUREZ" } } },
      orderBy: { startDate: "desc" },
      include: { status: true },
    }) ?? await this.prisma.period.findFirst({ orderBy: { startDate: "desc" }, include: { status: true } });
    if (!period) throw new NotFoundException("No existe un período de madurez configurado");
    const assignments = await this.assessmentAssignments(period, teamIds, personId, allowAnyPerson);
    const requestedAssignment=personRoleId?assignments.find(item=>item.id===personRoleId):undefined;
    if(personRoleId&&!requestedAssignment)throw new NotFoundException("La asignación solicitada no está disponible");
    const personAssignments=assignments.filter(item=>item.personId===(requestedAssignment??assignments[0])?.personId);
    const roleAssignments=[...new Map(personAssignments.map(item=>[item.roleId,item])).values()];
    const assignment=requestedAssignment??roleAssignments[0];
    if (!assignment) throw new NotFoundException("No se encontró una asignación para autoevaluar");
    const submitted=await this.prisma.roleSelfAssessment.findMany({where:{periodId:period.id,personId:assignment.personId},select:{roleId:true,submittedAt:true,status:{select:{code:true,name:true}}}});
    const submittedByRole=new Map(submitted.map(item=>[item.roleId,item]));
    const configured=await this.versionedModel(period.id,assignment.roleId);
    if(configured?.active&&configured.modelVersion.status!=="DRAFT"){
      const dimensions=configured.modelVersion.sections.flatMap(section=>section.dimensions.map(dimension=>({
        id:dimension.id,code:dimension.code,name:dimension.name,description:dimension.description,
        section:{id:section.id,code:section.code,name:section.name,type:section.type,weight:Number(section.weight)},
        behaviors:dimension.items.map(item=>{const scale=item.responseScale??section.responseScale;return{
          id:item.behaviorId,itemVersionId:item.id,statement:item.statement,helpText:item.helpText,maturityLevel:item.maturityLevel,
          options:scale.options.map(option=>({id:option.id,code:option.code,label:option.label,value:Number(option.numericValue)})),
        }})
      })));
      return { personRoleId: assignment.id, person: assignment.person.names, role: assignment.role.name, team: personAssignments.filter(item=>item.roleId===assignment.roleId).map(item=>item.team.sourceId).join(", "), period: { id: period.id, code: period.code, name: period.name, active: period.active, status: period.status.code, configurationVersion: configured.modelVersion.version }, modelVersion:{id:configured.modelVersion.id,version:configured.modelVersion.version}, canSubmit: acceptsEvaluations(period)&&!submittedByRole.has(assignment.roleId), dimensions,availableRoles:roleAssignments.map(item=>({personRoleId:item.id,role:item.role.name,team:personAssignments.filter(candidate=>candidate.roleId===item.roleId).map(candidate=>candidate.team.sourceId).join(", "),status:submittedByRole.get(item.roleId)?.status.name??"Pendiente",submitted:Boolean(submittedByRole.has(item.roleId))})),progress:{completed:submittedByRole.size,total:roleAssignments.length} };
    }
    const behaviors = await this.prisma.observableBehavior.findMany({
      where: { active: true, dimension: { active: true }, roles: { some: { roleId: assignment.roleId, active: true } } },
      include: { dimension: true }, orderBy: [{ dimension: { sortOrder: "asc" } }, { sortOrder: "asc" }],
    });
    const grouped = new Map<string, { id: string; code: string; name: string; description: string | null; behaviors: { id: string; statement: string; helpText: string | null; options: { id: null; code: string; label: string; value: number }[] }[] }>();
    for (const item of behaviors) { const dimension = grouped.get(item.dimensionId) ?? { id: item.dimension.id, code: item.dimension.code, name: item.dimension.name, description: item.dimension.description, behaviors: [] }; dimension.behaviors.push({ id: item.id, statement: item.statement, helpText: item.helpText,options:[{id:null,code:"NOT_DEMONSTRATED",label:"No demostrado",value:0},{id:null,code:"WITH_SUPPORT",label:"Con apoyo",value:1},{id:null,code:"AUTONOMOUS",label:"Autónomo",value:2}] }); grouped.set(item.dimensionId, dimension); }
    return { personRoleId: assignment.id, person: assignment.person.names, role: assignment.role.name, team: personAssignments.filter(item=>item.roleId===assignment.roleId).map(item=>item.team.sourceId).join(", "), period: { id: period.id, code: period.code, name: period.name, active: period.active, status: period.status.code, configurationVersion: period.configurationVersion }, canSubmit: acceptsEvaluations(period)&&!submittedByRole.has(assignment.roleId), dimensions: [...grouped.values()],availableRoles:roleAssignments.map(item=>({personRoleId:item.id,role:item.role.name,team:personAssignments.filter(candidate=>candidate.roleId===item.roleId).map(candidate=>candidate.team.sourceId).join(", "),status:submittedByRole.get(item.roleId)?.status.name??"Pendiente",submitted:Boolean(submittedByRole.has(item.roleId))})),progress:{completed:submittedByRole.size,total:roleAssignments.length} };
  }

  async assistedAssessmentOptions(teamIds:string[]|null){
    const period=await this.prisma.period.findFirst({where:{active:true,status:{code:"AUTOEVALUACION"}},orderBy:{startDate:"desc"},include:{status:true}});
    if(!period)return{period:null,items:[]};
    const[assignments,submitted]=await Promise.all([this.assessmentAssignments(period,teamIds,null,true),this.prisma.roleSelfAssessment.findMany({where:{periodId:period.id},select:{personId:true,roleId:true}})]);
    const submittedKeys=new Set(submitted.map(item=>`${item.personId}|${item.roleId}`)),groups=new Map<string,typeof assignments>();for(const item of assignments){const key=`${item.personId}|${item.roleId}`;groups.set(key,[...(groups.get(key)??[]),item])}
    return{period:{id:period.id,name:period.name,status:period.status.code},items:[...groups.entries()].map(([key,items])=>({personRoleId:items[0].id,personId:items[0].personId,person:items[0].person.names,dni:items[0].person.dni,roleId:items[0].roleId,role:items[0].role.name,teams:items.map(item=>item.team.sourceId),submitted:submittedKeys.has(key)}))};
  }

  async submitSelfAssessment(input: SubmitSelfAssessment,submission:{mode:"SELF"|"ADMIN_ASSISTED"|"FACILITATOR_ASSISTED";submittedById:string;reason?:string;method?:string;notes?:string;respondentConfirmed?:boolean}) {
    this.prisma.requireConnection();
    const [period, personRole] = await Promise.all([
      this.prisma.period.findUnique({
        where: { id: input.periodId },
        include: { status: { select: { code: true } } },
      }),
      this.prisma.personRole.findUnique({
        where: { id: input.personRoleId },
        select: { id: true, personId: true, roleId: true, startDate: true, endDate: true, developmentPathMode: true, deletedAt: true, status: { select: { code: true } } },
      }),
    ]);
    if (!period || !personRole) throw new NotFoundException("No se encontró el período o la asignación del rol");
    if(submission.mode!=="SELF"&&(!submission.reason?.trim()||!submission.method?.trim()))throw new BadRequestException("El motivo y el medio de asistencia son obligatorios");
    const submissionData={submissionMode:submission.mode,submittedById:submission.submittedById,assistanceReason:submission.mode==="SELF"?null:submission.reason!.trim(),assistanceMethod:submission.mode==="SELF"?null:submission.method!.trim(),assistedAt:submission.mode==="SELF"?null:new Date(),assistanceNotes:submission.mode==="SELF"?null:submission.notes?.trim()||null,respondentConfirmed:submission.mode==="SELF"?true:Boolean(submission.respondentConfirmed)};
    if(personRole.developmentPathMode!=="STANDARD")throw new BadRequestException("La asignación no tiene ruta de desarrollo y no admite evaluaciones de madurez");
    const snapshotCount=await this.prisma.periodRoleEligibility.count({where:{periodId:period.id}});
    const snapshotted=snapshotCount?await this.prisma.periodRoleEligibility.findUnique({where:{periodId_personRoleId:{periodId:period.id,personRoleId:personRole.id}},select:{id:true}}):null;
    if((snapshotCount&&!snapshotted)||(!snapshotCount&&!this.assignmentOverlapsPeriod(personRole,period)))throw new BadRequestException("La asignación no pertenece a la población congelada del período");
    if (!acceptsEvaluations(period)) throw new BadRequestException("El período no admite autoevaluaciones");
    const configured=await this.versionedModel(period.id,personRole.roleId);
    const teamCase = configured?.usesTeamReviewRules ? await this.prisma.maturityTeamCase.findUnique({
      where: { periodId_personId_roleId: { periodId: period.id, personId: personRole.personId, roleId: personRole.roleId } },
      select: { id: true, assignmentIds: true },
    }) : null;
    if(configured?.usesTeamReviewRules && !teamCase?.assignmentIds.includes(input.personRoleId)) throw new BadRequestException("La asignación no pertenece a la lista aprobada del período");
    if (personRole.deletedAt) throw new BadRequestException("La asignación fue eliminada");
    const expectedVersion=configured?.active&&configured.modelVersion.status!=="DRAFT"?configured.modelVersion.version:period.configurationVersion;
    if (expectedVersion !== input.configurationVersion) throw new BadRequestException("La versión del formulario no corresponde al período y rol");
    if(await this.prisma.roleSelfAssessment.findFirst({where:{periodId:input.periodId,personId:personRole.personId,roleId:personRole.roleId,modelVersionId:configured?.modelVersion.id??null},select:{id:true}}))throw new BadRequestException("La autoevaluación de esta persona, rol y modelo ya fue enviada para el período");
    if (!configured && await this.prisma.periodAssessmentModel.count({where:{periodId:period.id,active:true}})) throw new BadRequestException("El rol no tiene un modelo configurado para el período");
    const existingMaturity=await this.prisma.roleMaturity.findFirst({where:{periodId:input.periodId,personId:personRole.personId,roleId:personRole.roleId,modelVersionId:configured?.modelVersion.id??null},select:{id:true}});

    if(configured?.active&&configured.modelVersion.status!=="DRAFT"){
      const { items, answers, selectedOptions, details, resultScore } = this.evaluateVersionedAssessment(configured, input.answers);
      const [submittedStatusId,levelId]=await Promise.all([this.catalogValueId("ESTADO_AUTOEVALUACION","ENVIADA"),this.catalogValueId("NIVEL_MADUREZ",this.scoring.levelFor(resultScore))]);
      return this.prisma.$transaction(async transaction=>{const assessment=await transaction.roleSelfAssessment.create({data:{personId:personRole.personId,roleId:personRole.roleId,personRoleId:input.personRoleId,periodId:input.periodId,statusId:submittedStatusId,modelVersionId:configured.modelVersion.id,configurationVersion:configured.modelVersion.version,calculatedScore:resultScore,submittedAt:new Date(),requiresLeaderReview:false,teamCaseId:teamCase?.id,...submissionData,responses:{create:items.map(entry=>({behaviorId:entry.item.behaviorId,itemVersionId:entry.item.id,responseOptionId:selectedOptions.get(entry.item.id)!.id,score:answers.get(entry.item.behaviorId)!.score,comments:answers.get(entry.item.behaviorId)!.comments,behaviorStatement:entry.item.statement,behaviorWeight:entry.item.weight,dimensionCode:entry.dimension.code,dimensionName:entry.dimension.name,dimensionWeight:entry.dimension.weight}))},resultDetails:{create:details}}});const maturityData={personId:personRole.personId,roleId:personRole.roleId,modelVersionId:configured.modelVersion.id,personRoleId:input.personRoleId,periodId:input.periodId,selfAssessmentId:assessment.id,evaluatedAt:new Date(),score:resultScore,selfAssessmentScore:resultScore,calibratedScore:null,calibratedAt:null,calibratedById:null,calibrationComments:null,levelId};const maturity=existingMaturity?await transaction.roleMaturity.update({where:{id:existingMaturity.id},data:maturityData}):await transaction.roleMaturity.create({data:maturityData});await transaction.audit.create({data:{occurredAt:new Date(),userId:submission.submittedById,action:submission.mode==="SELF"?"SUBMIT_SELF_ASSESSMENT":"SUBMIT_ASSISTED_ASSESSMENT",entity:"ROLE_SELF_ASSESSMENT",recordId:assessment.id,newValue:{personId:personRole.personId,roleId:personRole.roleId,periodId:input.periodId,submissionMode:submission.mode,reason:submission.reason},result:"OK",origin:"WEB"}});return{assessmentId:assessment.id,roleMaturityId:maturity.id,score:resultScore,level:this.scoring.levelFor(resultScore),dimensionScores:details.filter(detail=>detail.scopeType==="DIMENSION").map(detail=>detail.score)}});
    }

    const behaviors = await this.prisma.observableBehavior.findMany({
      where: { active: true, roles: { some: { roleId: personRole.roleId, active: true } } },
      include: { dimension: true },
      orderBy: [{ dimension: { sortOrder: "asc" } }, { sortOrder: "asc" }],
    });
    const answers = new Map(input.answers.map((answer) => [answer.behaviorId, answer]));
    if (behaviors.length === 0 || behaviors.some((behavior) => !answers.has(behavior.id)) || answers.size !== behaviors.length) {
      throw new BadRequestException("Se deben responder todos y únicamente los comportamientos aplicables al rol");
    }

    const grouped = new Map<string, { weight: number; behaviors: { score: number; weight: number }[] }>();
    for (const behavior of behaviors) {
      const dimension = grouped.get(behavior.dimensionId) ?? {
        weight: Number(behavior.dimension.weight),
        behaviors: [],
      };
      dimension.behaviors.push({ score: answers.get(behavior.id)!.score, weight: Number(behavior.weight) });
      grouped.set(behavior.dimensionId, dimension);
    }
    const result = this.scoring.calculate([...grouped.values()]);
    const [submittedStatusId, levelId] = await Promise.all([
      this.catalogValueId("ESTADO_AUTOEVALUACION", "ENVIADA"),
      this.catalogValueId("NIVEL_MADUREZ", result.level),
    ]);

    return this.prisma.$transaction(async (transaction) => {
      const assessment = await transaction.roleSelfAssessment.create({
        data: {
          personId: personRole.personId,
          roleId: personRole.roleId,
          personRoleId: input.personRoleId,
          periodId: input.periodId,
          statusId: submittedStatusId,
          configurationVersion: input.configurationVersion,
          calculatedScore: result.score,
          submittedAt: new Date(),
          ...submissionData,
          responses: {
            create: behaviors.map((behavior) => ({
              behaviorId: behavior.id,
              score: answers.get(behavior.id)!.score,
              comments: answers.get(behavior.id)!.comments,
              behaviorStatement: behavior.statement,
              behaviorWeight: behavior.weight,
              dimensionCode: behavior.dimension.code,
              dimensionName: behavior.dimension.name,
              dimensionWeight: behavior.dimension.weight,
            })),
          },
        },
      });

      const maturityData = {
        personId: personRole.personId,
        roleId: personRole.roleId,
        modelVersionId: null,
        personRoleId: input.personRoleId,
        periodId: input.periodId,
        selfAssessmentId: assessment.id,
        evaluatedAt: new Date(),
        score: result.score,
        selfAssessmentScore: result.score,
        calibratedScore: null,
        calibratedAt: null,
        calibratedById: null,
        calibrationComments: null,
        levelId,
      };
      const maturity = existingMaturity
        ? await transaction.roleMaturity.update({ where:{ id:existingMaturity.id }, data:maturityData })
        : await transaction.roleMaturity.create({ data:maturityData });
      await transaction.audit.create({data:{occurredAt:new Date(),userId:submission.submittedById,action:submission.mode==="SELF"?"SUBMIT_SELF_ASSESSMENT":"SUBMIT_ASSISTED_ASSESSMENT",entity:"ROLE_SELF_ASSESSMENT",recordId:assessment.id,newValue:{personId:personRole.personId,roleId:personRole.roleId,periodId:input.periodId,submissionMode:submission.mode,reason:submission.reason},result:"OK",origin:"WEB"}});
      return { assessmentId: assessment.id, roleMaturityId: maturity.id, ...result };
    });
  }

  async calibrate(input: CalibrateRoleMaturity, administratorId: string) {
    this.prisma.requireConnection();
    const maturity = await this.prisma.roleMaturity.findUnique({
      where: { id: input.roleMaturityId },
      include: { selfAssessment:{select:{id:true,modelVersionId:true,requiresLeaderReview:true,teamCase:{select:{reviewers:{select:{submittedAt:true,score:true}}}},leaderReview:{select:{submittedAt:true,score:true}}}},person:true,role:true,period:{include:{status:true}} },
    });
    if (!maturity) throw new NotFoundException("No se encontró el resultado de madurez");
    if(!maturity.selfAssessment)throw new BadRequestException("No existe una autoevaluación asociada a este resultado");
    if(!maturity.selfAssessment.modelVersionId)throw new BadRequestException("No se puede calibrar porque no se identificó la versión del modelo utilizada");
    const reviewers = maturity.selfAssessment.teamCase?.reviewers;
    const externalReviewAverage = reviewers ? averageOfSubmittedReviews(reviewers) : null;
    if (reviewers && externalReviewAverage === null) throw new BadRequestException("Faltan evaluaciones externas");
    const leaderReview = maturity.selfAssessment.leaderReview;
    if (!reviewers && maturity.selfAssessment.requiresLeaderReview && (!leaderReview?.submittedAt || leaderReview.score === null)) throw new BadRequestException("Falta la evaluación del líder");
    if(maturity.period.status.code!=="CALIBRACION")throw new BadRequestException("El período no se encuentra en etapa de calibración");
    if(maturity.calibratedAt)throw new BadRequestException("Esta autoevaluación ya fue calibrada");
    const existingCalibration=await this.prisma.roleMaturity.findFirst({where:{id:{not:maturity.id},periodId:maturity.periodId,modelVersionId:maturity.modelVersionId,calibratedAt:{not:null},personId:maturity.personId,roleId:maturity.roleId},select:{id:true}});
    if(existingCalibration)throw new BadRequestException("Esta persona y rol ya tienen una calibración final para el período");
    const baseline = externalReviewAverage ?? Number(leaderReview?.score ?? maturity.selfAssessmentScore ?? maturity.score);
    if (Math.abs(baseline - input.calibratedScore) > 0.000001 && !input.comments?.trim()) {
      throw new BadRequestException("Se requiere un comentario para modificar el puntaje");
    }
    const eligibilityWhere = await this.assignmentEligibilityWhere(maturity.period);
    const relatedAssignments=await this.prisma.personRole.findMany({where:{deletedAt:null,personId:maturity.personId,roleId:maturity.roleId,...eligibilityWhere},include:{team:true}});
    const relatedTeamIds=relatedAssignments.map(item=>item.teamId);

    const mastery = input.mastery;
    const wantsMastery = Boolean(mastery?.trainingVerified || mastery?.campVerified || mastery?.teamMaturityId);
    let masteryQualified = false;
    if (wantsMastery) {
      if (input.calibratedScore < 1.5) throw new BadRequestException("Solo un rol Oficial puede calificar a Maestro");
      if (!mastery?.trainingVerified || !mastery.trainedPersonId || !mastery.trainingEvidence?.trim() || !mastery.campVerified || !mastery.campName || !mastery.campDate || !mastery.campEvidence?.trim() || !mastery.teamMaturityId) {
        throw new BadRequestException("Para Maestro deben acreditarse formación, sus evidencias, campamento y equipo Oficial");
      }
      if(mastery.trainedPersonId===maturity.personId)throw new BadRequestException("La persona formada debe ser distinta de la persona evaluada");
      const campDate=new Date(`${mastery.campDate}T00:00:00Z`);if(campDate>new Date())throw new BadRequestException("La fecha del campamento no puede estar en el futuro");
      const [teamMaturity,trainedPerson] = await Promise.all([this.prisma.teamMaturity.findFirst({
        where: {
          id: mastery.teamMaturityId,
          teamId: {in:relatedTeamIds},
          periodId: maturity.periodId,
          level: { code: "OFICIAL", catalog: { code: "NIVEL_MADUREZ" } },
        },
        select: { id: true },
      }),this.prisma.person.findFirst({where:{id:mastery.trainedPersonId,status:{code:"ACTIVO"}},select:{id:true}})]);
      if (!teamMaturity) throw new BadRequestException("El equipo no tiene nivel Oficial en este período");
      if(!trainedPerson)throw new BadRequestException("La persona formada no existe o no está activa");
      masteryQualified = true;
    }

    const level = this.scoring.levelFor(input.calibratedScore, {
      trainedPerson: masteryQualified,
      facilitatedCamp: masteryQualified,
      teamIsOfficial: masteryQualified,
    });
    const levelId = await this.catalogValueId("NIVEL_MADUREZ", level);

    return this.prisma.$transaction(async (transaction) => {
      const updated = await transaction.roleMaturity.update({
        where: { id: input.roleMaturityId, calibratedAt: null, period: { status: { code: "CALIBRACION" } } },
        data: {
          calibratedScore: input.calibratedScore,
          score: input.calibratedScore,
          levelId,
          calibrationComments: input.comments,
          calibrationStrengths: input.strengths || null,
          calibrationOpportunities: input.opportunities || null,
          calibratedById: administratorId,
          calibratedAt: new Date(),
        },
      });
      if (masteryQualified && mastery) {
        await transaction.roleMasteryQualification.upsert({
          where: { roleMaturityId: input.roleMaturityId },
          create: {
            roleMaturityId: input.roleMaturityId,
            trainedPersonId: mastery.trainedPersonId,
            trainingEvidence: mastery.trainingEvidence,
            trainingVerified: true,
            campName: mastery.campName,
            campDate: new Date(mastery.campDate!),
            campEvidence: mastery.campEvidence,
            campVerified: true,
            teamMaturityId: mastery.teamMaturityId,
            reviewedById: administratorId,
            reviewedAt: new Date(),
            comments: input.comments,
          },
          update: {
            trainedPersonId: mastery.trainedPersonId,
            trainingEvidence: mastery.trainingEvidence,
            trainingVerified: true,
            campName: mastery.campName,
            campDate: new Date(mastery.campDate!),
            campEvidence: mastery.campEvidence,
            campVerified: true,
            teamMaturityId: mastery.teamMaturityId,
            reviewedById: administratorId,
            reviewedAt: new Date(),
            comments: input.comments,
          },
        });
      }
      const auditResult = { ...updated, referenceScore: baseline, scoreAdjustment: Number((Number(updated.score) - baseline).toFixed(4)) };
      await transaction.audit.create({data:{occurredAt:new Date(),userId:administratorId,action:"CALIBRATE",entity:"ROLE_MATURITY",recordId:updated.id,oldValue:this.snapshot(maturity),newValue:this.snapshot(auditResult),result:"OK",origin:"WEB"}});
      const template=await transaction.communicationTemplate.findFirst({where:{code:"MATURITY_RESULT_AVAILABLE",active:true}});
      if(template){const variables={personName:maturity.person.names,roleName:maturity.role.name,teamCode:relatedAssignments.map(item=>item.team.sourceId).join(", ")||"Sin equipo activo",periodName:maturity.period.name,score:input.calibratedScore.toFixed(2),levelName:level};const subject=template.subjectTemplate.replace(/\{\{(\w+)\}\}/g,(_,key)=>String(variables[key as keyof typeof variables]??""));await transaction.communication.create({data:{eventType:"MATURITY_RESULT_AVAILABLE",recipient:maturity.person.email,subject,templateCode:template.code,variables,status:maturity.person.email?"PENDIENTE":"OMITIDA_SIN_CORREO",source:"AUTOMATICA",dedupeKey:`MATURITY_RESULT_AVAILABLE:${updated.id}`,personRoleId:maturity.personRoleId,periodId:maturity.periodId,requestedById:administratorId}})}
      return { id: updated.id, score: Number(updated.score), level, masteryQualified };
    });
  }
}
