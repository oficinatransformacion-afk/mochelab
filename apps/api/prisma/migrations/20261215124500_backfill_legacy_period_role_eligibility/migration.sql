-- Los períodos históricos pueden no tener modelos versionados por rol.
-- En esos casos, sus resultados existentes son la evidencia recuperable de población.
INSERT INTO "period_role_eligibility" (
    "id", "period_id", "person_role_id", "person_id", "role_id", "team_id",
    "assignment_start_date", "assignment_end_date", "captured_at"
)
SELECT
    gen_random_uuid(), rm."period_id", pr."id", rm."person_id", rm."role_id", pr."team_id",
    pr."start_date", pr."end_date", CURRENT_TIMESTAMP
FROM "role_maturity" rm
JOIN "person_role" pr ON pr."id" = rm."person_role_id"
ON CONFLICT ("period_id", "person_role_id") DO NOTHING;
