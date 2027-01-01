import { BadRequestException, ConflictException, ForbiddenException, Injectable, NotFoundException } from "@nestjs/common";
import { PrismaService } from "../database/prisma.service";

@Injectable()
export class DirectoryRepository {
  constructor(private readonly prisma: PrismaService) {}
  private snapshot(value:unknown){return JSON.parse(JSON.stringify(value,(_,item)=>typeof item==="bigint"?item.toString():item))}
  private text(input:Record<string,unknown>,key:string,required=true){const value=typeof input[key]==="string"?(input[key] as string).trim():"";if(required&&!value)throw new BadRequestException(`${key} es obligatorio`);return value||null}
  private render(template:string,variables:Record<string,unknown>){return template.replace(/\{\{(\w+)\}\}/g,(_,key)=>variables[key]===null||variables[key]===undefined?"":String(variables[key]))}

  private mapPeople(people:any[]){return people.map((person) => ({
      id: person.id,
      dni: person.dni,
      names: person.names,
      email: person.email,
      company: person.company.name,
      companyId:person.companyId,
      organizationalUnit: person.organizationalUnit?.name ?? null,
      organizationalUnitId:person.organizationalUnitId,
      managementId: person.managementId,
      subManagementId: person.subManagementId,
      divisionId: person.divisionId,
      businessPartnerValueId: person.businessPartnerValueId,
      phone:person.phone,
      position:person.position,
      occupationLevelId:person.occupationLevelId,
      occupationLevel:person.occupationLevel?.name ?? null,
      businessPartnerId:person.businessPartnerId,
      status: person.status.name,
      statusId:person.statusId,
      assignments: person.assignments.map((assignment:any) => ({
        id:assignment.id,
        role: assignment.role.name,
        team: assignment.team.sourceId,
        program: assignment.team.program.name,
        status:assignment.status.name,
        statusId:assignment.statusId,
        onboardingStatus:assignment.onboardingStatus.name,
        onboardingStatusId:assignment.onboardingStatusId,
        startDate:assignment.startDate?.toISOString().slice(0,10)??null,
        endDate:assignment.endDate?.toISOString().slice(0,10)??null,
      })),
    }))}

  async listPeople(search = "",teamIds:string[]|null=null,personId?:string) {
    const term = search.trim();
    const people = await this.prisma.person.findMany({
      where: {
        id:personId,
        assignments:teamIds===null?undefined:{some:{deletedAt:null,teamId:{in:teamIds}}},
        OR:term ? [
          { dni: { contains: term, mode: "insensitive" } },
          { names: { contains: term, mode: "insensitive" } },
          { email: { contains: term, mode: "insensitive" } },
          { company: { name: { contains: term, mode: "insensitive" } } },
        ]:undefined,
      },
      include: {
        company: true,
        organizationalUnit: true,
        status: true,
        assignments: { where:{deletedAt:null,teamId:teamIds===null?undefined:{in:teamIds}},include: { role: true, status:true,onboardingStatus:true,team: { include: { program: true } } } },
      },
      orderBy: [{ names: "asc" }, { dni: "asc" }],
      take: 1000,
    });
    return this.mapPeople(people);
  }

  async listPeoplePage(filters:{search?:string;companies?:string[];companyIds?:string[];managements?:string[];divisions?:string[];statuses?:string[];statusIds?:string[];occupationLevels?:string[];occupationScope?:string;assignment?:string[];page?:number;pageSize?:number;personId?:string},teamIds:string[]|null=null){
    const term=filters.search?.trim();const page=Math.max(1,filters.page??1);const pageSize=Math.min(100,Math.max(1,filters.pageSize??20));
    const assignmentConditions:any[]=[];
    if(filters.assignment?.length===1&&filters.assignment[0]==="CON_ROL")assignmentConditions.push({assignments:{some:{}}});
    if(filters.assignment?.length===1&&filters.assignment[0]==="SIN_ROL")assignmentConditions.push({assignments:{none:{}}});
    const where:any={
      id:filters.personId,
      companyId:filters.companyIds?.length?{in:filters.companyIds}:undefined,
      company:!filters.companyIds?.length&&filters.companies?.length?{name:{in:filters.companies}}:undefined,
      managementId:filters.managements?.length?{in:filters.managements}:undefined,
      divisionId:filters.divisions?.length?{in:filters.divisions}:undefined,
      statusId:filters.statusIds?.length?{in:filters.statusIds}:undefined,
      status:!filters.statusIds?.length&&filters.statuses?.length?{name:{in:filters.statuses}}:undefined,
      occupationLevelId:filters.occupationLevels?.length?{in:filters.occupationLevels}:undefined,
      occupationLevel:filters.occupationScope==="NON_OPERATOR"?{code:{not:"OPERARIO"}}:filters.occupationScope==="OPERATOR"?{code:"OPERARIO"}:undefined,
      AND:[...(teamIds===null?[]:[{assignments:{some:{deletedAt:null,teamId:{in:teamIds}}}}]),...assignmentConditions],
      OR:term?[{dni:{contains:term,mode:"insensitive"}},{names:{contains:term,mode:"insensitive"}},{email:{contains:term,mode:"insensitive"}},{position:{contains:term,mode:"insensitive"}},{company:{name:{contains:term,mode:"insensitive"}}}]:undefined,
    };
    const include={company:true,organizationalUnit:true,occupationLevel:true,status:true,assignments:{where:{deletedAt:null,teamId:teamIds===null?undefined:{in:teamIds}},include:{role:true,status:true,onboardingStatus:true,team:{include:{program:true}}}}} as const;
    const[total,people]=await Promise.all([this.prisma.person.count({where}),this.prisma.person.findMany({where,include,orderBy:[{names:"asc"},{dni:"asc"}],skip:(page-1)*pageSize,take:pageSize})]);
    return{items:this.mapPeople(people),total,page,pageSize,pages:Math.max(1,Math.ceil(total/pageSize))};
  }

  async peopleFilterOptions(teamIds:string[]|null=null){
    const rows=await this.prisma.person.findMany({where:{assignments:teamIds===null?undefined:{some:{deletedAt:null,teamId:{in:teamIds}}}},select:{company:{select:{name:true}},management:{select:{id:true,name:true}},division:{select:{id:true,name:true}},status:{select:{name:true}}}});
    const unique=(values:(string|null|undefined)[])=>[...new Set(values.filter((value):value is string=>Boolean(value)))].sort((a,b)=>a.localeCompare(b,"es"));
    const uniqueValues=(values:({id:string;name:string}|null)[])=>[...new Map(values.filter((value):value is {id:string;name:string}=>Boolean(value)).map(value=>[value.id,{id:value.id,label:value.name}])).values()].sort((a,b)=>a.label.localeCompare(b.label,"es"));
    return{companies:unique(rows.map(row=>row.company.name)),managements:uniqueValues(rows.map(row=>row.management)),divisions:uniqueValues(rows.map(row=>row.division)),statuses:unique(rows.map(row=>row.status.name))};
  }

  async getPersonProfile(id:string,teamIds:string[]|null=null){
    const person=await this.prisma.person.findFirst({
      where:{id,assignments:teamIds===null?undefined:{some:{deletedAt:null,teamId:{in:teamIds}}}},
      include:{company:true,organizationalUnit:true,management:true,division:true,businessPartner:true,businessPartnerValue:true,occupationLevel:true,status:true,maturityResults:{where:teamIds===null?undefined:{role:{assignments:{some:{personId:id,teamId:{in:teamIds}}}}},include:{period:true,level:true,role:true,selfAssessment:{select:{submissionMode:true}},modelVersion:{select:{version:true,assessmentModel:{select:{name:true}}}}},orderBy:{evaluatedAt:"desc"}},assignments:{where:teamIds===null?undefined:{deletedAt:null,teamId:{in:teamIds}},include:{role:true,team:{include:{program:true}},status:true,onboardingStatus:true,courses:{include:{course:{include:{module:true}},status:true},orderBy:{course:{name:"asc"}}}},orderBy:{startDate:"desc"}}},
    });
    if(!person)throw new NotFoundException("No se encontró la persona o no pertenece a tus equipos");
    const values=await this.prisma.catalogValue.findMany({where:{id:{in:[person.managementId,person.divisionId].filter((x):x is string=>Boolean(x))}},select:{id:true,name:true}}),value=(id:string|null)=>values.find(x=>x.id===id)??null;
    return{...person,management:value(person.managementId),division:value(person.divisionId),createdAt:person.createdAt.toISOString(),updatedAt:person.updatedAt.toISOString(),maturityResults:person.maturityResults.map(m=>({...m,selfAssessment:m.selfAssessment??{submissionMode:"SELF" as const},score:m.score.toString(),selfAssessmentScore:m.selfAssessmentScore?.toString()??null,calibratedScore:m.calibratedScore?.toString()??null,evaluatedAt:m.evaluatedAt.toISOString().slice(0,10)})),assignments:person.assignments.map(a=>({...a,startDate:a.startDate?.toISOString().slice(0,10)??null,endDate:a.endDate?.toISOString().slice(0,10)??null,courses:a.courses.map(c=>({...c,score:c.score?.toString()??null,startDate:c.startDate?.toISOString().slice(0,10)??null,endDate:c.endDate?.toISOString().slice(0,10)??null}))}))};
  }

  async listAssignments(filters:{search?:string;teamIds?:string[];roleIds?:string[];statusIds?:string[];statusCodes?:string[];onboardingStatusIds?:string[];developmentPathModes?:string[];page?:number;pageSize?:number},teamIds:string[]|null=null){
    const term=filters.search?.trim();
    const where:any={deletedAt:null,teamId:filters.teamIds?.length?{in:filters.teamIds}:undefined,roleId:filters.roleIds?.length?{in:filters.roleIds}:undefined,statusId:filters.statusIds?.length?{in:filters.statusIds}:undefined,status:filters.statusCodes?.length?{code:{in:filters.statusCodes}}:undefined,onboardingStatusId:filters.onboardingStatusIds?.length?{in:filters.onboardingStatusIds}:undefined,developmentPathMode:filters.developmentPathModes?.length?{in:filters.developmentPathModes}:undefined,AND:teamIds===null?undefined:[{teamId:{in:teamIds}}],OR:term?[{person:{names:{contains:term,mode:"insensitive"}}},{person:{dni:{contains:term,mode:"insensitive"}}},{role:{name:{contains:term,mode:"insensitive"}}},{team:{sourceId:{contains:term,mode:"insensitive"}}}]:undefined};
    const include={person:{include:{company:true}},role:{include:{roleCourses:{where:{active:true},select:{courseId:true}}}},team:{include:{program:true}},status:true,onboardingStatus:true,maturityModels:{where:{active:true},include:{assessmentModel:{select:{id:true,name:true}}}},courses:{select:{courseId:true}},_count:{select:{courses:true}}} as const,orderBy=[{role:{name:"asc"}},{person:{names:"asc"}},{team:{sourceId:"asc"}}] as any;
    if(!filters.page)return this.prisma.personRole.findMany({where,include,orderBy});
    const page=Math.max(1,filters.page),pageSize=Math.min(100,Math.max(1,filters.pageSize??25));
    const[total,items,active,onboardingPending,withoutStart]=await Promise.all([this.prisma.personRole.count({where}),this.prisma.personRole.findMany({where,include,orderBy,skip:(page-1)*pageSize,take:pageSize}),this.prisma.personRole.count({where:{AND:[where,{status:{code:"ACTIVO"}}]}}),this.prisma.personRole.count({where:{AND:[where,{onboardingStatus:{code:{not:"TERMINADO"}}}]}}),this.prisma.personRole.count({where:{AND:[where,{startDate:null}]}})]);
    return{items,total,page,pageSize,pages:Math.max(1,Math.ceil(total/pageSize)),summary:{active,onboardingPending,withoutStart}};
  }

  async bulkUpdateAssignments(input:{ids:string[];statusId?:string;onboardingStatusId?:string;endDate?:string},administratorId:string,teamIds:string[]|null=null){
    if(!input.statusId&&!input.onboardingStatusId)throw new BadRequestException("Indica el estado de asignación o de onboarding");
    const [status,onboarding]=await Promise.all([input.statusId?this.prisma.catalogValue.findFirst({where:{id:input.statusId,catalog:{code:"ESTADO_ASIGNACION"}}}):null,input.onboardingStatusId?this.prisma.catalogValue.findFirst({where:{id:input.onboardingStatusId,catalog:{code:"ESTADO_ONBOARDING"}}}):null]);
    if(input.statusId&&!status||input.onboardingStatusId&&!onboarding)throw new BadRequestException("El estado seleccionado no es válido");
    const results:{id:string;ok:boolean;message:string}[]=[];
    for(const id of [...new Set(input.ids)]){
      try{
        const current=await this.prisma.personRole.findUnique({where:{id,deletedAt:null},include:{status:true,person:true,role:true,team:true}});if(!current)throw new Error("No se encontró la asignación");
        if(teamIds!==null&&!teamIds.includes(current.teamId))throw new Error("La asignación no pertenece a tus equipos autorizados");
        const closes=status&&status.code!=="ACTIVO";const endDate=closes?(input.endDate?new Date(input.endDate):new Date()):status?.code==="ACTIVO"?null:current.endDate;
        if(endDate&&current.startDate&&endDate<current.startDate)throw new Error("La fecha final es anterior a la fecha inicial");
        await this.prisma.$transaction(async tx=>{const updated=await tx.personRole.update({where:{id},data:{statusId:status?.id,onboardingStatusId:onboarding?.id,endDate}});await tx.audit.create({data:{occurredAt:new Date(),userId:administratorId,action:"BULK_UPDATE",entity:"PERSON_ROLE",recordId:id,oldValue:this.snapshot(current),newValue:this.snapshot(updated),result:"OK",origin:"WEB"}});if(status&&status.code!==current.status.code){const eventType=status.code==="ACTIVO"?"ROLE_REACTIVATED":"ROLE_CLOSED";await tx.communication.create({data:{eventType,recipient:current.person.email,subject:status.code==="ACTIVO"?`Rol reactivado: ${current.role.name}`:`Rol cerrado: ${current.role.name}`,templateCode:eventType,variables:{personName:current.person.names,roleName:current.role.name,teamCode:current.team.sourceId,endDate:endDate?.toISOString().slice(0,10)??null},status:current.person.email?"PENDIENTE":"OMITIDA_SIN_CORREO",source:"AUTOMATICA",dedupeKey:`${eventType}:${id}:${Date.now()}`,personRoleId:id,requestedById:administratorId}})}});
        results.push({id,ok:true,message:"Actualizada"});
      }catch(error){results.push({id,ok:false,message:error instanceof Error?error.message:"No se pudo actualizar"})}
    }
    return{total:results.length,succeeded:results.filter(r=>r.ok).length,failed:results.filter(r=>!r.ok).length,results};
  }

  async listTeams(search = "",teamIds:string[]|null=null) {
    const term = search.trim();
    const teams = await this.prisma.team.findMany({
      where: {
        id:teamIds===null?undefined:{in:teamIds},
        OR:term ? [
          { sourceId: { contains: term, mode: "insensitive" } },
          { name: { contains: term, mode: "insensitive" } },
          { company: { name: { contains: term, mode: "insensitive" } } },
          { program: { name: { contains: term, mode: "insensitive" } } },
          { unit: { name: { contains: term, mode: "insensitive" } } },
        ]:undefined,
      },
      include: {
        program: true,
        focusArea: true,
        company: { select: { name: true } },
        unit: { include: { company: true } },
        status: true,
        assignments: {
          where: { status: { code: "ACTIVO" }, role: { status: { code: "ACTIVO" } } },
          include: { person: true, role: true },
        },
      },
      orderBy: { sourceId: "asc" },
      take: 100,
    });
    return teams.map((team) => ({
      id: team.id,
      sourceId: team.sourceId,
      name:team.name,
      strategicType:team.strategicType,
      focusAreaId:team.focusAreaId,
      focusArea: team.focusArea?.name ?? null,
      program: team.program?.name ?? team.name,
      programId:team.programId,
      unit: team.unit?.name ?? null,
      unitId:team.unitId,
      companyId: team.companyId,
      company: team.company?.name ?? team.unit?.company?.name ?? null,
      status: team.status.name,
      statusId:team.statusId,
      members: team.assignments.map((assignment) => ({
        name: assignment.person.names,
        role: assignment.role.name,
      })),
    }));
  }

  async listTeamsPage(search="",roleNames:string[]=[],page=1,pageSize=20,teamIds:string[]|null=null){
    const term=search.trim();page=Math.max(1,page);pageSize=Math.min(100,Math.max(1,pageSize));
    const where:any={id:teamIds===null?undefined:{in:teamIds},assignments:roleNames.length?{some:{status:{code:"ACTIVO"},role:{name:{in:roleNames},status:{code:"ACTIVO"}}}}:undefined,OR:term?[{sourceId:{contains:term,mode:"insensitive"}},{name:{contains:term,mode:"insensitive"}},{company:{name:{contains:term,mode:"insensitive"}}},{program:{name:{contains:term,mode:"insensitive"}}},{unit:{name:{contains:term,mode:"insensitive"}}}]:undefined};
    const include={program:true,focusArea:true,company:{select:{name:true}},unit:{include:{company:true}},status:true,assignments:{where:{status:{code:"ACTIVO"},role:{status:{code:"ACTIVO"},name:roleNames.length?{in:roleNames}:undefined}},include:{person:true,role:true}}} as const;
    const[total,teams]=await Promise.all([this.prisma.team.count({where}),this.prisma.team.findMany({where,include,orderBy:{sourceId:"asc"},skip:(page-1)*pageSize,take:pageSize})]);
    const items=teams.map(team=>({id:team.id,sourceId:team.sourceId,name:team.name,strategicType:team.strategicType,focusAreaId:team.focusAreaId,focusArea:team.focusArea?.name??null,program:team.program?.name??team.name,programId:team.programId,unit:team.unit?.name??null,unitId:team.unitId,companyId:team.companyId,company:team.company?.name??team.unit?.company?.name??null,status:team.status.name,statusId:team.statusId,members:team.assignments.map(assignment=>({name:assignment.person.names,role:assignment.role.name}))}));
    return{items,total,page,pageSize,pages:Math.max(1,Math.ceil(total/pageSize))};
  }

  async teamFilterOptions(teamIds:string[]|null=null){const roles=await this.prisma.role.findMany({where:{status:{code:"ACTIVO"},assignments:{some:{status:{code:"ACTIVO"},teamId:teamIds===null?undefined:{in:teamIds}}}},select:{name:true},orderBy:{name:"asc"},distinct:["name"]});return{roles:roles.map(role=>({id:role.name,label:role.name}))}}

  async listAssignmentOptions(teamIds:string[]|null=null) {
    const [people, roles, teams,values,models] = await Promise.all([
      this.prisma.person.findMany({where:{status:{code:"ACTIVO"},assignments:teamIds===null?undefined:{some:{deletedAt:null,teamId:{in:teamIds}}}}, include: { company: true }, orderBy: { names: "asc" } }),
      this.prisma.role.findMany({where:{status:{code:"ACTIVO"}}, orderBy: { name: "asc" } }),
      this.prisma.team.findMany({where:{status:{code:"ACTIVO"},id:teamIds===null?undefined:{in:teamIds}}, include: { program: true }, orderBy: { sourceId: "asc" } }),
      this.prisma.catalogValue.findMany({where:{active:true,catalog:{code:{in:["ESTADO_ASIGNACION","ESTADO_ONBOARDING","MOTIVO_SIN_RUTA_DESARROLLO"]}}},include:{catalog:true},orderBy:{sortOrder:"asc"}}),
      this.prisma.assessmentModel.findMany({where:{active:true,versions:{some:{status:"PUBLISHED"}}},include:{role:{select:{id:true,name:true}},versions:{where:{status:"PUBLISHED"},select:{id:true,version:true,publishedAt:true},orderBy:[{publishedAt:"desc"},{version:"desc"}]}},orderBy:[{role:{name:"asc"}},{name:"asc"}]}),
    ]);
    return {
      people: people.map((item) => ({ id: item.id, label: [item.names,item.dni,item.company.name,item.email].filter(Boolean).join(" · ") })),
      roles: roles.map((item) => ({ id: item.id, label: item.name,modelCount:models.filter(model=>model.roleId===item.id).length })),
      teams: teams.map((item) => ({ id: item.id, label: `${item.sourceId} · ${item.name}` })),
      assignmentStatuses:values.filter(item=>item.catalog.code==="ESTADO_ASIGNACION").map(item=>({id:item.id,label:item.name,code:item.code})),
      onboardingStatuses:values.filter(item=>item.catalog.code==="ESTADO_ONBOARDING").map(item=>({id:item.id,label:item.name,code:item.code})),
      developmentExclusionReasons:values.filter(item=>item.catalog.code==="MOTIVO_SIN_RUTA_DESARROLLO").map(item=>({id:item.id,label:item.name,code:item.code})),
      maturityModels:models.map(item=>({id:item.id,roleId:item.role.id,label:item.name,version:item.versions[0]?.version??null,publishedAt:item.versions[0]?.publishedAt?.toISOString()??null})).sort((a,b)=>a.roleId.localeCompare(b.roleId)||String(b.publishedAt??"").localeCompare(String(a.publishedAt??""))||String(b.version??"").localeCompare(String(a.version??""),"es",{numeric:true})),
    };
  }

  async adminOptions(){
    const [companies,units,programs,businessPartners,values]=await Promise.all([
      this.prisma.company.findMany({where:{active:true},orderBy:{name:"asc"},select:{id:true,code:true,name:true}}),
      this.prisma.organizationalUnit.findMany({orderBy:{name:"asc"},select:{id:true,code:true,name:true,companyId:true}}),
      this.prisma.program.findMany({where:{active:true},orderBy:{name:"asc"},select:{id:true,code:true,name:true}}),
      this.prisma.businessPartner.findMany({where:{active:true},orderBy:{name:"asc"},select:{id:true,code:true,name:true}}),
      this.prisma.catalogValue.findMany({where:{active:true,catalog:{code:{in:["ESTADO_PERSONA","NIVEL_OCUPACIONAL","ESTADO_EQUIPO","TIPO_ROL","ESTADO_ROL","MODULO_CURSO","ESTADO_CURSO","AREA_ENFOQUE","BUSINESS_PARTNER","GERENCIA","DIVISION"]}}},orderBy:[{catalog:{code:"asc"}},{sortOrder:"asc"}],select:{id:true,code:true,name:true,catalog:{select:{code:true}}}}),
    ]);
    return{companies,units,programs,businessPartners:values.filter(value=>value.catalog.code==="BUSINESS_PARTNER").map(({catalog:_,...value})=>value),catalogs:Object.fromEntries(["ESTADO_PERSONA","NIVEL_OCUPACIONAL","ESTADO_EQUIPO","TIPO_ROL","ESTADO_ROL","MODULO_CURSO","ESTADO_CURSO","AREA_ENFOQUE","BUSINESS_PARTNER","GERENCIA","DIVISION"].map(code=>[code,values.filter(value=>value.catalog.code===code).map(({catalog:_,...value})=>value)]))};
  }

  async savePerson(id:string|null,input:Record<string,unknown>,userId:string){
    const current=id?await this.prisma.person.findUnique({where:{id},include:{status:true}}):null;if(id&&!current)throw new NotFoundException("No se encontró la persona");
    const data={dni:this.text(input,"dni")!,companyId:this.text(input,"companyId")!,names:this.text(input,"names")!,email:this.text(input,"email",false),phone:this.text(input,"phone",false),position:this.text(input,"position",false),occupationLevelId:this.text(input,"occupationLevelId",false),organizationalUnitId:this.text(input,"organizationalUnitId",false),managementId:this.text(input,"managementId",false),subManagementId:this.text(input,"subManagementId",false),divisionId:this.text(input,"divisionId",false),businessPartnerValueId:this.text(input,"businessPartnerValueId",false),businessPartnerId:null,statusId:this.text(input,"statusId")!};
    const [company,status,unit,occupationLevel,businessPartner]=await Promise.all([this.prisma.company.findUnique({where:{id:data.companyId}}),this.prisma.catalogValue.findFirst({where:{id:data.statusId,catalog:{code:"ESTADO_PERSONA"}}}),data.organizationalUnitId?this.prisma.organizationalUnit.findUnique({where:{id:data.organizationalUnitId}}):Promise.resolve(null),data.occupationLevelId?this.prisma.catalogValue.findFirst({where:{id:data.occupationLevelId,catalog:{code:"NIVEL_OCUPACIONAL"}}}):Promise.resolve(null),data.businessPartnerId?this.prisma.businessPartner.findUnique({where:{id:data.businessPartnerId}}):Promise.resolve(null)]);
    if(!company||!status||data.organizationalUnitId&&!unit||data.occupationLevelId&&!occupationLevel||data.businessPartnerId&&!businessPartner)throw new BadRequestException("Empresa, estructura, nivel ocupacional, business partner o estado inválido");
    if(current&&current.status.code==="ACTIVO"&&status.code!=="ACTIVO"&&await this.prisma.personRole.count({where:{personId:id!,status:{code:"ACTIVO"}}}))throw new BadRequestException("No se puede desactivar una persona con asignaciones activas");
    try{return await this.prisma.$transaction(async tx=>{const row=id?await tx.person.update({where:{id},data}):await tx.person.create({data});await tx.audit.create({data:{occurredAt:new Date(),userId,action:id?"UPDATE":"CREATE",entity:"PERSON",recordId:row.id,oldValue:current?this.snapshot(current):undefined,newValue:this.snapshot(row),result:"OK",origin:"WEB"}});return row})}catch(error:unknown){if(typeof error==="object"&&error&&"code" in error&&error.code==="P2002")throw new BadRequestException("Ya existe una persona con ese DNI en la empresa");throw error}
  }

  async saveTeam(id:string|null,input:Record<string,unknown>,userId:string){
    const current=id?await this.prisma.team.findUnique({where:{id},include:{status:true}}):null;if(id&&!current)throw new NotFoundException("No se encontró el equipo");
    const strategicType=this.text(input,"strategicType")!;
    if(!["NEGOCIO","PROGRAMA"].includes(strategicType))throw new BadRequestException("Tipo de equipo inválido");
    const companyId = current && input.companyId === undefined ? current.companyId : this.text(input,"companyId",false);
    if (!companyId && (!current || input.companyId !== undefined)) throw new BadRequestException("Selecciona la empresa del equipo");
    if (companyId && companyId !== current?.companyId && !await this.prisma.company.findFirst({where:{id:companyId,active:true}})) {
      throw new BadRequestException("Selecciona una empresa activa");
    }
    const data={sourceId:this.text(input,"sourceId")!,name:this.text(input,"name")!,strategicType:strategicType as "NEGOCIO"|"PROGRAMA",focusAreaId:this.text(input,"focusAreaId")!,statusId:this.text(input,"statusId")!,companyId};
    const [focusArea,status]=await Promise.all([this.prisma.catalogValue.findFirst({where:{id:data.focusAreaId,catalog:{code:"AREA_ENFOQUE"}}}),this.prisma.catalogValue.findFirst({where:{id:data.statusId,catalog:{code:"ESTADO_EQUIPO"}}})]);if(!focusArea||!status)throw new BadRequestException("Área de enfoque o estado inválido");
    if(current&&current.status.code==="ACTIVO"&&status.code!=="ACTIVO"&&await this.prisma.personRole.count({where:{teamId:id!,status:{code:"ACTIVO"}}}))throw new BadRequestException("No se puede desactivar un equipo con asignaciones activas");
    try{return await this.prisma.$transaction(async tx=>{const row=id?await tx.team.update({where:{id},data}):await tx.team.create({data});await tx.audit.create({data:{occurredAt:new Date(),userId,action:id?"UPDATE":"CREATE",entity:"TEAM",recordId:row.id,oldValue:current?this.snapshot(current):undefined,newValue:this.snapshot(row),result:"OK",origin:"WEB"}});return row})}catch(error:unknown){if(typeof error==="object"&&error&&"code" in error&&error.code==="P2002")throw new BadRequestException("Ya existe un equipo con ese código");throw error}
  }

  async saveRole(id:string|null,input:Record<string,unknown>,userId:string){
    const current=id?await this.prisma.role.findUnique({where:{id},include:{status:true}}):null;if(id&&!current)throw new NotFoundException("No se encontró el rol");
    const data={sourceId:this.text(input,"sourceId")!,name:this.text(input,"name")!,typeId:this.text(input,"typeId")!,statusId:this.text(input,"statusId")!};
    const [type,status]=await Promise.all([this.prisma.catalogValue.findFirst({where:{id:data.typeId,catalog:{code:"TIPO_ROL"}}}),this.prisma.catalogValue.findFirst({where:{id:data.statusId,catalog:{code:"ESTADO_ROL"}}})]);if(!type||!status)throw new BadRequestException("Tipo o estado del rol inválido");
    if(current&&current.status.code==="ACTIVO"&&status.code!=="ACTIVO"&&await this.prisma.personRole.count({where:{roleId:id!,status:{code:"ACTIVO"}}}))throw new BadRequestException("No se puede desactivar un rol con asignaciones activas");
    try{return await this.prisma.$transaction(async tx=>{const row=id?await tx.role.update({where:{id},data}):await tx.role.create({data});await tx.audit.create({data:{occurredAt:new Date(),userId,action:id?"UPDATE":"CREATE",entity:"ROLE",recordId:row.id,oldValue:current?this.snapshot(current):undefined,newValue:this.snapshot(row),result:"OK",origin:"WEB"}});return row})}catch(error:unknown){if(typeof error==="object"&&error&&"code" in error&&error.code==="P2002")throw new BadRequestException("Ya existe un rol con ese código");throw error}
  }

  async assignPerson(personId: string, roleId: string, teamId: string,administratorId:string,teamIds:string[]|null=null,development:{withoutDevelopmentPath:boolean;reasonCode?:string;detail?:string;modelIds?:string[]}={withoutDevelopmentPath:false}) {
    if (teamIds !== null && !teamIds.includes(teamId)) throw new ForbiddenException("El equipo no pertenece a tu alcance autorizado");
    const reasonCode=development.reasonCode?.trim()??"",detail=development.detail?.trim()??"";
    if(development.withoutDevelopmentPath&&!reasonCode)throw new BadRequestException("Selecciona un motivo de Sin ruta de desarrollo");
    if(development.withoutDevelopmentPath&&reasonCode==="OTRO"&&detail.length<10)throw new BadRequestException("El detalle para el motivo Otro debe tener al menos 10 caracteres");
    const selectedModelIds=[...new Set(development.modelIds??[])];
    const [person, role, team, status, onboarding, models,exclusionReason] = await Promise.all([
      this.prisma.person.findUnique({ where: { id: personId, assignments: teamIds === null ? undefined : { some: { deletedAt: null, teamId: { in: teamIds } } } },include:{status:true} }),
      this.prisma.role.findUnique({ where: { id: roleId },include:{status:true} }),
      this.prisma.team.findUnique({ where: { id: teamId },include:{status:true} }),
      this.prisma.catalogValue.findFirst({ where: { code: "ACTIVO", catalog: { code: "ESTADO_ASIGNACION" } } }),
      this.prisma.catalogValue.findFirst({ where: { code: development.withoutDevelopmentPath?"NO_APLICA":"PENDIENTE", catalog: { code: "ESTADO_ONBOARDING" } } }),
      selectedModelIds.length?this.prisma.assessmentModel.findMany({where:{id:{in:selectedModelIds},roleId,active:true,versions:{some:{status:"PUBLISHED"}}},select:{id:true,name:true}}):Promise.resolve([]),
      development.withoutDevelopmentPath?this.prisma.catalogValue.findFirst({where:{code:reasonCode,active:true,catalog:{code:"MOTIVO_SIN_RUTA_DESARROLLO"}},select:{code:true,name:true}}):Promise.resolve(null),
    ]);
    if (!person || !role || !team || !status || !onboarding) throw new NotFoundException("No se encontró la persona, rol, equipo o configuración requerida");
    if(person.status.code!=="ACTIVO")throw new BadRequestException("Solo se puede asignar una persona activa");
    if(role.status.code!=="ACTIVO")throw new BadRequestException("Solo se puede asignar un rol activo");
    if(team.status.code!=="ACTIVO")throw new BadRequestException("Solo se puede asignar a un equipo activo");
    if(development.withoutDevelopmentPath&&!exclusionReason)throw new BadRequestException("El motivo de Sin ruta de desarrollo no es válido o está inactivo");
    if(models.length!==selectedModelIds.length)throw new BadRequestException("Uno o más modelos no están publicados o no corresponden al rol seleccionado");
    if(development.withoutDevelopmentPath&&selectedModelIds.length)throw new BadRequestException("Una asignación sin ruta de desarrollo no puede tener modelos de madurez");
    if(!development.withoutDevelopmentPath&&selectedModelIds.length===0)throw new BadRequestException("Selecciona al menos un modelo de madurez aplicable");
    const existing = await this.prisma.personRole.findUnique({
      where: { personId_roleId_teamId: { personId, roleId, teamId } },
      include: { person: { select: { names: true } }, role: { select: { name: true } }, team: { select: { sourceId: true, name: true } } },
    });
    if (existing) throw new ConflictException({
      message: "La persona ya tiene ese rol en el equipo",
      existingAssignmentId: existing.id,
      personName: existing.person.names,
      roleName: existing.role.name,
      teamName: existing.team.name || existing.team.sourceId,
    });
    return this.prisma.$transaction(async (tx) => {
      const storedReason=development.withoutDevelopmentPath?`${exclusionReason!.name}${detail?`: ${detail}`:""}`:null;
      const assignment = await tx.personRole.create({ data: { personId, roleId, teamId, statusId: status.id, onboardingStatusId: onboarding.id, startDate: new Date(),developmentPathMode:development.withoutDevelopmentPath?"EXEMPT":"STANDARD",developmentExclusionReason:storedReason,developmentPathChangedAt:development.withoutDevelopmentPath?new Date():null,developmentPathChangedBy:development.withoutDevelopmentPath?administratorId:null,maturityModels:development.withoutDevelopmentPath?undefined:{create:selectedModelIds.map(assessmentModelId=>({assessmentModelId,assignedById:administratorId}))} } });
      const requiredCourses = development.withoutDevelopmentPath?[]:await tx.roleCourse.findMany({ where: { roleId, active: true } });
      const pending = await tx.catalogValue.findFirst({ where: { code: "PENDIENTE", catalog: { code: "ESTADO_PERSONA_CURSO" } } });
      const completedCodes=["TERMINADO","APROBADO","COMPLETADO"];
      const previous=requiredCourses.length?await tx.personCourse.findMany({where:{courseId:{in:requiredCourses.map(item=>item.courseId)},personRole:{personId,deletedAt:null},status:{code:{in:completedCodes}}},orderBy:{updatedAt:"desc"},select:{id:true,courseId:true,statusId:true,score:true,startDate:true,endDate:true}}):[];
      const recognized=new Map<string,(typeof previous)[number]>();for(const item of previous)if(!recognized.has(item.courseId))recognized.set(item.courseId,item);
      if (pending && requiredCourses.length) await tx.personCourse.createMany({ data: requiredCourses.map((item) => {const prior=recognized.get(item.courseId);return prior?{personRoleId:assignment.id,courseId:item.courseId,statusId:prior.statusId,score:prior.score,startDate:prior.startDate,endDate:prior.endDate,recognizedFromId:prior.id}:{personRoleId:assignment.id,courseId:item.courseId,statusId:pending.id}}), skipDuplicates: true });
      const reusedCourses=recognized.size,generatedCourses=requiredCourses.length-reusedCourses;
      await tx.audit.create({data:{occurredAt:new Date(),userId:administratorId,action:"CREATE",entity:"PERSON_ROLE",recordId:assignment.id,newValue:{personId,roleId,teamId,modelIds:selectedModelIds,developmentPathMode:assignment.developmentPathMode,developmentExclusionReasonCode:exclusionReason?.code??null,developmentExclusionReason:assignment.developmentExclusionReason,generatedCourses,reusedCourses},result:"OK",origin:"WEB"}});
      const variables={personName:person.names,roleName:role.name,teamCode:team.sourceId,teamName:team.name,assignedAt:assignment.startDate?.toLocaleDateString("es-PE",{timeZone:"UTC"})??""};
      const template=await tx.communicationTemplate.findFirst({where:{code:"ROLE_ASSIGNED",active:true}});
      await tx.communication.create({data:{eventType:"ROLE_ASSIGNED",recipient:person.email,subject:template?this.render(template.subjectTemplate,variables):`Nuevo rol asignado: ${role.name}`,templateCode:"ROLE_ASSIGNED",variables,status:person.email?"PENDIENTE":"OMITIDA_SIN_CORREO",source:"AUTOMATICA",dedupeKey:`ROLE_ASSIGNED:${assignment.id}`,personRoleId:assignment.id,requestedById:administratorId}});
      return { id: assignment.id, generatedCourses, reusedCourses,withoutDevelopmentPath:development.withoutDevelopmentPath };
    });
  }

  async updateAssignment(id:string,input:Record<string,unknown>,administratorId:string,teamIds:string[]|null=null){
    const current=await this.prisma.personRole.findUnique({where:{id,deletedAt:null},include:{status:true,onboardingStatus:true}});if(!current)throw new NotFoundException("No se encontró la asignación");
    if(teamIds!==null&&!teamIds.includes(current.teamId))throw new ForbiddenException("La asignación no pertenece a tus equipos autorizados");
    const statusId=this.text(input,"statusId")!,onboardingStatusId=this.text(input,"onboardingStatusId")!;
    const [status,onboarding]=await Promise.all([this.prisma.catalogValue.findFirst({where:{id:statusId,catalog:{code:"ESTADO_ASIGNACION"}}}),this.prisma.catalogValue.findFirst({where:{id:onboardingStatusId,catalog:{code:"ESTADO_ONBOARDING"}}})]);if(!status||!onboarding)throw new BadRequestException("Estado de asignación u onboarding inválido");
    const startDate=typeof input.startDate==="string"&&input.startDate?new Date(input.startDate):current.startDate;
    const requestedEnd=typeof input.endDate==="string"&&input.endDate?new Date(input.endDate):null;
    const active=status.code==="ACTIVO";const endDate=active?null:requestedEnd;if(!active&&!endDate)throw new BadRequestException("La fecha de fin es obligatoria al cerrar una asignación");if(startDate&&endDate&&endDate<startDate)throw new BadRequestException("La fecha de fin no puede ser anterior a la fecha de inicio");
    return this.prisma.$transaction(async tx=>{const updated=await tx.personRole.update({where:{id},data:{statusId,onboardingStatusId,startDate,endDate}});const action=active&&current.status.code!=="ACTIVO"?"REACTIVATE":"UPDATE";await tx.audit.create({data:{occurredAt:new Date(),userId:administratorId,action,entity:"PERSON_ROLE",recordId:id,oldValue:this.snapshot(current),newValue:this.snapshot(updated),result:"OK",origin:"WEB"}});if(current.status.code!==status.code){const detail=await tx.personRole.findUniqueOrThrow({where:{id},include:{person:true,role:true,team:true}});const eventType=active?"ROLE_REACTIVATED":"ROLE_CLOSED";await tx.communication.create({data:{eventType,recipient:detail.person.email,subject:active?`Rol reactivado: ${detail.role.name}`:`Rol cerrado: ${detail.role.name}`,templateCode:eventType,variables:{personName:detail.person.names,roleName:detail.role.name,teamCode:detail.team.sourceId,endDate:endDate?.toISOString().slice(0,10)??null},status:detail.person.email?"PENDIENTE":"OMITIDA_SIN_CORREO",source:"AUTOMATICA",dedupeKey:`${eventType}:${id}:${Date.now()}`,personRoleId:id,requestedById:administratorId}})}return updated});
  }

  async activateDevelopmentPath(id:string,modelIds:string[],administratorId:string,teamIds:string[]|null=null){
    const selectedModelIds=[...new Set(modelIds.filter(value=>typeof value==="string"&&Boolean(value.trim())).map(value=>value.trim()))];
    if(!selectedModelIds.length)throw new BadRequestException("Selecciona al menos un modelo de madurez aplicable");
    const current=await this.prisma.personRole.findUnique({where:{id,deletedAt:null},include:{status:true,onboardingStatus:true,person:true,role:true,team:true,maturityModels:{where:{active:true}},_count:{select:{courses:true}}}});
    if(!current)throw new NotFoundException("No se encontró la asignación");
    if(teamIds!==null&&!teamIds.includes(current.teamId))throw new ForbiddenException("La asignación no pertenece a tus equipos autorizados");
    if(current.status.code!=="ACTIVO")throw new BadRequestException("Solo se puede activar la ruta de una asignación activa");
    const [models,pendingCourse,pendingOnboarding]=await Promise.all([
      this.prisma.assessmentModel.findMany({where:{id:{in:selectedModelIds},roleId:current.roleId,active:true,versions:{some:{status:"PUBLISHED"}}},select:{id:true,name:true}}),
      this.prisma.catalogValue.findFirst({where:{code:"PENDIENTE",catalog:{code:"ESTADO_PERSONA_CURSO"}}}),
      this.prisma.catalogValue.findFirst({where:{code:"PENDIENTE",catalog:{code:"ESTADO_ONBOARDING"}}}),
    ]);
    if(models.length!==selectedModelIds.length)throw new BadRequestException("Uno o más modelos no están publicados o no corresponden al rol de la asignación");
    if(!pendingCourse||!pendingOnboarding)throw new BadRequestException("No se encontró la configuración requerida para activar la ruta");
    return this.prisma.$transaction(async tx=>{
      const requiredCourses=await tx.roleCourse.findMany({where:{roleId:current.roleId,active:true},select:{courseId:true}});
      const courseIds=requiredCourses.map(item=>item.courseId),completedCodes=["TERMINADO","APROBADO","COMPLETADO"];
      const [previous,currentCourses]=await Promise.all([
        courseIds.length?tx.personCourse.findMany({where:{courseId:{in:courseIds},personRole:{personId:current.personId,id:{not:id},deletedAt:null},status:{code:{in:completedCodes}}},orderBy:{updatedAt:"desc"},select:{id:true,courseId:true,statusId:true,score:true,startDate:true,endDate:true}}):Promise.resolve([]),
        courseIds.length?tx.personCourse.findMany({where:{personRoleId:id,courseId:{in:courseIds}},select:{id:true,courseId:true,status:{select:{code:true}}}}):Promise.resolve([]),
      ]);
      const recognized=new Map<string,(typeof previous)[number]>();for(const item of previous)if(!recognized.has(item.courseId))recognized.set(item.courseId,item);
      const existingByCourse=new Map(currentCourses.map(item=>[item.courseId,item]));
      const missingCourseIds=courseIds.filter(courseId=>!existingByCourse.has(courseId));
      if(current.developmentPathMode==="STANDARD"&&!missingCourseIds.length)throw new ConflictException("La asignación ya tiene una ruta de desarrollo activa y completa");
      let reusedCourses=0;
      for(const courseId of courseIds){
        const prior=recognized.get(courseId),existing=existingByCourse.get(courseId);
        if(existing){
          if(prior&&!completedCodes.includes(existing.status.code)){await tx.personCourse.update({where:{id:existing.id},data:{statusId:prior.statusId,score:prior.score,startDate:prior.startDate,endDate:prior.endDate,recognizedFromId:prior.id}});reusedCourses++}
          continue;
        }
        await tx.personCourse.create({data:prior?{personRoleId:id,courseId,statusId:prior.statusId,score:prior.score,startDate:prior.startDate,endDate:prior.endDate,recognizedFromId:prior.id}:{personRoleId:id,courseId,statusId:pendingCourse.id}});if(prior)reusedCourses++;
      }
      await tx.personRoleAssessmentModel.updateMany({where:{personRoleId:id},data:{active:false}});
      for(const assessmentModelId of selectedModelIds)await tx.personRoleAssessmentModel.upsert({where:{personRoleId_assessmentModelId:{personRoleId:id,assessmentModelId}},create:{personRoleId:id,assessmentModelId,assignedById:administratorId},update:{active:true,assignedAt:new Date(),assignedById:administratorId}});
      const updated=await tx.personRole.update({where:{id},data:{developmentPathMode:"STANDARD",developmentExclusionReason:null,developmentPathChangedAt:new Date(),developmentPathChangedBy:administratorId,onboardingStatusId:pendingOnboarding.id}});
      const generatedCourses=missingCourseIds.filter(courseId=>!recognized.has(courseId)).length;
      await tx.audit.create({data:{occurredAt:new Date(),userId:administratorId,action:"ACTIVATE_DEVELOPMENT_PATH",entity:"PERSON_ROLE",recordId:id,oldValue:this.snapshot(current),newValue:{...this.snapshot(updated),modelIds:selectedModelIds,reusedCourses,generatedCourses,existingCourses:currentCourses.length,totalCourses:courseIds.length},result:"OK",origin:"WEB"}});
      return{id,personName:current.person.names,roleName:current.role.name,teamName:current.team.name,totalCourses:courseIds.length,existingCourses:currentCourses.length,reusedCourses,generatedCourses,modelCount:selectedModelIds.length,developmentPathMode:updated.developmentPathMode};
    });
  }

  async previewDevelopmentPath(id:string,teamIds:string[]|null=null){
    const current=await this.prisma.personRole.findUnique({where:{id,deletedAt:null},include:{status:true,person:true,role:true,team:true,maturityModels:{where:{active:true}},_count:{select:{courses:true}}}});
    if(!current)throw new NotFoundException("No se encontró la asignación");
    if(teamIds!==null&&!teamIds.includes(current.teamId))throw new ForbiddenException("La asignación no pertenece a tus equipos autorizados");
    if(current.status.code!=="ACTIVO")throw new BadRequestException("Solo se puede activar la ruta de una asignación activa");
    const requiredCourses=await this.prisma.roleCourse.findMany({where:{roleId:current.roleId,active:true},select:{course:{select:{id:true,name:true,module:{select:{name:true}}}}},orderBy:{course:{name:"asc"}}});
    const courseIds=requiredCourses.map(item=>item.course.id),completedCodes=["TERMINADO","APROBADO","COMPLETADO"];
    const [previous,currentCourses]=await Promise.all([courseIds.length?this.prisma.personCourse.findMany({where:{courseId:{in:courseIds},personRole:{personId:current.personId,id:{not:id}},status:{code:{in:completedCodes}}},orderBy:{updatedAt:"desc"},select:{id:true,courseId:true,personRole:{select:{teamId:true,role:{select:{name:true}}}}}}):Promise.resolve([]),courseIds.length?this.prisma.personCourse.findMany({where:{personRoleId:id,courseId:{in:courseIds}},select:{courseId:true,status:{select:{code:true}}}}):Promise.resolve([])]);
    const recognized=new Map<string,(typeof previous)[number]>();for(const item of previous)if(!recognized.has(item.courseId))recognized.set(item.courseId,item);
    const existingByCourse=new Map(currentCourses.map(item=>[item.courseId,item])),missingCourseIds=courseIds.filter(courseId=>!existingByCourse.has(courseId));
    if(current.developmentPathMode==="STANDARD"&&!missingCourseIds.length)throw new ConflictException("La asignación ya tiene una ruta de desarrollo activa y completa");
    const courses=requiredCourses.map(item=>{const existing=existingByCourse.get(item.course.id),prior=recognized.get(item.course.id),shouldRecognize=(!existing||!completedCodes.includes(existing.status.code))&&Boolean(prior);return{id:item.course.id,name:item.course.name,module:item.course.module.name,alreadyAssigned:Boolean(existing),recognized:shouldRecognize,recognizedFromRole:shouldRecognize&&prior&&(teamIds===null||teamIds.includes(prior.personRole.teamId))?prior.personRole.role.name:null}});
    return{assignmentId:id,personName:current.person.names,roleName:current.role.name,teamName:current.team.name,totalCourses:courses.length,existingCourses:currentCourses.length,missingCourses:missingCourseIds.length,reusedCourses:courses.filter(item=>item.recognized).length,generatedCourses:missingCourseIds.filter(courseId=>!recognized.has(courseId)).length,courses};
  }
}
