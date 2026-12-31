import { BadRequestException, ForbiddenException, Injectable, NotFoundException, Optional } from "@nestjs/common";
import {
  UserCapabilitiesSchema,
  type ModuleCapability,
  type UserCapabilities,
} from "@mochelab/shared";
import { MODULES, OPERATIONAL_WRITE_MODULES } from "./access.data";
import { PrismaService } from "../database/prisma.service";

export type ProfileCode = "COLABORADOR" | "FACILITADOR" | "ADMIN" | "SYSTEM";
export function profileCode(value?:string):ProfileCode{const code=value?.toUpperCase();return code==="SYSTEM"?"SYSTEM":code==="ADMIN"?"ADMIN":code==="FACILITADOR"?"FACILITADOR":"COLABORADOR"}

@Injectable()
export class AccessService {
  constructor(@Optional() private readonly prisma?:PrismaService){}

  private defaults(profile:ProfileCode):UserCapabilities {
    const modules: ModuleCapability[] = MODULES.map((module) => {
      const system = profile === "SYSTEM";
      const participant = profile === "COLABORADOR";
      const canView = system || (participant
        ? ["PERSONAS", "MADUREZ"].includes(module.code)
        : !["CATALOGOS", "USUARIOS", "MIGRACIONES", "AUDITORIA"].includes(module.code)
          && (module.code !== "PROCESOS" || profile === "ADMIN"));
      const canWrite = system || (participant ? module.code === "MADUREZ" : OPERATIONAL_WRITE_MODULES.has(module.code));

      return {
        ...module,
        canView,
        canCreate: module.code !== "INICIO" && canWrite,
        canEdit: module.code !== "INICIO" && canWrite,
        canDelete: profile==="SYSTEM" && !["INICIO", "AUDITORIA"].includes(module.code),
      };
    });

    return UserCapabilitiesSchema.parse({ profile, modules });
  }

  async getCapabilities(profile: ProfileCode): Promise<UserCapabilities> {
    const limits = this.defaults(profile);
    if(!this.prisma)return limits;
    const stored=await this.prisma.profileModule.findMany({
      where:{profile:{code:profile,catalog:{code:"PERFIL_USUARIO"}},module:{active:true}},
      include:{module:true},
      orderBy:{module:{sortOrder:"asc"}},
    });
    if(!stored.length)return limits;
    const storedByCode = new Map(stored.map(row => [row.module.code, row]));
    return UserCapabilitiesSchema.parse({ profile, modules: limits.modules.flatMap(limit => {
      const row = storedByCode.get(limit.code);
      if (!row) return [];
      const canView = limit.canView && row.canView;
      return [{
        ...limit, name: row.module.name, route: row.module.route ?? "/", icon: row.module.icon ?? "circle",
        sortOrder: row.module.sortOrder, canView,
        canCreate: canView && limit.canCreate && row.canCreate,
        canEdit: canView && limit.canEdit && row.canEdit,
        canDelete: canView && limit.canDelete && row.canDelete,
      }];
    }) });
  }
  async getTeamScope(profile:ProfileCode,email?:string):Promise<string[]|null>{
    if(profile==="ADMIN"||profile==="SYSTEM"||!this.prisma)return null;
    const normalized=email?.trim().toLowerCase();
    if(!normalized)throw new ForbiddenException("Falta identificar la cuenta de desarrollo");
    const user=await this.prisma.user.findUnique({where:{email:normalized},include:{
      profile:true,
      status:true,
      teams:{select:{teamId:true}},person:{select:{dni:true,assignments:{where:{status:{code:"ACTIVO"}},select:{teamId:true}}}},
    }});
    if(!user||user.status.code!=="ACTIVO"||user.profile.code!==profile)throw new ForbiddenException("La cuenta no está activa o no corresponde al perfil indicado");
    if(profile==="FACILITADOR")return [...new Set(user.teams.map(item=>item.teamId))];
    if(!user.person?.dni?.trim())throw new ForbiddenException("La cuenta de Participante debe estar vinculada a una persona con DNI");
    return [...new Set(user.person.assignments.map(item=>item.teamId))];
  }
  async getPersonId(profile:ProfileCode,email?:string):Promise<string|null>{
    if(!this.prisma)return null;
    // Facilitators operate through their explicitly granted team scope; unlike
    // collaborators, they do not need to represent a person in the directory.
    if(profile==="ADMIN"||profile==="SYSTEM"||profile==="FACILITADOR")return null;
    const normalized=email?.trim().toLowerCase();
    if(!normalized)throw new ForbiddenException("Falta identificar la cuenta de desarrollo");
    const user=await this.prisma.user.findUnique({where:{email:normalized},include:{profile:true,status:true}});
    if(!user||user.status.code!=="ACTIVO"||user.profile.code!==profile)throw new ForbiddenException("La cuenta no está activa o no corresponde al perfil indicado");
    if(!user.personId)throw new ForbiddenException("La cuenta no está vinculada a una persona");
    return user.personId;
  }
  async getUserId(profile:ProfileCode,email?:string):Promise<string>{
    if(!this.prisma)throw new ForbiddenException("Base de datos no disponible");
    const normalized=email?.trim().toLowerCase();
    if(!normalized)throw new ForbiddenException("Falta identificar la cuenta de desarrollo");
    const user=await this.prisma.user.findUnique({where:{email:normalized},include:{profile:true,status:true}});
    const accepted=profile==="ADMIN"?["ADMIN","SYSTEM"]:[profile];
    if(!user||user.status.code!=="ACTIVO"||!accepted.includes(user.profile.code as ProfileCode))throw new ForbiddenException("La cuenta no está activa o no corresponde al perfil indicado");
    return user.id;
  }
  async permissionMatrix(){
    if(!this.prisma)throw new BadRequestException("Base de datos no disponible");
    const profiles=await this.prisma.catalogValue.findMany({where:{active:true,catalog:{code:"PERFIL_USUARIO"},code:{in:["COLABORADOR","FACILITADOR","ADMIN","SYSTEM"]}},orderBy:{sortOrder:"asc"},include:{profileModuleAccesses:{include:{module:true}}}});
    return profiles.map(profile => {
      const limits = new Map(this.defaults(profileCode(profile.code)).modules.map(item => [item.code, item]));
      return { id: profile.id, code: profile.code, name: profile.name,
        modules: profile.profileModuleAccesses.sort((a,b)=>a.module.sortOrder-b.module.sortOrder).map(row => {
          const limit = limits.get(row.module.code as ModuleCapability["code"]);
          const allowed = { canView: Boolean(limit?.canView), canCreate: Boolean(limit?.canCreate),
            canEdit: Boolean(limit?.canEdit), canDelete: Boolean(limit?.canDelete) };
          const canView = allowed.canView && row.canView;
          return { moduleId: row.moduleId, code: row.module.code, name: row.module.name, allowed, canView,
            canCreate: canView && allowed.canCreate && row.canCreate,
            canEdit: canView && allowed.canEdit && row.canEdit,
            canDelete: canView && allowed.canDelete && row.canDelete };
        }) };
    });
  }
  async updatePermission(profileId:string,moduleId:string,input:{canView:boolean;canCreate:boolean;canEdit:boolean;canDelete:boolean},administratorId:string){
    if(!this.prisma)throw new BadRequestException("Base de datos no disponible");
    const current=await this.prisma.profileModule.findUnique({where:{profileId_moduleId:{profileId,moduleId}},include:{profile:true,module:true}});
    if(!current)throw new NotFoundException("No se encontró la asignación de permisos");
    const actor=await this.prisma.user.findUnique({where:{id:administratorId},include:{profile:true}});if(!actor)throw new ForbiddenException("No se encontró la cuenta administradora");
    if(actor.profile.code!=="SYSTEM")throw new ForbiddenException("Solo SYSTEM puede modificar los permisos");
    const allowed = this.defaults(profileCode(current.profile.code)).modules.find(module => module.code === current.module.code);
    if (!allowed || (["canView","canCreate","canEdit","canDelete"] as const).some(key => input[key] && !allowed[key])) {
      throw new ForbiddenException("El perfil no admite este permiso");
    }
    const normalized={canView:input.canView,canCreate:input.canView&&input.canCreate,canEdit:input.canView&&input.canEdit,canDelete:input.canView&&input.canDelete};
    return this.prisma.$transaction(async tx=>{const updated=await tx.profileModule.update({where:{profileId_moduleId:{profileId,moduleId}},data:normalized});await tx.audit.create({data:{occurredAt:new Date(),userId:administratorId,action:"UPDATE_PERMISSION",entity:"PROFILE_MODULE",recordId:profileId+":"+moduleId,oldValue:{canView:current.canView,canCreate:current.canCreate,canEdit:current.canEdit,canDelete:current.canDelete},newValue:normalized,result:"OK",origin:"WEB"}});return updated});
  }
}
