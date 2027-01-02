import { BadRequestException, Body, ConflictException, Controller, ForbiddenException, Get, Headers, Param, Patch, Post, Query, StreamableFile, UploadedFile, UseInterceptors } from "@nestjs/common";
import { FileInterceptor } from "@nestjs/platform-express";
import { createHash } from "node:crypto";
import type { Prisma } from "@prisma/client";
import { AllowProfiles, RequirePermission } from "../access/access.decorators";
import { AccessService, profileCode, type ProfileCode } from "../access/access.service";
import { AnnualObjectivesRepository } from "./annual-objectives.repository";
import { buildOkrWorkbook, previewOkrWorkbook, type OkrFilters } from "./okr-workbook";

type WorkbookInput = { originalname: string; buffer: Buffer };
type ImportQuery = Partial<Record<keyof OkrFilters | "review", string>>;
const workbookFile = () => UseInterceptors(FileInterceptor("file", { limits: { files: 1, fileSize: 3 * 1024 * 1024 } }));

@RequirePermission("OBJETIVOS", "view")
@Controller("annual-objectives")
export class AnnualObjectivesController {
  constructor(private readonly repository: AnnualObjectivesRepository, private readonly access: AccessService) {}
  private profile(value?: string): ProfileCode { return profileCode(value); }
  private body(value: unknown) { if (!value || typeof value !== "object") throw new BadRequestException("Datos inválidos"); return value as Record<string, unknown>; }
  private year(value?: string) {
    const year = Number(value);
    if (!Number.isInteger(year) || year < 2000 || year > 2100) throw new BadRequestException("Indica un año válido.");
    return year;
  }

  private async permittedImport(query: ImportQuery, profile?: string, email?: string) {
    const identity = this.profile(profile);
    const teamId = query.teamId;
    if (typeof teamId !== "string" || !/^[\da-f]{8}-[\da-f]{4}-[\da-f]{4}-[\da-f]{4}-[\da-f]{12}$/i.test(teamId)) {
      throw new BadRequestException("Selecciona un equipo en los filtros.");
    }
    const [scope, actor] = await Promise.all([this.access.getTeamScope(identity, email), this.access.getUserId(identity, email)]);
    if (scope !== null && !scope.includes(teamId)) throw new ForbiddenException("El equipo no está asignado a tu cuenta.");
    const filter = (value?: string) => typeof value === "string" ? value.trim() : "";
    const filters = { year: this.year(query.year), teamId, cycle: filter(query.cycle), level: filter(query.level),
      status: filter(query.status), search: filter(query.search) };
    return { actor, identity, filters };
  }
  private async importContext(filters: OkrFilters, transaction?: Prisma.TransactionClient) {
    const [objectives, options] = await Promise.all([
      this.repository.list([filters.year], "", [filters.teamId], transaction),
      this.repository.options([filters.teamId], transaction),
    ]);
    const team = options.teams.find(item => item.id === filters.teamId);
    if (!team) throw new BadRequestException("El equipo seleccionado ya no está disponible.");
    return { team, filters, objectives, options };
  }
  private workbook(file?: WorkbookInput) {
    if (!file?.originalname.toLowerCase().endsWith(".xlsx") || file.buffer.subarray(0, 2).toString() !== "PK") {
      throw new BadRequestException("Selecciona un archivo Excel .xlsx.");
    }
    return file.buffer;
  }
  private reviewStamp(filters: OkrFilters, preview: ReturnType<typeof previewOkrWorkbook>) {
    return createHash("sha256").update(JSON.stringify({ filters, preview })).digest("hex");
  }

  @Get("import/template")
  @AllowProfiles("SYSTEM", "ADMIN", "FACILITADOR")
  async importTemplate(@Query() query: ImportQuery, @Headers("x-mochelab-demo-profile") profile?: string, @Headers("x-mochelab-demo-user-email") email?: string) {
    const { filters } = await this.permittedImport(query, profile, email);
    const context = await this.importContext(filters);
    return new StreamableFile(buildOkrWorkbook(context), {
      type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      disposition: `attachment; filename="OKRs-${filters.year}-${context.team.sourceId.replace(/[^\w-]/g, "-")}.xlsx"`,
    });
  }

  @Post("import/preview")
  @AllowProfiles("SYSTEM", "ADMIN", "FACILITADOR")
  @workbookFile()
  async importPreview(@Query() query: ImportQuery, @UploadedFile() file?: WorkbookInput,
    @Headers("x-mochelab-demo-profile") profile?: string, @Headers("x-mochelab-demo-user-email") email?: string) {
    const { filters } = await this.permittedImport(query, profile, email);
    const result = previewOkrWorkbook(this.workbook(file), await this.importContext(filters));
    return { year: result.year, issues: result.issues, actions: result.actions, unchanged: result.unchanged, review: this.reviewStamp(filters, result) };
  }

  @Post("import/confirm")
  @AllowProfiles("SYSTEM", "ADMIN", "FACILITADOR")
  @workbookFile()
  async importConfirm(@Query() query: ImportQuery, @UploadedFile() file?: WorkbookInput,
    @Headers("x-mochelab-demo-profile") profile?: string, @Headers("x-mochelab-demo-user-email") email?: string) {
    const { filters, actor, identity } = await this.permittedImport(query, profile, email);
    const buffer = this.workbook(file);
    const permissions = (await this.access.getCapabilities(identity)).modules.find(item => item.code === "OBJETIVOS");
    return this.repository.importTransaction(async transaction => {
      const result = previewOkrWorkbook(buffer, await this.importContext(filters, transaction));
      if (result.issues.length || !result.operations.length || query.review !== this.reviewStamp(filters, result)) {
        throw new ConflictException("La carga cambió o contiene observaciones. Revisa nuevamente el Excel.");
      }
      if (result.operations.some(item => item.kind === "updateKr" ? !permissions?.canEdit : !permissions?.canCreate)) {
        throw new ForbiddenException("Tu perfil no tiene permiso para todas las acciones de esta carga.");
      }
      const teams = [filters.teamId];
      const created = new Map<string, string>();
      let addedKrs = 0;
      let updatedKrs = 0;
      for (const item of result.operations) {
        if (item.kind === "objective") {
          const objective = await this.repository.create(item.input, teams, actor, false, transaction);
          created.set(item.reference, objective.id);
        } else if (item.kind === "newKr") {
          const id = item.objectiveId ?? (item.reference ? created.get(item.reference) : undefined);
          if (!id) throw new BadRequestException("Falta el objetivo del nuevo KR.");
          await this.repository.createKeyResult(id, item.input, actor, teams, transaction);
          addedKrs++;
        } else {
          await this.repository.updateKeyResult(item.id, item.input, actor, teams, transaction);
          updatedKrs++;
        }
      }
      return { objectives: created.size, addedKrs, updatedKrs };
    }).catch(error => {
      if (error?.code === "P2034" || error?.code === "P2002") throw new ConflictException("Hubo otra carga o edición al mismo tiempo. Revisa el Excel nuevamente.");
      throw error;
    });
  }

  @Get() async list(@Query("years") years?: string, @Query("search") search?: string, @Headers("x-mochelab-demo-profile") profile?: string, @Headers("x-mochelab-demo-user-email") email?: string) { return this.repository.list((years ?? "").split(",").filter(Boolean).map(Number), search, await this.access.getTeamScope(this.profile(profile), email)); }
  @Get("options") async options(@Headers("x-mochelab-demo-profile") profile?: string, @Headers("x-mochelab-demo-user-email") email?: string) { return this.repository.options(await this.access.getTeamScope(this.profile(profile), email)); }
  @Post() @RequirePermission("OBJETIVOS", "create") async create(@Body() input: unknown, @Headers("x-mochelab-demo-profile") profile?: string, @Headers("x-mochelab-demo-user-email") email?: string) { const identity = this.profile(profile); return this.repository.create(this.body(input), await this.access.getTeamScope(identity, email), await this.access.getUserId(identity, email), identity === "ADMIN" || identity === "SYSTEM"); }
  @Patch(":id") @RequirePermission("OBJETIVOS", "edit") async update(@Param("id") id: string, @Body() input: unknown, @Headers("x-mochelab-demo-profile") profile?: string, @Headers("x-mochelab-demo-user-email") email?: string) { const identity = this.profile(profile); return this.repository.update(id, this.body(input), await this.access.getTeamScope(identity, email), await this.access.getUserId(identity, email), identity === "ADMIN" || identity === "SYSTEM"); }
  @Post(":id/key-results") @RequirePermission("OBJETIVOS", "create") async createKeyResult(@Param("id") id: string, @Body() input: unknown, @Headers("x-mochelab-demo-profile") profile?: string, @Headers("x-mochelab-demo-user-email") email?: string) {
    const identity = this.profile(profile);
    const [actor, teams] = await Promise.all([this.access.getUserId(identity, email), this.access.getTeamScope(identity, email)]);
    return this.repository.createKeyResult(id, this.body(input), actor, teams);
  }
  @Patch("key-results/:id") @RequirePermission("OBJETIVOS", "edit") async updateKeyResult(@Param("id") id: string, @Body() input: unknown, @Headers("x-mochelab-demo-profile") profile?: string, @Headers("x-mochelab-demo-user-email") email?: string) {
    const identity = this.profile(profile);
    const [actor, teams] = await Promise.all([this.access.getUserId(identity, email), this.access.getTeamScope(identity, email)]);
    return this.repository.updateKeyResult(id, this.body(input), actor, teams);
  }
}
