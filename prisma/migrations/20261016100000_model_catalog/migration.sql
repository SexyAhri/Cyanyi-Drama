CREATE TABLE "catalog_models" (
  "id" TEXT NOT NULL, "key" TEXT NOT NULL, "name" TEXT NOT NULL,
  "capabilities" JSONB NOT NULL, "enabled" BOOLEAN NOT NULL DEFAULT true,
  "version" INTEGER NOT NULL DEFAULT 1,
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "catalog_models_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "catalog_models_key_key" ON "catalog_models"("key");
ALTER TABLE "models" ADD COLUMN "catalog_model_id" TEXT,
  ADD COLUMN "binding_version" INTEGER NOT NULL DEFAULT 1;
CREATE INDEX "models_catalog_model_id_idx" ON "models"("catalog_model_id");
ALTER TABLE "models" ADD CONSTRAINT "models_catalog_model_id_fkey"
  FOREIGN KEY ("catalog_model_id") REFERENCES "catalog_models"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
CREATE TABLE "catalog_price_schemes" (
  "id" TEXT NOT NULL, "catalog_model_id" TEXT NOT NULL, "capability" TEXT NOT NULL,
  "spec_key" TEXT NOT NULL DEFAULT 'default', "version" INTEGER NOT NULL DEFAULT 0,
  "active" BOOLEAN NOT NULL DEFAULT false,
  CONSTRAINT "catalog_price_schemes_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "catalog_price_schemes_catalog_model_id_fkey" FOREIGN KEY ("catalog_model_id")
    REFERENCES "catalog_models"("id") ON DELETE RESTRICT ON UPDATE CASCADE
);
CREATE UNIQUE INDEX "catalog_price_schemes_catalog_model_id_capability_spec_key_key"
  ON "catalog_price_schemes"("catalog_model_id", "capability", "spec_key");
CREATE TABLE "catalog_price_revisions" (
  "id" TEXT NOT NULL, "scheme_id" TEXT NOT NULL, "version" INTEGER NOT NULL,
  "active" BOOLEAN NOT NULL, "rates" JSONB NOT NULL,
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "catalog_price_revisions_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "catalog_price_revisions_scheme_id_fkey" FOREIGN KEY ("scheme_id")
    REFERENCES "catalog_price_schemes"("id") ON DELETE RESTRICT ON UPDATE CASCADE
);
CREATE UNIQUE INDEX "catalog_price_revisions_scheme_id_version_key"
  ON "catalog_price_revisions"("scheme_id", "version");
