ALTER TABLE "role_self_assessment"
  ADD COLUMN "requires_leader_review" BOOLEAN NOT NULL DEFAULT false;

ALTER TABLE "role_maturity"
  ADD COLUMN "calibration_strengths" TEXT,
  ADD COLUMN "calibration_opportunities" TEXT;

CREATE TABLE "maturity_leader_review" (
  "assessment_id" UUID PRIMARY KEY REFERENCES "role_self_assessment"("id") ON UPDATE CASCADE,
  "leader_id" UUID NOT NULL REFERENCES "app_user"("id") ON UPDATE CASCADE,
  "assigned_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "submitted_at" TIMESTAMPTZ(3),
  "score" DECIMAL(8,4),
  "answers" JSONB,
  CHECK (
    ("submitted_at" IS NULL AND "score" IS NULL AND "answers" IS NULL)
    OR ("submitted_at" IS NOT NULL AND "score" IS NOT NULL AND "score" BETWEEN 0 AND 2 AND "answers" IS NOT NULL)
  )
);

CREATE INDEX "maturity_leader_review_leader_id_submitted_at_idx"
  ON "maturity_leader_review" ("leader_id", "submitted_at");
