CREATE TABLE "period_role_eligibility" (
    "id" UUID NOT NULL,
    "period_id" UUID NOT NULL,
    "person_role_id" UUID NOT NULL,
    "person_id" UUID NOT NULL,
    "role_id" UUID NOT NULL,
    "team_id" UUID NOT NULL,
    "assignment_start_date" DATE,
    "assignment_end_date" DATE,
    "captured_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "period_role_eligibility_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "period_role_eligibility_period_id_person_role_id_key"
ON "period_role_eligibility"("period_id", "person_role_id");

CREATE INDEX "period_role_eligibility_period_id_person_id_role_id_idx"
ON "period_role_eligibility"("period_id", "person_id", "role_id");

CREATE INDEX "period_role_eligibility_period_id_team_id_idx"
ON "period_role_eligibility"("period_id", "team_id");

ALTER TABLE "period_role_eligibility"
ADD CONSTRAINT "period_role_eligibility_period_id_fkey"
FOREIGN KEY ("period_id") REFERENCES "period"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "period_role_eligibility"
ADD CONSTRAINT "period_role_eligibility_person_role_id_fkey"
FOREIGN KEY ("person_role_id") REFERENCES "person_role"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

CREATE TABLE "period_team_eligibility" (
    "id" UUID NOT NULL,
    "period_id" UUID NOT NULL,
    "team_id" UUID NOT NULL,
    "captured_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "period_team_eligibility_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "period_team_eligibility_period_id_team_id_key"
ON "period_team_eligibility"("period_id", "team_id");

CREATE INDEX "period_team_eligibility_period_id_idx"
ON "period_team_eligibility"("period_id");

ALTER TABLE "period_team_eligibility"
ADD CONSTRAINT "period_team_eligibility_period_id_fkey"
FOREIGN KEY ("period_id") REFERENCES "period"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "period_team_eligibility"
ADD CONSTRAINT "period_team_eligibility_team_id_fkey"
FOREIGN KEY ("team_id") REFERENCES "team"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- Congela la población de períodos que ya dejaron la etapa de planificación.
-- Los períodos planificados se congelarán al abrir la autoevaluación.
INSERT INTO "period_role_eligibility" (
    "id", "period_id", "person_role_id", "person_id", "role_id", "team_id",
    "assignment_start_date", "assignment_end_date", "captured_at"
)
SELECT
    gen_random_uuid(), p."id", pr."id", pr."person_id", pr."role_id", pr."team_id",
    pr."start_date", pr."end_date", CURRENT_TIMESTAMP
FROM "period" p
JOIN "catalog_value" ps ON ps."id" = p."status_id"
JOIN "person_role" pr
  ON pr."development_path_mode" = 'STANDARD'
 AND (pr."start_date" IS NULL OR pr."start_date" <= p."end_date")
 AND (pr."end_date" IS NULL OR pr."end_date" >= p."start_date")
JOIN "period_assessment_model" pam
  ON pam."period_id" = p."id"
 AND pam."role_id" = pr."role_id"
 AND pam."active" = TRUE
WHERE ps."code" IN ('AUTOEVALUACION', 'CALIBRACION', 'CERRADO')
ON CONFLICT ("period_id", "person_role_id") DO NOTHING;

INSERT INTO "period_team_eligibility" ("id", "period_id", "team_id", "captured_at")
SELECT gen_random_uuid(), p."id", t."id", CURRENT_TIMESTAMP
FROM "period" p
JOIN "catalog_value" ps ON ps."id" = p."status_id"
JOIN "team" t ON TRUE
JOIN "catalog_value" ts ON ts."id" = t."status_id"
WHERE ps."code" IN ('AUTOEVALUACION', 'CALIBRACION', 'CERRADO')
  AND ts."code" = 'ACTIVO'
ON CONFLICT ("period_id", "team_id") DO NOTHING;
