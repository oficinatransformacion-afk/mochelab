ALTER TABLE "period_assessment_model"
  ADD COLUMN "uses_team_review_rules" BOOLEAN NOT NULL DEFAULT false;

CREATE TABLE "maturity_team_case" (
  "id" UUID PRIMARY KEY,
  "period_id" UUID NOT NULL REFERENCES "period"("id") ON UPDATE CASCADE,
  "person_id" UUID NOT NULL REFERENCES "person"("id") ON UPDATE CASCADE,
  "role_id" UUID NOT NULL REFERENCES "role"("id") ON UPDATE CASCADE,
  "assignment_ids" UUID[] NOT NULL,
  "teams" JSONB NOT NULL,
  UNIQUE ("period_id", "person_id", "role_id")
);

CREATE TABLE "maturity_team_review" (
  "id" UUID PRIMARY KEY,
  "case_id" UUID NOT NULL REFERENCES "maturity_team_case"("id") ON UPDATE CASCADE,
  "reviewer_id" UUID NOT NULL REFERENCES "app_user"("id") ON UPDATE CASCADE,
  "reviewer_name" TEXT NOT NULL,
  "teams" JSONB NOT NULL,
  "submitted_at" TIMESTAMPTZ(3),
  "score" DECIMAL(8,4),
  "answers" JSONB,
  UNIQUE ("case_id", "reviewer_id"),
  CHECK (
    ("submitted_at" IS NULL AND "score" IS NULL AND "answers" IS NULL)
    OR ("submitted_at" IS NOT NULL AND "score" IS NOT NULL AND "score" BETWEEN 0 AND 2 AND "answers" IS NOT NULL)
  )
);

CREATE INDEX "maturity_team_review_reviewer_id_submitted_at_idx"
  ON "maturity_team_review" ("reviewer_id", "submitted_at");

ALTER TABLE "role_self_assessment"
  ADD COLUMN "team_case_id" UUID UNIQUE REFERENCES "maturity_team_case"("id") ON DELETE SET NULL ON UPDATE CASCADE;
