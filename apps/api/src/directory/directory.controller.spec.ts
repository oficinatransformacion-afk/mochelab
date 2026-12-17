import { describe, expect, it, vi } from "vitest";
import { DirectoryController } from "./directory.controller";

describe("DirectoryController people directory",()=>{
  it("lists the complete directory without applying the logged-in user's team scope",async()=>{
    const repository={listPeoplePage:vi.fn().mockResolvedValue({items:[],total:0,page:1,pageSize:20,pages:1})};
    const access={getTeamScope:vi.fn(),getPersonId:vi.fn()};
    const controller=new DirectoryController(repository as never,access as never,{} as never,{} as never);

    await controller.listPeople(undefined,"1","20",undefined,undefined,undefined,undefined,undefined,undefined,undefined,undefined,undefined);

    expect(repository.listPeoplePage).toHaveBeenCalledWith(expect.objectContaining({page:1,pageSize:20}));
    expect(access.getTeamScope).not.toHaveBeenCalled();
    expect(access.getPersonId).not.toHaveBeenCalled();
  });

  it("offers global directory filter values",async()=>{
    const repository={peopleFilterOptions:vi.fn().mockResolvedValue({companies:[]})};
    const access={getTeamScope:vi.fn()};
    const controller=new DirectoryController(repository as never,access as never,{} as never,{} as never);

    await controller.peopleFilterOptions();

    expect(repository.peopleFilterOptions).toHaveBeenCalledWith();
    expect(access.getTeamScope).not.toHaveBeenCalled();
  });

  it("opens a complete Perfil 360 without applying the logged-in user's team scope",async()=>{
    const repository={getPersonProfile:vi.fn().mockResolvedValue({id:"person-2",assignments:[]})};
    const access={getTeamScope:vi.fn(),getPersonId:vi.fn()};
    const controller=new DirectoryController(repository as never,access as never,{} as never,{} as never);

    await controller.personProfile("person-2");

    expect(repository.getPersonProfile).toHaveBeenCalledWith("person-2");
    expect(access.getTeamScope).not.toHaveBeenCalled();
    expect(access.getPersonId).not.toHaveBeenCalled();
  });
});
