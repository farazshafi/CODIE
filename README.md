# CODIE

Collaborative coding, live classrooms and monitored exams. Next.js 16/React 19 provides the frontend with Monaco, Zustand and TanStack Query. The Express/TypeScript backend uses REST, Socket.IO, MongoDB, Redis, Yjs and BullMQ. LiveKit handles classroom media; project huddles use peer WebRTC. Razorpay handles checkout, Cloudinary stores uploads, and Groq/Gemini provide AI assistance.

## Repository

| Path | Purpose |
| --- | --- |
| `client/` | Next.js App Router frontend and static assets |
| `server/src/` | Middleware, routes, controllers, services, repositories, models, sockets and jobs |
| `server/src/migrations/run.ts` | Versioned database migrations run before backend deployment |
| `server/src/seed/` | Explicit development seeds; do not run against production |
| `server/test/` | Database, billing and cross-process exam regression tests |
| `.codex-checks/` | Retained exam browser fixtures and regression checks |
| `piston/` | Piston-Lite local execution service and execution container definitions |
| `k8s/` | Kubernetes manifests; keep secrets outside version control |
| `server/docker-compose*.yml`, `server/nginx.conf` | Development and deployment configurations |
| `.github/workflows/deploy.yml` | Existing ECR/EC2 deployment workflow |

Requests pass through middleware, controllers, services and repositories. Socket handlers enforce membership/permissions separately. MongoDB stores durable application and collaboration state. Redis coordinates processes, presence, updates and jobs; it is not the durable document store.

## Local setup

Use Node.js 20.19 or later, npm, Redis and MongoDB. MongoDB must support transactions (Atlas or a replica set), including for project collaboration, classroom quota consumption and payment activation. Docker is optional for local application development.

```sh
npm ci
npm run install:all
```

Copy `server/.env.example` to `server/.env` and `client/.env.local.example` to `client/.env.local`. Replace placeholders. Use distinct random access/refresh secrets of at least 32 bytes. Match `FIREBASE_PROJECT_ID` to `client/src/lib/firebaseSetup.ts` and enable Google sign-in in that Firebase project.

Set these backend values for local development:

```dotenv
PORT=5000
DATABASE_URL=mongodb://127.0.0.1:27017/codie?replicaSet=rs0
CLIENT_URL=http://localhost:3000
REDIS_LOCAL=true
REDIS_LOCAL_HOST=127.0.0.1
REDIS_PORT=6379
PISTON_URL=http://localhost:2000
RUN_BACKGROUND_JOBS=true
```

`REDIS_LOCAL=true` overrides `REDIS_URL`. Run local Redis, for example through WSL on Windows. For managed Redis use `REDIS_LOCAL=false` with `REDIS_URL=redis://...` or `rediss://...`; TLS certificates are verified by default. The client example points HTTP and Socket.IO to port 5000.

Configure email, Cloudinary, Razorpay, AI and LiveKit credentials for the features being exercised. Set the same `PISTON_API_KEY` in API, workers and engine; it is required in production. Piston-Lite does not load `server/.env`, so supply its key through its process environment.

```sh
npm run dev
```

This starts the client on port 3000, API on 5000 and Piston-Lite on 2000. Install the required compilers/interpreters on the execution host. Piston-Lite executes host processes; production execution of untrusted code requires an appropriately isolated engine/deployment.

Run `npm run migrate --prefix server` once after configuring a new local database, before using subscription features.

| Root command | Action |
| --- | --- |
| `npm run dev` | Run client, API and local execution service |
| `npm run dev:client` / `dev:server` / `dev:piston` | Run one service |
| `npm run build` | Compile backend, then build frontend |
| `npm run prod` | Start built client/API with the hosted Piston URL currently set in the script |
| `npm run prod:build` | Build, then start production mode |
| `npm run install:all` | Install all three service dependency sets |

For reproducible service installs use `npm ci --prefix client`, `npm ci --prefix server` and `npm ci --prefix piston`.

## Configuration

Environment examples are templates. Source configuration and plan definitions are authoritative.

| Backend variables | Purpose |
| --- | --- |
| `DATABASE_URL`, `PORT` | Database and HTTP listener |
| `ACCESS_TOKEN_SECRET`, `REFRESH_TOKEN_SECRET`, `FIREBASE_PROJECT_ID` | Authentication |
| `CLIENT_URL`, optional `CORS_ORIGINS` | Trusted HTTP/Socket.IO browser origins with credentials |
| `AUTH_TRUST_PROXY_HOPS` | Set only for a known proxy chain so rate limiting sees the browser IP |
| `RESEND_API_KEY`, `RESEND_FROM` | Verified email sender and delivery |
| `REDIS_URL`, `REDIS_LOCAL`, `REDIS_LOCAL_HOST`, `REDIS_HOST`, `REDIS_PORT` | Redis connectivity |
| `RUN_BACKGROUND_JOBS` | Embedded jobs or standalone worker processing |
| `PISTON_URL`, `PISTON_API_KEY`, optional `EXAM_PISTON_URL` | Execution and optional separate hidden-test endpoint |
| `LIVEKIT_URL`, `LIVEKIT_API_KEY`, `LIVEKIT_API_SECRET` | Classroom media |
| `CLASSROOM_MEDIA_MAX_PARTICIPANTS` | Room guard, default 8 including teacher |
| `GROQ_API_KEY`, `GROQ_MODEL`, optional `GEMINI_API_KEY` | AI primary provider/fallback |
| `CLOUDINARY_API_KEY`, `CLOUDINARY_CLOUD_NAME`, `CLOUDINARY_SECRET` | Upload storage |
| `RAZORPAY_KEY_ID`, `RAZORPAY_SECRET_ID`, `RAZORPAY_WEBHOOK_SECRET` | Checkout and signed webhooks |
| `EXAM_QUEUE_PREFIX`, `EXAM_REDIS_PREFIX`, `SOCKET_REDIS_KEY` | Match across API/worker processes in one deployment |

| Frontend variable | Purpose |
| --- | --- |
| `NEXT_PUBLIC_API_BASE_URL` | Browser API base including `/api` |
| `NEXT_PUBLIC_SOCKET_URL` | Browser Socket.IO origin |
| `API_BASE_URL` | Server-side rewrite target including `/api` |
| Optional `SOCKET_BACKEND_URL` | Socket rewrite target, otherwise derived from API target |
| `NEXT_PUBLIC_RAZORPAY_KEY_ID` | Public checkout key |

## Deployment

For Vercel use `client/` as the project root. For Render build the API from `server/` with `npm ci && npm run build`, then start with `npm run start`. Set `NODE_ENV=production`, shared database/Redis connections, secrets and trusted frontend origins. Deploy frontend/backend together when changing authentication or collaboration protocols.

Before starting new API, worker or scheduler instances, run `npm run migrate --prefix server` once against the target MongoDB using the new build and the same `DATABASE_URL`. The command records completed versions in `schema_migrations`; later runs execute only pending versions. Add future migrations as new entries in `server/src/migrations/run.ts` instead of editing an applied version. It exits nonzero when a migration fails or another runner holds the lock, so stop the rollout and retry after resolving the failure. A failed migration is safe to retry. The EC2 Compose workflow runs it from the pulled backend image before replacing services. For Kubernetes, run a one-off Job with the backend image and database environment, wait for success, then roll out the Deployment. For Render, use a pre-deploy command or equivalent release step.

For direct API access set `NEXT_PUBLIC_API_BASE_URL=https://<api-domain>/api`, `NEXT_PUBLIC_SOCKET_URL=https://<api-domain>` and `API_BASE_URL=https://<api-domain>/api`. If third-party cookie restrictions affect refresh, prefer same-origin `/api` rewrites to the backend. Production refresh cookies use Secure and SameSite=None; development uses SameSite=Strict.

Set `RUN_BACKGROUND_JOBS=true` on the API for embedded processing. Otherwise disable it there and run enabled standalone workers with `npm run worker --prefix server` and the subscription scheduler with `npm run scheduler --prefix server`. Build first. The flag also disables the standalone worker when false; queued submissions wait durably until processing is enabled. Classroom expiry cleanup operates independently of grading.

Retained Dockerfiles, Compose files, Kubernetes manifests, Nginx and ECR/EC2 workflow support other deployment paths. Review their image names, secrets, environment values and volumes for the target environment.

### Authentication rollout

- Back up the database. Review administrators against a trusted list and investigate suspicious historical accounts before restoring traffic.
- Rotate both JWT secrets at the authentication rollout; existing sessions, pending signup codes and reset links must be renewed. Do not leave old authentication replicas serving traffic.
- Resolve trimmed/lowercase email collisions through ownership review before normalizing stored emails. Preserve the unique `users.email` index, unique sparse `users.googleSubject` index, and registration challenge unique `challengeId` and `expiresAt` TTL indexes. Create indexes explicitly if automatic index creation is disabled.
- Legacy Google accounts link only when stored Firebase UID and normalized email match the verified identity and the account has no password/admin/block flag. Resolve conflicts through verified recovery; no bulk subject backfill is needed.
- Redis `auth:session:` keys have a fixed seven-day lifetime and rotating refresh credentials. Key loss forces sign-in. `REFRESH_TOKEN_MAX_AGE` controls the legacy admin cookie.
- Retire old OTP/reset-link collections and `pendingUser:` keys under the normal retention policy. Review historical logs/backups for signup credentials or codes.

### Collaboration

Set `YJS_COLLABORATION_ENABLED=true` consistently across replicas sharing MongoDB/Redis. Owners enable/disable saved projects with `PUT /api/project/collaboration/<projectId>` and `{"enabled":true}` or `false`. Legacy rooms keep their legacy edit path until enabled. Keep `YJS_COLLABORATION_LAB_ENABLED` off in production unless the experimental `/collaboration-lab/<projectId>` route is intentionally exposed.

Monaco binds to shared Yjs text with authenticated role checks, durable MongoDB updates/snapshots and Redis delivery between instances. Awareness carries transient cursors/selections and is never persisted. Clients track acknowledgements, retry while open and reconcile after reconnecting; unacknowledged edits are not browser drafts. Monitor persistence errors and compaction. Snapshots are recovery checkpoints, not user-facing history.

Before rollout reconcile duplicate `rooms.projectId` records, preserving roles, codes, chat, invitations and requests. Verify the unique `rooms.projectId` index and message history index `{roomId:1,createdAt:-1,_id:-1}`. No `collaborationPaused` backfill is required. Disabling collaboration saves durable code to the individual editor and suspends memberships; re-enabling restores them. Chat displays the latest 200 messages. Project deletion removes database chat; Cloudinary uploads need their own retention policy.

Project huddles use peer mesh and STUN; restrictive networks need TURN. Disconnected browsers must rejoin calls.

### Classroom media

Set LiveKit credentials on the backend only. Disable **Automatically create rooms on participant join** in LiveKit so an old token cannot reopen an ended classroom. Register `https://<api-domain>/api/livekit/webhook` with the matching signing key and participant join/leave events. Signed webhooks reconcile activity, permissions and observed media usage. Check current provider quotas in the LiveKit dashboard. Vercel needs no LiveKit credentials.

### Exams and jobs

New automatic/combined questions use `evaluationVersion: "function-v1"`. JavaScript/Python harnesses accept ordered typed parameters, JSON arguments and expected values; other languages support manual questions. Publishing probes selected automatic runtimes. JSON types and array order matter; object key order does not. Hidden expected values and comparison logic stay in API/workers.

Run Code persists public-test results. Submit Solution creates an immutable `ExamSubmission` revision/code hash and deduplicated BullMQ job; MongoDB is the durable outbox. Students can resubmit until Finish Exam, the server deadline or teacher termination. Finalization snapshots latest unsubmitted edits; untouched starter code is Not attempted. Older jobs cannot overwrite newer results. Combined/manual questions support snapshot-specific review. Infrastructure failures stay Pending evaluation with retry/error state. Legacy stdin results stay readable without conversion/re-execution; new legacy submissions need manual review.

Grading is submission-driven; deadlines use delayed jobs. Leader-elected recovery runs at startup and at most once/minute without overlapping local passes. Defaults: `EXAM_EXECUTION_CONCURRENCY=4` globally, `EXAM_GRADING_CONCURRENCY=2` per worker, `EXAM_RECOVERY_INTERVAL_MS=60000` minimum, six runs and twelve submissions/retries per user/minute. Transient failures retry three times with exponential backoff. Terminal infrastructure failures expose Retry evaluation. Standalone workers publish results through the Socket.IO Redis adapter. Graceful shutdown drains work; crashes use stalled-job/outbox recovery. Enabled BullMQ workers still use Redis for blocking waits, locks and stall checks.

### Subscriptions and billing

`server/src/config/plans.ts` defines provisional plans; database/admin configuration controls current offerings. The versioned migration retains legacy plan IDs and admin edits, deactivates historical active duplicates and creates the unique active-subscription index. Stop old writers during the initial migration. Do not change plan policies as part of deployment cleanup.

Quotas use atomic user/metric/period counters and UTC calendar days/months. AI question generation and personal execution consume quota before provider calls, including failures. Classroom/exam execution uses operational limits instead. Teacher plans control capacity; accepted students keep access after downgrades. Duration is captured at creation; legacy deadlines use original start times and may expire old classes on restart. A five-second cleanup loop ends expired rooms/media and reconciles exams even with grading disabled.

Register Razorpay `/api/payment/webhook` for `payment.captured` and `order.paid` with a separate signing secret. Raw-body HMAC and provider verification precede atomic, idempotent activation; duplicate deliveries do not extend subscriptions twice. MongoDB transactions are required. Orders store server-side prices/plan snapshots. Renewals use manual checkout without automatic debit: same-plan renewals extend expiry, upgrades start immediately without proration, and paid downgrades take effect after the old deadline before expiring to Free. Free plans do not expire; hidden plans cannot be newly purchased and referenced plans cannot be deleted. Entitlement reads reconcile expiry even without scheduled jobs.

Profile insights are private; admin insights require an unblocked administrator. Revenue counts completed INR payments using UTC boundaries. Resource events record new consumption/engine requests; signed LiveKit observations record completed connected minutes, not provider billing totals. Historical usage is not backfilled. Health probes run on explicit refresh.

## Verification

```sh
npm run build --prefix server
npm run build --prefix client
npm test --prefix server
npm exec --prefix server -- tsx --test server/src/utils/aiProvider.test.ts
```

The standard suite covers collaboration, socket authorization/durability, classroom communication, function execution and results. The AI test mocks provider requests.

| Additional check | Requirements and coverage |
| --- | --- |
| `npm run test:subscriptions --prefix server` | Local MongoDB; replica-set `SUBSCRIPTION_TEST_MONGO_URL` for transaction cases. Uses/removes a uniquely named database. No live Razorpay calls. |
| `npm run test:exam-integration --prefix server` | Local MongoDB, Redis database 15, Piston on port 5021. Cross-process grading/recovery/deadlines; isolated database/key prefixes. `server/test/exam-worker.cjs` is its required child process. |
| `.codex-checks/function-evaluation/` | Function exam browser/public-submission/UI checks; MongoDB, Redis, Piston on 5021, Playwright and Chrome. Start `server.cjs` from repo root, then `check.cjs` and `public-submission-check.cjs`. Stop with `POST http://localhost:5020/test/stop`. |
| `.codex-checks/exam-dashboard/` | Monitoring/media permission UI with simulated LiveKit. Start `server.cjs`, run `check.cjs`, stop with `POST http://localhost:5019/test/stop`. Requires local MongoDB, Playwright and Chrome. |
| `.codex-checks/exam-experience/` | Legacy exam lifecycle and responsive workspace/report checks. Start `server.cjs`, run `check.cjs`, `layout.cjs`, `report-layout.cjs` or `lifecycle.cjs`; stop through port 5020 `/test/stop`. Requires local MongoDB, Playwright and Chrome. |

Run browser fixtures one at a time from the repository root. Playwright is optional test tooling and must be available to Node. Generated bundles, screenshots, recordings and results are ignored. Simulated SFU tests do not prove live media behavior.

After deployment check `/api/health`, OTP expiry/resend, Google identity conflicts, refresh across tabs, logout/session revocation, single-use password reset and admin login behind the real proxy. Exercise owner/editor/viewer permissions, concurrent edits, reconnect/reload, collaboration mode changes, chat and participant removal. Verify live microphone/camera/screen permissions and ended-room token replay. Submit/grade exams with real workers and target runtimes; verify payment webhook idempotency in the appropriate test environment.
