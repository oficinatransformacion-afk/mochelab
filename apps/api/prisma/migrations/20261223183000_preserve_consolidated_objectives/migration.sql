ALTER TABLE "objective" ADD COLUMN "consolidated_into_id" UUID;

ALTER TABLE "objective"
  ADD CONSTRAINT "objective_consolidated_into_id_fkey"
  FOREIGN KEY ("consolidated_into_id") REFERENCES "objective"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  ADD CONSTRAINT "objective_cannot_consolidate_into_itself"
  CHECK ("consolidated_into_id" IS DISTINCT FROM "id");

CREATE INDEX "objective_consolidated_into_id_idx" ON "objective"("consolidated_into_id");
