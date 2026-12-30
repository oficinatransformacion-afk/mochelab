import { BadRequestException, Body, Controller, ForbiddenException, Get, Headers, Optional, Param, ParseUUIDPipe, Patch, Post, Query, UnauthorizedException } from "@nestjs/common";
import { CalibrateRoleMaturitySchema, SubmitLeaderAssessmentSchema, SubmitSelfAssessmentSchema } from "@mochelab/shared";
import { AdminOnly, RequirePermission, RequireSignedSession } from "../access/access.decorators";
import { AccessService,profileCode } from "../access/access.service";
import { MaturityRepository } from "./maturity.repository";

@AdminOnly()
@Controller("maturity/admin")
export class MaturityController {
  constructor(private readonly repository: MaturityRepository,private readonly access:AccessService) {}

  @Get("periods")
  listPeriods() {
    return this.repository.listPeriods();
  }

  @Get("periods/model-options")
  listPeriodModelOptions(){return this.repository.listPeriodModelOptions();}

  @Get("periods/:id/eligibility-preview")
  periodEligibilityPreview(@Param("id") id:string){return this.repository.periodEligibilityPreview(id);}

  @Get("periods/:id/team-review-preview")
  @RequireSignedSession()
  async teamReviewPreview(@Param("id", ParseUUIDPipe) id: string, @Headers("x-mochelab-demo-user-email") email?: string) {
    await this.access.getUserId("ADMIN", email);
    return this.repository.teamReviewPreview(id);
  }

  @Post("periods")
  async createPeriod(@Body() body: { code: string; name: string; startDate: string; endDate: string; selfAssessmentOpensAt: string; selfAssessmentClosesAt: string; calibrationClosesAt: string; configurationVersion?: string; roleModels?:{roleId:string;modelVersionId:string}[] },@Headers("x-mochelab-demo-user-email") email?:string) {
    return this.repository.createPeriod(body,await this.access.getUserId("ADMIN",email));
  }

  @Patch("periods/:id")
  async updatePeriod(@Param("id") id:string,@Body() body:{code:string;name:string;startDate:string;endDate:string;selfAssessmentOpensAt:string;selfAssessmentClosesAt:string;calibrationClosesAt:string;configurationVersion?:string;roleModels?:{roleId:string;modelVersionId:string}[]},@Headers("x-mochelab-demo-user-email") email?:string){
    return this.repository.updatePeriod(id,body,await this.access.getUserId("ADMIN",email));
  }

  @Patch("periods/:id/status")
  async transitionPeriod(@Param("id") id: string, @Body() body: { status: string },@Headers("x-mochelab-demo-user-email") email?:string) {
    return this.repository.transitionPeriod(id, body.status,await this.access.getUserId("ADMIN",email));
  }

  @Patch("periods/:id/reopen-calibration")
  async reopenPeriod(@Param("id") id:string,@Body() body:{justification?:string},@Headers("x-mochelab-demo-user-email") email?:string){
    return this.repository.reopenPeriodForCalibration(id,body.justification??"",await this.access.getUserId("ADMIN",email));
  }

  @Get("configuration")
  listConfiguration() {
    return this.repository.listConfiguration();
  }

  @Get("configuration/models")
  listAssessmentModels() {
    return this.repository.listAssessmentModels();
  }

  @Get("configuration/model-options")
  listAssessmentModelOptions(){return this.repository.listAssessmentModelOptions();}

  @Post("configuration/models")
  async createAssessmentModel(@Body() body:{roleId:string;code:string;name:string;version:string},@Headers("x-mochelab-demo-user-email") email?:string){return this.repository.createAssessmentModel(body,await this.access.getUserId("ADMIN",email));}

  @Post("configuration/models/:id/versions")
  async createAssessmentModelVersion(@Param("id") id:string,@Body() body:{version:string;cloneFromVersionId?:string},@Headers("x-mochelab-demo-user-email") email?:string){return this.repository.createAssessmentModelVersion(id,body,await this.access.getUserId("ADMIN",email));}

  @Patch("configuration/model-versions/:id")
  async saveAssessmentModelVersion(@Param("id") id:string,@Body() body:Parameters<MaturityRepository["saveAssessmentModelVersion"]>[1],@Headers("x-mochelab-demo-user-email") email?:string){return this.repository.saveAssessmentModelVersion(id,body,await this.access.getUserId("ADMIN",email));}

  @Post("configuration/model-versions/:id/publish")
  async publishAssessmentModelVersion(@Param("id") id:string,@Headers("x-mochelab-demo-user-email") email?:string){return this.repository.publishAssessmentModelVersion(id,await this.access.getUserId("ADMIN",email));}

  @Post("configuration/dimensions")
  async createDimension(@Body() body: { code: string; name: string; description?: string; weight: number },@Headers("x-mochelab-demo-user-email") email?:string) { return this.repository.createDimension(body,await this.access.getUserId("ADMIN",email)); }

  @Patch("configuration/dimensions/:id")
  async updateDimension(@Param("id") id: string, @Body() body: { name?: string; description?: string; weight?: number; active?: boolean },@Headers("x-mochelab-demo-user-email") email?:string) { return this.repository.updateDimension(id, body,await this.access.getUserId("ADMIN",email)); }

  @Post("configuration/behaviors")
  async createBehavior(@Body() body: { dimensionId: string; code: string; statement: string; helpText?: string; weight: number; roleIds: string[] },@Headers("x-mochelab-demo-user-email") email?:string) { return this.repository.createBehavior(body,await this.access.getUserId("ADMIN",email)); }

  @Patch("configuration/behaviors/:id")
  async updateBehavior(@Param("id") id: string, @Body() body: { statement?: string; helpText?: string; weight?: number; active?: boolean; roleIds?: string[] },@Headers("x-mochelab-demo-user-email") email?:string) { return this.repository.updateBehavior(id, body,await this.access.getUserId("ADMIN",email)); }

  @Get("calibrations/pending")
  @RequireSignedSession()
  listPendingCalibrations() {
    return this.repository.listPendingCalibrations();
  }

  @Get("calibrations")
  @RequireSignedSession()
  listCalibrations(){return this.repository.listCalibrations();}

  @Get("team-maturities")
  listTeamMaturities(@Query("periodId") periodId?:string,@Query("teamId") teamId?:string){return this.repository.listTeamMaturities({periodId,teamId});}

  @Get("team-maturities/options")
  teamMaturityOptions(){return this.repository.teamMaturityOptions();}

  @Post("team-maturities")
  async saveTeamMaturity(@Body() body:{teamId?:string;periodId?:string;score?:number;comments?:string},@Headers("x-mochelab-demo-user-email") email?:string){
    if(!body.teamId||!body.periodId||typeof body.score!=="number")throw new BadRequestException("Equipo, período y puntaje son obligatorios");
    return this.repository.saveTeamMaturity({teamId:body.teamId,periodId:body.periodId,score:body.score,comments:body.comments},await this.access.getUserId("ADMIN",email));
  }

  @Get("history")
  maturityHistory(@Query("periodId") periodId?:string,@Query("teamId") teamId?:string){return this.repository.maturityHistory({periodId,teamId});}

  @Get("leader-options")
  @RequireSignedSession()
  async leaderOptions(@Query("search") search?: string, @Headers("x-mochelab-demo-user-email") email?: string) {
    await this.access.getUserId("ADMIN", email);
    return this.repository.leaderOptions(search);
  }

  @Patch("calibrations/:id/leader")
  @RequireSignedSession()
  async assignLeader(
    @Param("id", ParseUUIDPipe) id: string,
    @Body("leaderId", ParseUUIDPipe) leaderId: string,
    @Headers("x-mochelab-demo-user-email") email?: string,
  ) {
    return this.repository.assignLeader(id, leaderId, await this.access.getUserId("ADMIN", email));
  }

  @Get("calibrations/:roleMaturityId")
  @RequireSignedSession()
  getCalibration(@Param("roleMaturityId") roleMaturityId: string) { return this.repository.getCalibration(roleMaturityId); }

  @Patch("calibrations/:roleMaturityId")
  @RequireSignedSession()
  calibrate(
    @Param("roleMaturityId") roleMaturityId: string,
    @Headers("x-mochelab-demo-user-email") email: string | undefined,
    @Body() body: unknown,
  ) {
    const parsed = CalibrateRoleMaturitySchema.safeParse({
      ...(typeof body === "object" && body ? body : {}),
      roleMaturityId,
    });
    if (!parsed.success) throw new BadRequestException(parsed.error.flatten());
    return this.access.getUserId("ADMIN",email).then(administratorId=>this.repository.calibrate(parsed.data,administratorId));
  }
}

@Controller("maturity")
@RequirePermission("MADUREZ","view")
export class SelfAssessmentController {
  constructor(private readonly repository: MaturityRepository,@Optional() private readonly access?:AccessService) {}
  private scope(profile:string|undefined,email:string|undefined){return this.access?this.access.getTeamScope(profileCode(profile),email):Promise.resolve(null)}

  private assistedProfile(profile?:string){const identity=profileCode(profile);if(identity==="COLABORADOR")throw new ForbiddenException("El perfil Colaborador no puede registrar evaluaciones asistidas");return identity}

  @Get("assisted/options")
  async assistedOptions(@Headers("x-mochelab-demo-profile") profile?:string,@Headers("x-mochelab-demo-user-email") email?:string){const identity=this.assistedProfile(profile);return this.repository.assistedAssessmentOptions(await this.access!.getTeamScope(identity,email))}

  @Get("assisted/self-assessment-form")
  async assistedForm(@Query("personRoleId") personRoleId:string|undefined,@Headers("x-mochelab-demo-profile") profile?:string,@Headers("x-mochelab-demo-user-email") email?:string){if(!personRoleId)throw new BadRequestException("Selecciona una persona y rol");const identity=this.assistedProfile(profile),scope=await this.access!.getTeamScope(identity,email);await this.repository.assertPersonRoleScope(personRoleId,scope,null);return this.repository.getSelfAssessmentForm(personRoleId,scope,null,true)}

  @Post("assisted/self-assessments") @RequirePermission("MADUREZ","create")
  async submitAssisted(@Body() body:unknown,@Headers("x-mochelab-demo-profile") profile?:string,@Headers("x-mochelab-demo-user-email") email?:string){const identity=this.assistedProfile(profile),parsed=SubmitSelfAssessmentSchema.safeParse(body);if(!parsed.success)throw new BadRequestException(parsed.error.flatten());const input=body as Record<string,unknown>,scope=await this.access!.getTeamScope(identity,email);await this.repository.assertPersonRoleScope(parsed.data.personRoleId,scope,null);return this.repository.submitSelfAssessment(parsed.data,{mode:identity==="FACILITADOR"?"FACILITATOR_ASSISTED":"ADMIN_ASSISTED",submittedById:await this.access!.getUserId(identity,email),reason:typeof input.assistanceReason==="string"?input.assistanceReason:undefined,method:typeof input.assistanceMethod==="string"?input.assistanceMethod:undefined,notes:typeof input.assistanceNotes==="string"?input.assistanceNotes:undefined,respondentConfirmed:input.respondentConfirmed===true})}

  @Get("overview/options")
  async overviewOptions(@Headers("x-mochelab-demo-profile") profile?:string,@Headers("x-mochelab-demo-user-email") email?:string) {
    return this.repository.teamMaturityOptions(await this.scope(profile,email));
  }

  @Get("overview/history")
  async overviewHistory(@Query("periodId") periodId?:string,@Query("teamId") teamId?:string,@Headers("x-mochelab-demo-profile") profile?:string,@Headers("x-mochelab-demo-user-email") email?:string) {
    return this.repository.maturityHistory({periodId,teamId},await this.scope(profile,email));
  }

  @Get("overview/population")
  @RequireSignedSession()
  async overviewPopulation(@Query("periodId", ParseUUIDPipe) periodId: string, @Headers("x-mochelab-demo-profile") profile?: string, @Headers("x-mochelab-demo-user-email") email?: string) {
    return this.repository.maturityPopulation(periodId, await this.scope(profile, email));
  }

  @Get("self-assessment-form")
  @RequireSignedSession()
  async form(@Query("personRoleId") currentPersonRoleId?: string,@Headers("x-mochelab-demo-profile") profile?:string,@Headers("x-mochelab-demo-user-email") email?:string) {
    const userId = await this.access!.getUserId(profileCode(profile), email);
    const personId = await this.repository.assessmentPerson(userId);
    return this.repository.getSelfAssessmentForm(currentPersonRoleId, null, personId);
  }

  @Post("self-assessments")
  @RequirePermission("MADUREZ","create")
  @RequireSignedSession()
  async submit(
    @Headers("x-mochelab-demo-person-role-id") currentPersonRoleId: string | undefined,
    @Body() body: unknown,
    @Headers("x-mochelab-demo-profile") profile?:string,
    @Headers("x-mochelab-demo-user-email") email?:string,
  ) {
    const parsed = SubmitSelfAssessmentSchema.safeParse(body);
    if (!parsed.success) throw new BadRequestException(parsed.error.flatten());
    if (!currentPersonRoleId || currentPersonRoleId !== parsed.data.personRoleId) {
      throw new UnauthorizedException("La autoevaluación solo puede enviarla el rol autenticado");
    }
    const userId = await this.access!.getUserId(profileCode(profile), email);
    const personId = await this.repository.assessmentPerson(userId);
    await this.repository.assertPersonRoleScope(currentPersonRoleId, null, personId);
    return this.repository.submitSelfAssessment(parsed.data,{mode:"SELF",submittedById:userId});
  }

  @Get("leader-assessments")
  @RequireSignedSession()
  async leaderAssessments(@Headers("x-mochelab-demo-profile") profile?: string, @Headers("x-mochelab-demo-user-email") email?: string) {
    return this.repository.leaderAssessments(await this.access!.getUserId(profileCode(profile), email));
  }

  @Get("leader-assessments/:id")
  @RequireSignedSession()
  async leaderForm(@Param("id", ParseUUIDPipe) id: string, @Headers("x-mochelab-demo-profile") profile?: string, @Headers("x-mochelab-demo-user-email") email?: string) {
    return this.repository.leaderAssessmentForm(id, await this.access!.getUserId(profileCode(profile), email));
  }

  @Post("leader-assessments/:id")
  @RequireSignedSession()
  @RequirePermission("MADUREZ", "create")
  async submitLeader(@Param("id", ParseUUIDPipe) id: string, @Body() body: unknown, @Headers("x-mochelab-demo-profile") profile?: string, @Headers("x-mochelab-demo-user-email") email?: string) {
    const parsed = SubmitLeaderAssessmentSchema.safeParse(body);
    if (!parsed.success) throw new BadRequestException(parsed.error.flatten());
    return this.repository.submitLeaderAssessment(id, await this.access!.getUserId(profileCode(profile), email), parsed.data.answers);
  }
}
