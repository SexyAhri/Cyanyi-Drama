BEGIN;

CREATE TABLE "model_pricing_settings" (
    "id" VARCHAR(32) NOT NULL DEFAULT 'global',
    "multiplier" DECIMAL(10,6) NOT NULL DEFAULT 1 CHECK ("multiplier" BETWEEN 0 AND 1000),
    "updated_at" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "model_pricing_settings_pkey" PRIMARY KEY ("id")
);

ALTER TABLE "model_prices" ADD COLUMN "spec_key" TEXT NOT NULL DEFAULT 'default';
CREATE UNIQUE INDEX "model_prices_provider_model_capability_spec_key_unit_key"
  ON "model_prices" ("provider", "model", "capability", "spec_key", "unit");
DROP INDEX "model_prices_provider_model_capability_unit_key";

COMMIT;
