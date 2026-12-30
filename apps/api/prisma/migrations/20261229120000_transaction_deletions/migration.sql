ALTER TABLE "person_role" ADD COLUMN "deleted_at" TIMESTAMPTZ(3);
ALTER TABLE "objective" ADD COLUMN "deleted_at" TIMESTAMPTZ(3);
ALTER TABLE "key_result" ADD COLUMN "deleted_at" TIMESTAMPTZ(3);
ALTER TABLE "initiative" ADD COLUMN "deleted_at" TIMESTAMPTZ(3);
