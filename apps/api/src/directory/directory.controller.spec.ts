import { describe, expect, it, vi } from "vitest";
import { DirectoryController } from "./directory.controller";

describe("DirectoryController people directory",()=>{
  it("limits the directory to the manager's assigned teams",async()=>{
    const repository={listPeoplePage:vi.fn().mockResolvedValue({items:[],total:0,page:1,pageSize:20,pages:1})};
    const access={getTeamScope:vi.fn().mockResolvedValue(["team-1"])};
    const controller=new DirectoryController(repository as never,access as never,{} as never,{} as never);

    await controller.listPeople(undefined,"1","20",undefined,undefined,undefined,undefined,undefined,undefined,undefined,undefined,undefined,"FACILITADOR","manager@example.invalid");

    expect(repository.listPeoplePage).toHaveBeenCalledWith(expect.objectContaining({page:1,pageSize:20}),["team-1"]);
    expect(access.getTeamScope).toHaveBeenCalledWith("FACILITADOR","manager@example.invalid");
  });

  it("offers global directory filter values to an administrator",async()=>{
    const repository={peopleFilterOptions:vi.fn().mockResolvedValue({companies:[]})};
    const access={getTeamScope:vi.fn().mockResolvedValue(null)};
    const controller=new DirectoryController(repository as never,access as never,{} as never,{} as never);

    await controller.peopleFilterOptions("ADMIN","admin@example.invalid");

    expect(repository.peopleFilterOptions).toHaveBeenCalledWith(null);
    expect(access.getTeamScope).toHaveBeenCalledWith("ADMIN","admin@example.invalid");
  });

  it("opens the participant's own complete profile and rejects another person's profile",async()=>{
    const repository={getPersonProfile:vi.fn().mockResolvedValue({id:"person-2",assignments:[]})};
    const access={getTeamScope:vi.fn(),getPersonId:vi.fn().mockResolvedValue("person-2")};
    const controller=new DirectoryController(repository as never,access as never,{} as never,{} as never);

    await controller.personProfile("person-2","COLABORADOR","participant@example.invalid");
    await expect(controller.personProfile("person-3","COLABORADOR","participant@example.invalid")).rejects.toThrow("su propio Perfil 360");

    expect(repository.getPersonProfile).toHaveBeenCalledExactlyOnceWith("person-2",null);
    expect(access.getTeamScope).not.toHaveBeenCalled();
  });
});
