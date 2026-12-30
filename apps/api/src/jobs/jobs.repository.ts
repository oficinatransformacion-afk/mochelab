import {Injectable} from "@nestjs/common";
import {Prisma} from "@prisma/client";
import {PrismaService} from "../database/prisma.service";

@Injectable()
export class JobsRepository{
 constructor(private readonly prisma:PrismaService){}
 private definitions=[
  {code:"RECONSTRUIR_RUTAS",name:"Reconstruir rutas de aprendizaje",description:"Crea cursos pendientes faltantes según la malla vigente de cada rol activo."},
  {code:"RECALCULAR_OKR",name:"Recalcular cumplimiento OKR",description:"Recalcula el porcentaje de cumplimiento desde línea base, meta, valor actual y dirección."},
 ];
 async list(){const audits=await this.prisma.audit.findMany({where:{entity:"JOB"},orderBy:{occurredAt:"desc"},take:20});return this.definitions.map(job=>({...job,lastRun:audits.find(x=>x.recordId===job.code)??null}))}
 async run(code:string,userId:string){const started=new Date();try{const result=code==="RECONSTRUIR_RUTAS"?await this.rebuildRoutes():await this.recalculateOkr();await this.prisma.audit.create({data:{occurredAt:new Date(),userId,action:"RUN",entity:"JOB",recordId:code,newValue:result as Prisma.InputJsonValue,result:"OK",origin:"WEB"}});return{code,startedAt:started,finishedAt:new Date(),...result}}catch(error){await this.prisma.audit.create({data:{occurredAt:new Date(),userId,action:"RUN",entity:"JOB",recordId:code,newValue:{message:error instanceof Error?error.message:"Error inesperado"},result:"ERROR",origin:"WEB"}});throw error}}
 private async rebuildRoutes(){const pending=await this.prisma.catalogValue.findFirstOrThrow({where:{code:"PENDIENTE",catalog:{code:"ESTADO_PERSONA_CURSO"}}});const assignments=await this.prisma.personRole.findMany({where:{deletedAt:null,status:{code:"ACTIVO"},developmentPathMode:"STANDARD"},select:{id:true,roleId:true}});let created=0;for(const assignment of assignments){const courses=await this.prisma.roleCourse.findMany({where:{roleId:assignment.roleId,active:true},select:{courseId:true}});const result=await this.prisma.personCourse.createMany({data:courses.map(x=>({personRoleId:assignment.id,courseId:x.courseId,statusId:pending.id})),skipDuplicates:true});created+=result.count}return{processed:assignments.length,created}}
 private async recalculateOkr(){const rows=await this.prisma.objective.findMany({where:{isSystemPlaceholder: false, consolidatedIntoId: null,baseline:{not:null},target:{not:null},actual:{not:null}},include:{direction:true}});let updated=0;for(const row of rows){const baseline=Number(row.baseline),target=Number(row.target),actual=Number(row.actual),denominator=Math.abs(target-baseline);if(!denominator)continue;const descending=row.direction.code.includes("DESC");const raw=descending?(baseline-actual)/(baseline-target):(actual-baseline)/(target-baseline);const achievement=Math.max(0,Math.min(999.99,Math.round(raw*10000)/100));await this.prisma.objective.update({where:{id:row.id},data:{achievement}});updated++}return{processed:rows.length,updated}}
}
