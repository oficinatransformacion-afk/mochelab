import { BadRequestException, Body, Controller, ForbiddenException, Get, Headers, Param, Patch, Post, Query, StreamableFile } from "@nestjs/common";
import { AllowProfiles, SystemOnly, RequirePermission } from "../access/access.decorators";
import { AccessService,profileCode,type ProfileCode } from "../access/access.service";
import { DirectoryRepository } from "./directory.repository";
import { DirectoryReportService, type DirectoryReportFilters } from "./directory-report.service";
import { DirectoryReportJobService } from "./directory-report-job.service";

@Controller()
export class DirectoryController {
  constructor(private readonly repository: DirectoryRepository,private readonly access:AccessService,private readonly reports:DirectoryReportService,private readonly reportJobs:DirectoryReportJobService) {}

  private scope(profile:string|undefined,email:string|undefined){return this.access.getTeamScope(profileCode(profile),email)}
  private ids(value?:string){return value?.split(",").map(item=>item.trim()).filter(Boolean)??[]}

  @AllowProfiles("SYSTEM", "ADMIN", "FACILITADOR")
  @Get("people")
  @RequirePermission("PERSONAS","view")
  async listPeople(@Query("search") search?: string,@Query("page") page?:string,@Query("pageSize") pageSize?:string,@Query("companies") companies?:string,@Query("companyIds") companyIds?:string,@Query("managements") managements?:string,@Query("divisions") divisions?:string,@Query("statuses") statuses?:string,@Query("statusIds") statusIds?:string,@Query("occupationLevels") occupationLevels?:string,@Query("occupationScope") occupationScope?:string,@Query("assignment") assignment?:string,@Headers("x-mochelab-demo-profile") profile?:string,@Headers("x-mochelab-demo-user-email") email?:string) {
    const scope = await this.scope(profile, email);
    if(!page)return this.repository.listPeople(search,scope);
    return this.repository.listPeoplePage({search,companies:this.ids(companies),companyIds:this.ids(companyIds),managements:this.ids(managements),divisions:this.ids(divisions),statuses:this.ids(statuses),statusIds:this.ids(statusIds),occupationLevels:this.ids(occupationLevels),occupationScope,assignment:this.ids(assignment),page:Number(page),pageSize:Number(pageSize)||20},scope);
  }

  @AllowProfiles("SYSTEM", "ADMIN", "FACILITADOR")
  @Get("people-filter-options") @RequirePermission("PERSONAS","view")
  async peopleFilterOptions(@Headers("x-mochelab-demo-profile") profile?:string,@Headers("x-mochelab-demo-user-email") email?:string){return this.repository.peopleFilterOptions(await this.scope(profile,email))}

  @AllowProfiles("SYSTEM", "ADMIN", "FACILITADOR")
  @Get("people-reports/options") @RequirePermission("PERSONAS","view")
  async peopleReportOptions(@Headers("x-mochelab-demo-profile") profile?:string,@Headers("x-mochelab-demo-user-email") email?:string){return this.reports.options(await this.scope(profile,email))}

  @AllowProfiles("SYSTEM", "ADMIN", "FACILITADOR")
  @Post("people-reports/jobs") @RequirePermission("PERSONAS","view")
  async createPeopleReport(@Body() body:DirectoryReportFilters,@Headers("x-mochelab-demo-profile") profile?:string,@Headers("x-mochelab-demo-user-email") email?:string){const identity=profileCode(profile);const[scope,userId]=await Promise.all([this.access.getTeamScope(identity,email),this.access.getUserId(identity,email)]);return this.reportJobs.create({filters:body??{},teamScope:scope,userId,actor:email??""})}

  @AllowProfiles("SYSTEM", "ADMIN", "FACILITADOR")
  @Get("people-reports/jobs/:id") @RequirePermission("PERSONAS","view")
  async peopleReportStatus(@Param("id") id:string,@Headers("x-mochelab-demo-profile") profile?:string,@Headers("x-mochelab-demo-user-email") email?:string){
    const [userId, teams] = await Promise.all([this.access.getUserId(profileCode(profile),email), this.scope(profile,email)]);
    return this.reportJobs.status(id, userId, teams);
  }

  @AllowProfiles("SYSTEM", "ADMIN", "FACILITADOR")
  @Get("people-reports/jobs/:id/download") @RequirePermission("PERSONAS","view")
  async downloadPeopleReport(@Param("id") id:string,@Headers("x-mochelab-demo-profile") profile?:string,@Headers("x-mochelab-demo-user-email") email?:string){
    const [userId, teams] = await Promise.all([this.access.getUserId(profileCode(profile),email), this.scope(profile,email)]);
    const result = await this.reportJobs.download(id, userId, teams);
    return new StreamableFile(result.stream,{type:"application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",disposition:`attachment; filename="${result.filename}"`});
  }

  @Get("people/:id/profile")
  @RequirePermission("PERSONAS","view")
  async personProfile(@Param("id") id:string,@Headers("x-mochelab-demo-profile") profile?:string,@Headers("x-mochelab-demo-user-email") email?:string){
    const identity=profileCode(profile),ownPersonId=await this.access.getPersonId(identity,email);
    if(identity==="COLABORADOR"&&ownPersonId!==id)throw new ForbiddenException("El perfil Colaborador solo puede consultar su propio Perfil 360");
    return this.repository.getPersonProfile(id,identity==="COLABORADOR"?null:await this.scope(profile,email));
  }

  @Get("teams")
  @RequirePermission("EQUIPOS","view")
  async listTeams(@Query("search") search?: string,@Query("roles") roles?:string,@Query("page") page?:string,@Query("pageSize") pageSize?:string,@Headers("x-mochelab-demo-profile") profile?:string,@Headers("x-mochelab-demo-user-email") email?:string) {
    const scope=await this.scope(profile,email);if(!page)return this.repository.listTeams(search,scope);return this.repository.listTeamsPage(search,this.ids(roles),Number(page)||1,Number(pageSize)||20,scope);
  }
  @Get("team-filter-options") @RequirePermission("EQUIPOS","view") async teamFilterOptions(@Headers("x-mochelab-demo-profile") profile?:string,@Headers("x-mochelab-demo-user-email") email?:string){return this.repository.teamFilterOptions(await this.scope(profile,email))}

  @Get("assignment-options")
  @RequirePermission("ASIGNACIONES","view")
  async listAssignmentOptions(@Headers("x-mochelab-demo-profile") profile?:string,@Headers("x-mochelab-demo-user-email") email?:string) { return this.repository.listAssignmentOptions(await this.scope(profile,email)); }

  @SystemOnly() @Get("directory-admin/options")
  adminOptions(){return this.repository.adminOptions()}

  @SystemOnly() @RequirePermission("PERSONAS","create") @Post("people")
  async createPerson(@Body() body:Record<string,unknown>,@Headers("x-mochelab-demo-user-email") email?:string){return this.repository.savePerson(null,body,await this.access.getUserId("SYSTEM",email))}

  @SystemOnly() @RequirePermission("PERSONAS","edit") @Patch("people/:id")
  async updatePerson(@Param("id") id:string,@Body() body:Record<string,unknown>,@Headers("x-mochelab-demo-user-email") email?:string){return this.repository.savePerson(id,body,await this.access.getUserId("SYSTEM",email))}

  @SystemOnly() @RequirePermission("EQUIPOS","create") @Post("teams")
  async createTeam(@Body() body:Record<string,unknown>,@Headers("x-mochelab-demo-user-email") email?:string){return this.repository.saveTeam(null,body,await this.access.getUserId("SYSTEM",email))}

  @SystemOnly() @RequirePermission("EQUIPOS","edit") @Patch("teams/:id")
  async updateTeam(@Param("id") id:string,@Body() body:Record<string,unknown>,@Headers("x-mochelab-demo-user-email") email?:string){return this.repository.saveTeam(id,body,await this.access.getUserId("SYSTEM",email))}

  @SystemOnly() @RequirePermission("CURSOS","create") @Post("roles")
  async createRole(@Body() body:Record<string,unknown>,@Headers("x-mochelab-demo-user-email") email?:string){return this.repository.saveRole(null,body,await this.access.getUserId("SYSTEM",email))}

  @SystemOnly() @RequirePermission("CURSOS","edit") @Patch("roles/:id")
  async updateRole(@Param("id") id:string,@Body() body:Record<string,unknown>,@Headers("x-mochelab-demo-user-email") email?:string){return this.repository.saveRole(id,body,await this.access.getUserId("SYSTEM",email))}

  @RequirePermission("ASIGNACIONES","create")
  @Post("person-role-assignments")
  async assignPerson(@Body() body: { personId?: string; roleId?: string; teamId?: string; modelIds?:string[]; withoutDevelopmentPath?:boolean; developmentExclusionReasonCode?:string; developmentExclusionDetail?:string },@Headers("x-mochelab-demo-profile") profile?:string,@Headers("x-mochelab-demo-user-email") email?:string) {
    if (!body.personId || !body.roleId || !body.teamId) throw new BadRequestException("Persona, rol y equipo son obligatorios");
    const identity=profileCode(profile);
    if(body.withoutDevelopmentPath&&!(["ADMIN","SYSTEM","FACILITADOR"] as ProfileCode[]).includes(identity))throw new ForbiddenException("Tu perfil no puede crear una asignación sin ruta de desarrollo");
    const scope=await this.access.getTeamScope(identity,email);
    if(scope!==null&&!scope.includes(body.teamId))throw new ForbiddenException("No puedes asignar roles fuera de tus equipos autorizados");
    return this.repository.assignPerson(body.personId, body.roleId, body.teamId,await this.access.getUserId(identity,email),scope,{withoutDevelopmentPath:Boolean(body.withoutDevelopmentPath),reasonCode:body.developmentExclusionReasonCode,detail:body.developmentExclusionDetail,modelIds:Array.isArray(body.modelIds)?body.modelIds:[]});
  }

  @RequirePermission("ASIGNACIONES","edit") @Patch("person-role-assignments/:id")
  async updateAssignment(@Param("id") id:string,@Body() body:Record<string,unknown>,@Headers("x-mochelab-demo-profile") profile?:string,@Headers("x-mochelab-demo-user-email") email?:string){const identity=profileCode(profile);return this.repository.updateAssignment(id,body,await this.access.getUserId(identity,email),await this.access.getTeamScope(identity,email))}

  @RequirePermission("ASIGNACIONES","edit") @Post("person-role-assignments/:id/activate-development-path")
  async activateDevelopmentPath(@Param("id") id:string,@Body() body:{modelIds?:string[]},@Headers("x-mochelab-demo-profile") profile?:string,@Headers("x-mochelab-demo-user-email") email?:string){const identity=profileCode(profile);return this.repository.activateDevelopmentPath(id,Array.isArray(body.modelIds)?body.modelIds:[],await this.access.getUserId(identity,email),await this.access.getTeamScope(identity,email))}

  @RequirePermission("ASIGNACIONES","edit") @Get("person-role-assignments/:id/development-path-preview")
  async previewDevelopmentPath(@Param("id") id:string,@Headers("x-mochelab-demo-profile") profile?:string,@Headers("x-mochelab-demo-user-email") email?:string){return this.repository.previewDevelopmentPath(id,await this.scope(profile,email))}

  @RequirePermission("ASIGNACIONES","view") @Get("person-role-assignments")
  async listAssignments(@Query("search") search?:string,@Query("teamIds") teamIds?:string,@Query("roleIds") roleIds?:string,@Query("statusIds") statusIds?:string,@Query("statusCodes") statusCodes?:string,@Query("onboardingStatusIds") onboardingStatusIds?:string,@Query("developmentPathModes") developmentPathModes?:string,@Query("page") page?:string,@Query("pageSize") pageSize?:string,@Headers("x-mochelab-demo-profile") profile?:string,@Headers("x-mochelab-demo-user-email") email?:string){return this.repository.listAssignments({search,teamIds:this.ids(teamIds),roleIds:this.ids(roleIds),statusIds:this.ids(statusIds),statusCodes:this.ids(statusCodes),onboardingStatusIds:this.ids(onboardingStatusIds),developmentPathModes:this.ids(developmentPathModes),page:page?Number(page):undefined,pageSize:Number(pageSize)||25},await this.scope(profile,email))}

  @RequirePermission("ASIGNACIONES","edit") @Patch("person-role-assignments")
  async bulkUpdateAssignments(@Body() body:{ids?:string[];statusId?:string;onboardingStatusId?:string;endDate?:string},@Headers("x-mochelab-demo-profile") profile?:string,@Headers("x-mochelab-demo-user-email") email?:string){
    if(!Array.isArray(body.ids)||!body.ids.length)throw new BadRequestException("Selecciona al menos una asignación");
    const identity=profileCode(profile);
    return this.repository.bulkUpdateAssignments({...body,ids:body.ids},await this.access.getUserId(identity,email),await this.access.getTeamScope(identity,email));
  }
}
