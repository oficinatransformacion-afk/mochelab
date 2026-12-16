import { describe, expect, it, vi } from "vitest";
import { AcademyRepository } from "./academy.repository";

describe("AcademyRepository learning routes",()=>{
  it("calculates progress against the current active role curriculum",async()=>{
    const prisma={personRole:{findMany:vi.fn().mockResolvedValue([{
      id:"assignment-1",personId:"person-1",person:{names:"María José",dni:"71932428",company:{name:"DANPER TRUJILLO SAC"}},
      role:{name:"DUEÑO DE PROGRAMA",roleCourses:[
        {courseId:"course-1",course:{id:"course-1",name:"Curso terminado",module:{name:"Postulante"}}},
        {courseId:"course-2",course:{id:"course-2",name:"Curso agregado a la malla",module:{name:"Principiante"}}},
      ]},team:{sourceId:"38",name:"Digitalización",program:null},courses:[
        {courseId:"course-1",course:{name:"Curso terminado",module:{name:"Postulante"}},status:{name:"TERMINADO",code:"TERMINADO"},score:18},
      ],
    }])}};
    const repository=new AcademyRepository(prisma as never);

    const [route]=await repository.learningRoutes(null);

    expect(route).toEqual(expect.objectContaining({total:2,completed:1,pending:1,progress:50,situation:"EN_PROGRESO"}));
    expect(route.courses[1]).toEqual(expect.objectContaining({id:"course-2",statusCode:"PENDIENTE"}));
    expect(prisma.personRole.findMany).toHaveBeenCalledWith(expect.objectContaining({
      where:expect.objectContaining({
        status:{code:"ACTIVO"},
        person:{status:{code:"ACTIVO"}},
        developmentPathMode:"STANDARD",
        role:{roleCourses:{some:{active:true,course:{status:{code:"ACTIVO"}}}}},
      }),
    }));
  });

  it("excludes assignments without an active role curriculum from learning routes",async()=>{
    const prisma={personRole:{findMany:vi.fn().mockResolvedValue([{
      id:"assignment-without-route",personId:"person-1",person:{names:"Rosmer",dni:"44277195",company:{name:"DANPER TRUJILLO SAC"}},
      role:{name:"ALIADO",roleCourses:[]},team:{sourceId:"34",name:"Otros",program:null},courses:[
        {courseId:"course-1",course:{name:"Curso terminado",module:{name:"1. POSTULANTE"}},status:{name:"TERMINADO",code:"TERMINADO"},score:18},
        {courseId:"course-2",course:{name:"Curso pendiente",module:{name:"1. POSTULANTE"}},status:{name:"PENDIENTE",code:"PENDIENTE"},score:null},
      ],
    }])}};
    const repository=new AcademyRepository(prisma as never);

    const routes=await repository.learningRoutes(null);

    expect(routes).toEqual([]);
  });
});
