CREATE TABLE "media_provider_executions" (
  "task_id" TEXT NOT NULL,
  "version" INTEGER NOT NULL DEFAULT 1,
  "credential_fingerprint" VARCHAR(64) NOT NULL,
  "encrypted_context" TEXT NOT NULL,
  "submission_started_at" TIMESTAMP(3),
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "media_provider_executions_pkey" PRIMARY KEY ("task_id"),
  CONSTRAINT "media_provider_executions_task_id_fkey" FOREIGN KEY ("task_id")
    REFERENCES "media_tasks"("id") ON DELETE CASCADE ON UPDATE CASCADE
);
