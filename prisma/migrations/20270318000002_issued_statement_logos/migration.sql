ALTER TABLE "IssuedClientStatement" ADD COLUMN "logoUrl" TEXT;

UPDATE "IssuedClientStatement" SET "logoUrl" = "statement" #>> '{company,logoUrl}'
WHERE "statement" #>> '{company,logoUrl}' IS NOT NULL;

CREATE INDEX "IssuedClientStatement_logoUrl_idx" ON "IssuedClientStatement"("logoUrl");
