# Exam evaluation

Automatic and combined questions use `evaluationVersion: "function-v1"`. Students implement the configured function and return a JSON value. JavaScript and Python harnesses are supported; other languages remain available for manual questions. Publishing probes every selected automatic runtime and rejects missing runtimes.

Teachers configure the function name, ordered typed parameters, return type, starter code, public tests and hidden tests. Each test contains `arguments` (a JSON array) and `expectedOutput` (a JSON value). Numbers must be finite. Objects compare independently of key order; array order and JSON types matter. Arguments and source are encoded as data. Expected values and comparison logic stay in the API/worker. Debug output does not become the returned value.

## Submission lifecycle

- Run Code executes public tests and persists progress/results on the attempt.
- Submit Solution saves an immutable `ExamSubmission` with its own revision and code hash. MongoDB is the durable outbox; BullMQ uses a unique job ID for that snapshot. An unchanged submission is deduplicated.
- Students can edit and resubmit until Finish Exam, the deadline, or teacher termination. Finalization snapshots any latest unsubmitted edits. Untouched starter code remains Not attempted.
- Workers update only the attempt whose current submission ID matches their snapshot. Older jobs cannot replace newer results. Hidden test details never enter student results; only aggregate outcomes are returned.
- Automatic questions finish Passed/Failed. Combined questions whose tests pass wait for teacher review; manual questions go directly to review. Reviews are tied to the submitted snapshot. Execution infrastructure failures remain Pending evaluation with a separate error/retry state.
- Transient grading failures retry up to three times with exponential backoff. Terminal infrastructure errors expose Retry evaluation, including after final submission. Retrying creates a new immutable revision.

## Workers and Redis

`RUN_BACKGROUND_JOBS=false` disables embedded exam/subscription workers and exam recovery. It also disables the standalone worker entry point. API submission producers remain available: their snapshots wait for an enabled worker. Set the flag to `true` on at least one worker process, or on the API when using embedded workers.

Normal grading is submission-driven; exam deadlines use delayed BullMQ jobs. The previous three-second sweep is removed. A leader-elected recovery pass runs once at startup and at most once per minute, repairing missing jobs, interrupted submissions and deadline scheduling. Recovery and classroom locks renew their leases, and local recovery passes cannot overlap. Queues are created lazily. BullMQ's own blocking waits, stall checks and lock renewals still use Redis while a worker is enabled.

For local Redis:

```dotenv
REDIS_LOCAL=true
REDIS_LOCAL_HOST=127.0.0.1
REDIS_PORT=6379
RUN_BACKGROUND_JOBS=true
```

`REDIS_LOCAL=true` overrides a configured remote URL. For production set `REDIS_LOCAL=false` and use `REDIS_URL=redis://...` or `rediss://...`; TLS certificates are verified by default. Match `EXAM_QUEUE_PREFIX`, `EXAM_REDIS_PREFIX` and `SOCKET_REDIS_KEY` across API and workers. The standalone worker publishes result events through the existing Socket.IO Redis adapter.

Defaults: `EXAM_EXECUTION_CONCURRENCY=4` across processes; `EXAM_GRADING_CONCURRENCY=2` per worker; six runs and twelve question submissions/retries per user per minute. Recovery interval (`EXAM_RECOVERY_INTERVAL_MS`) has a 60-second minimum. Graceful termination stops recovery and drains active jobs before closing connections. Abrupt crashes use BullMQ stalled-job recovery plus the MongoDB outbox.

`PISTON_URL` supplies execution. Optional `EXAM_PISTON_URL` selects a separate endpoint for hidden tests. Existing teaching, practice and personal-project execution keep their program-based execution APIs. This change does not replace Piston's existing process isolation.

## Existing records

Historical stdin/output cases and recorded results remain readable. They are never silently converted or re-executed with a second evaluator. New submissions to legacy questions require teacher review. Draft legacy automatic questions must replace their cases/signature before publishing.

## Verification

Run `npm test` in `server` for function harness, validation, permissions, collaboration and classroom regressions. Run `npm run test:exam-integration` with local MongoDB, Redis and Piston on port 5021 for real cross-process queue/recovery tests. This runner uses a unique disposable MongoDB database and Redis namespace in database 15.

The browser harness is `.codex-checks/function-evaluation/server.cjs`; run it from the repository root, then run `.codex-checks/function-evaluation/check.cjs` and `.codex-checks/function-evaluation/public-submission-check.cjs`. Playwright and Chrome are required. It exercises production routes/services, Monaco, real Redis/BullMQ and a separate worker. Only SFU media transport is simulated. Results and screenshots are saved under `artifacts/function-evaluation`. Stop the fixture with `POST http://localhost:5020/test/stop` to drain its worker and clean its isolated database/keys. Python execution additionally requires Python installed on the Piston host; the publishing runtime probe checks this before an exam starts.

Local verification passed 33 automated tests, 14 integration checks and 15 browser checks, plus client/server TypeScript checks. Browser checks reported zero uncaught errors. JavaScript ran on the real local Piston service. Python was unavailable on this machine, so its runtime execution remains unverified here. Gemini request/schema/error behavior was verified with a mocked provider; live SFU and Gemini services were not used.
