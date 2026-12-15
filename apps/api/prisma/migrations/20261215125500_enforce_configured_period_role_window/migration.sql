-- Cuando el período tiene modelos configurados, su ventana y sus modelos prevalecen
-- sobre cualquier referencia histórica fuera de alcance.
DELETE FROM "period_role_eligibility" eligibility
USING "period" period, "person_role" assignment
WHERE eligibility."period_id" = period."id"
  AND eligibility."person_role_id" = assignment."id"
  AND EXISTS (
    SELECT 1
    FROM "period_assessment_model" configured
    WHERE configured."period_id" = period."id"
      AND configured."active" = TRUE
  )
  AND (
    assignment."development_path_mode" <> 'STANDARD'
    OR (assignment."start_date" IS NOT NULL AND assignment."start_date" > period."end_date")
    OR (assignment."end_date" IS NOT NULL AND assignment."end_date" < period."start_date")
    OR NOT EXISTS (
      SELECT 1
      FROM "period_assessment_model" configured_role
      WHERE configured_role."period_id" = period."id"
        AND configured_role."role_id" = assignment."role_id"
        AND configured_role."active" = TRUE
    )
  );
