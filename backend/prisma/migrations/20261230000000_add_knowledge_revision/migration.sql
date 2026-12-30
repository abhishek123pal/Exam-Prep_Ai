-- Each successful ingestion increments the subject's revision transactionally.
-- Cache keys are scoped to this revision. Existing study material is preserved.
ALTER TABLE "Subject" ADD COLUMN "knowledgeRevision" INTEGER NOT NULL DEFAULT 0;
