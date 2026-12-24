import { Controller, Get, Header } from "@nestjs/common";
import { HealthResponseSchema, type HealthResponse } from "@mochelab/shared";

@Controller("health")
export class HealthController {
  @Get()
  @Header("X-Mochelab-Revision", process.env.RENDER_GIT_COMMIT ?? "local")
  getHealth(): HealthResponse {
    return HealthResponseSchema.parse({
      status: "ok",
      service: "mochelab-api",
      timestamp: new Date().toISOString(),
    });
  }
}
