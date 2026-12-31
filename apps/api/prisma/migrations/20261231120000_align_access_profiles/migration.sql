UPDATE "catalog_value" AS profile
SET "name" = CASE profile."code"
  WHEN 'SYSTEM' THEN 'SYSTEM'
  WHEN 'ADMIN' THEN 'Administrador'
  WHEN 'FACILITADOR' THEN 'Gestor de equipos'
  WHEN 'COLABORADOR' THEN 'Participante'
END
FROM "catalog" AS catalog
WHERE profile."catalog_id" = catalog."id"
  AND catalog."code" = 'PERFIL_USUARIO'
  AND profile."code" IN ('SYSTEM', 'ADMIN', 'FACILITADOR', 'COLABORADOR');

WITH access AS (
  SELECT profile."id" AS profile_id, module."id" AS module_id,
    CASE profile."code"
      WHEN 'ADMIN' THEN module."code" IN ('INICIO', 'PERSONAS', 'ASIGNACIONES', 'EQUIPOS', 'CURSOS', 'MADUREZ', 'OBJETIVOS', 'METAS', 'PORTAFOLIO', 'PROCESOS')
      WHEN 'FACILITADOR' THEN module."code" IN ('INICIO', 'PERSONAS', 'ASIGNACIONES', 'EQUIPOS', 'CURSOS', 'MADUREZ', 'OBJETIVOS', 'METAS', 'PORTAFOLIO')
      WHEN 'COLABORADOR' THEN module."code" IN ('PERSONAS', 'MADUREZ')
    END AS can_view,
    CASE WHEN profile."code" = 'COLABORADOR' THEN module."code" = 'MADUREZ'
      ELSE module."code" IN ('ASIGNACIONES', 'CURSOS', 'OBJETIVOS', 'PORTAFOLIO')
    END AS can_write
  FROM "catalog_value" AS profile
  JOIN "catalog" AS catalog ON catalog."id" = profile."catalog_id" AND catalog."code" = 'PERFIL_USUARIO'
  CROSS JOIN "system_module" AS module
  WHERE profile."code" IN ('ADMIN', 'FACILITADOR', 'COLABORADOR') AND module."active"
)
INSERT INTO "profile_module" ("profile_id", "module_id", "can_view", "can_create", "can_edit", "can_delete", "updated_at")
SELECT profile_id, module_id, can_view, can_write, can_write, FALSE, CURRENT_TIMESTAMP FROM access
ON CONFLICT ("profile_id", "module_id") DO UPDATE SET
  "can_view" = EXCLUDED."can_view",
  "can_create" = EXCLUDED."can_create",
  "can_edit" = EXCLUDED."can_edit",
  "can_delete" = FALSE,
  "updated_at" = CURRENT_TIMESTAMP;
