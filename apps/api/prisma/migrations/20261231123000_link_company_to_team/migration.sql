ALTER TABLE "team" ADD COLUMN "company_id" UUID;

CREATE INDEX "team_company_id_idx" ON "team"("company_id");

ALTER TABLE "team" ADD CONSTRAINT "team_company_id_fkey"
FOREIGN KEY ("company_id") REFERENCES "company"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
