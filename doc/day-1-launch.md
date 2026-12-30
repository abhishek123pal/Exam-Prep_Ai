# Day 1: online backend launch hardening

Baseline: GitHub main snapshot at 4525e16ae8071f38b5669b563010767f1dcb1a42.
The changes keep the existing hosted model providers, Gemini embeddings, Supabase/PostgreSQL pgvector and optional Redis. They do not fine-tune a model or move inference offline.

## Required staging checks (before student access)

- [ ] Install dependencies from both lockfiles. Run backend `npm run build` and `npm test`, and frontend `npm run build`. Require green GitHub Backend CI.
- [ ] Back up the existing database. Test the full migration chain on a staging copy, checking migration history first. Day 1 adds only Subject.knowledgeRevision, default zero. Earlier vector/cache migrations may delete old cache or orphan chunks; read them.
- [ ] Use the real staging DATABASE_URL and DIRECT_URL, a configured Redis service, secret ADMIN_API_KEY, https FRONTEND_ORIGIN, and correct TRUST_PROXY_HOPS. Confirm `/health` and `/ready` both return 200. Readiness is a schema/connection check, not proof of AI provider availability.
- [ ] Confirm at least one chat provider can stream and Gemini can embed documents. Model IDs are configurable; verify IDs, provider quotas and spend caps against the actual deployment account. Defaults are inherited from the repo.
- [ ] Submit invalid chat types and conversation IDs, malformed JSON, unknown subject IDs, and oversized payloads. Confirm clear 400/404/413 status. Submit an admin request without a key (401, or 503 if no key configured).
- [ ] In staging add a verified seventh-semester subject. Import the same verified syllabus unit and paper twice: one set of records/chunks only, one revision increment. Simulate an embedding error and prove no partial inserts.
- [ ] Import the official unit list and authorized study content for each target subject. Existing historical KnowledgeChunk-only entries were not automatically converted to relational records or deduplicated; reconcile them using their original documents. New imports normalize metadata and hash exact duplicates; metadata changes and legacy documents may still need manual reconciliation.
- [ ] Verify `GET /api/ai/subjects?semester=7&branch=IT` returns the intended subjects, then optionally configure frontend NEXT_PUBLIC_LAUNCH_SEMESTER=7 and NEXT_PUBLIC_LAUNCH_BRANCH=IT. Confirm the official AKTU scheme and target electives first.
- [ ] Test follow-up questions and repeat a question in two fresh UUID sessions, two different subjects, and different modes. Ensure no history or cache contamination. Anonymous session IDs are bearer-like, not authenticated student identities.
- [ ] Generate a sample paper only after all five units have source-backed data. Verify attempted marks 14 + 21 + 35 = 70, every alternative, correctness, genuine syllabus coverage, and disclaimer. Shape validation alone cannot establish factual correctness or predict actual exams.
- [ ] Try an upstream failure before and after content starts. Verify fallback before first content, clear incomplete error after partial output, and no DONE marker for failures; test disconnect/timeout and Redis failure. The application timeout controls streaming/provider requests; database timeouts need to be configured at the host.
- [ ] Load-test with expected concurrent students, monitor latency, 429/503 responses, memory, database connections, provider tokens/quotas and spending; tune limits. Per-IP limits can affect students on shared Wi-Fi. Configure shared Redis; the concurrent cap is per process.
- [ ] Ship to a small student pilot after review; only then advertise to a wider group.

## Admin import request examples

Subject creation: POST /api/admin/subjects, bearer key, JSON with verified subject code/name, semester 7 and branch. Use the returned subject ID in later imports.

Syllabus: POST /api/admin/syllabus with subjectId, content (50–40,000 chars including study notes if available), metadata with unit (integer 1–20), title, topics (array of strings).

PYQ: POST /api/admin/pyq with subjectId, content (50–40,000 chars), metadata with year (actual paper year, not today's year), examType (Regular/Carry-over as applicable), optional fileUrl for provenance. The URL is recorded but not fetched or verified by the server. Never label invented papers as PYQs.

A successful ingestion commits structured data, vectors and revision together, with a per-subject row lock and a deterministic exact-import hash. The previous implementation wrote only vectors.

## Deliberate launch decisions

- Approximate shared semantic answer cache is bypassed. Exact response caching is opt-in with ENABLE_RESPONSE_CACHE=true; leave false until a retention/deletion policy and monitoring exist. Legacy cache rows are not purged by this patch, and TTL lookup is not physical deletion.
- Chat history is bounded and scoped by subject and random session UUID. Redis writes are atomic; no cross-process memory fallback if configured Redis is down. No student authentication yet.
- The public AI API is still anonymous. Set platform/provider budgets, rate limits and monitor abuse; it is not a substitute for authentication.
- Historical analysis is bounded excerpts, not an exhaustive frequency calculation. The model can still be wrong. Original generated papers are unofficial practice, never guaranteed predictions.
- Sample format is the existing project's 70-mark template; verify it against the applicable AKTU course/exam scheme.
- Day 2: collect verified seventh-semester syllabus, actual PYQs and study notes, run ingestion, evaluate retrieval and answer quality per subject, and conduct a student pilot. Do not cite or train on invented documents.

## Verification performed for this patch

Re-verification on 30 December 2026 used a clean worktree of the baseline plus the Day 1 changes. Both package lockfiles installed successfully. Backend Prisma generation and TypeScript compilation passed, and Next.js built all nine static pages.

- **18 automated regression tests passed** using `npm test` (Node's test runner with the installed tsx loader).
- **18 HTTP/database checks passed** against the compiled Express app, actual generated Prisma client, and a disposable PGlite database with pgvector. All three migration SQL files executed successfully. Tested authorization, subject filters, valid/invalid inputs, relational and vector inserts, concurrent duplicate requests, actual transaction rollback via an intentional database trigger, cache scoping, vector and lexical retrieval, provider fallback, incomplete streaming, sample-paper shape, and concurrency/rate limits. LLM and embedding provider responses were mocked. The test database used one pooled connection; multi-connection locking on production PostgreSQL still requires staging verification.
- **5 Redis checks passed** against a disposable real Redis 6.2 server: 30 concurrent turn appends, session/subject isolation, 24-hour TTL, a shared rate limit across two independent Node processes, and fail-closed behavior after disconnection.

The second audit also reproduced and fixed a slot leak when a client disconnected before entering the concurrency middleware. The middleware now rejects already-closed responses and rechecks after async Redis operations. Three regression tests cover closed responses, slot release and rate-quota behavior. The npm test command now imports tsx directly, removing unnecessary CLI IPC.

All local checks were rerun after that fix. The HTTP/database and Redis checks used temporary verification harnesses, not the default npm test suite. No production Supabase database was contacted, no actual provider API request was made, and no production deployment or GitHub push occurred. Staging migrations, provider credentials and model availability, syllabus/PYQ correctness, answer quality and representative student load tests remain launch gates.
