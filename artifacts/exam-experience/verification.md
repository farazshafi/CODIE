# Exam workspace and reporting verification

Verified on 2 December 2026.

The redesigned student workspace, individual results, and final teacher report passed local integration and browser checks. Live deployment verification remains outstanding for SFU transport and Redis/BullMQ delivery.

## Results

- 29 automated tests passed, including collaboration, classroom communication, exam lifecycle, result privacy, compilation errors, and manual evaluation permissions.
- 18 browser checks passed across the student workspace/results, teacher report, composer, forced completion, and timer/retry scenarios. See `checks.json` and `lifecycle-checks.json`.
- Client and server TypeScript checks passed.
- No browser runtime errors were observed.
- Desktop and 390px mobile screenshots were inspected. Primary action colors are checked against the visible question-navigation accent; mobile pages have no horizontal page overflow. Wide report tables scroll inside their containers.

## What was exercised

Teacher preparation, draft saving/reloading, publishing, student camera/screen admission, Monaco editing, private answer persistence, failed-save recovery after refresh, question switching, socket reconnection, required-media interruption, public Piston execution, runtime failure display, individual submission, immutable submitted code, asynchronous public/hidden evaluation, manual review and feedback updates, student completion, automatic classroom completion when everyone submits, teacher-forced completion, authoritative deadline submission, queue-unavailable persistence and retry, report search/filtering, question success rates, failed-question ranking, test counts, completion times, and monitoring history.

Student API responses were checked for hidden test leakage. Editing, running submitted solutions, teacher operations, media restrictions, and malformed requests were exercised through the production workspace router. Numerical marks are absent from exam views.

## Test environment and limits

The browser harness bundles the actual React components and uses the production exam controllers, workspace router, services, MongoDB models, and evaluation method. It runs real Monaco and JavaScript execution through the existing local Piston service. Each harness instance creates a uniquely named local MongoDB test database.

LiveKit browser/server transport is simulated. The Redis execution semaphore and asynchronous job delivery are test doubles; evaluation itself uses the real service and database. The queue-outage scenario invokes the real unavailable-queue path. Live Redis/BullMQ job delivery and a real SFU connection could not be verified in this environment. The local hidden-test endpoint is for trusted test code; production hidden evaluation continues to require the configured isolated `EXAM_PISTON_URL` service.

The browser harness exercises the real exam panels and HTTP handlers; it does not boot the entire authenticated Next.js application. Existing collaboration, teaching, independent-practice, and personal huddle coverage passed in the automated suite.

## Reproduce

Prerequisites: local MongoDB on port 27017, installed project dependencies, Playwright, and Chrome. Use separate terminals from the repository root.

Start local Piston on port 5021. On Windows, set its temporary directory to the task's workspace runtime directory so child processes can access generated scripts:

```powershell
New-Item -ItemType Directory -Force .codex-checks/exam-experience/runtime | Out-Null
$env:PORT = '5021'
$env:TEMP = (Resolve-Path .codex-checks/exam-experience/runtime).Path
$env:TMP = $env:TEMP
node piston/server.js
```

Start the isolated harness:

```powershell
node .codex-checks/exam-experience/server.cjs
```

Run the browser suites sequentially:

```powershell
node .codex-checks/exam-experience/check.cjs
node .codex-checks/exam-experience/lifecycle.cjs
```

Start a fresh harness instance before rerunning the workspace suite, since submission is intentionally permanent. To stop the harness and remove only its uniquely named test database:

```powershell
Invoke-RestMethod -Method Post http://localhost:5020/test/stop
```

The server's `npm test` script includes the new result/security regressions.
