# Subscription and billing upgrade

The four provisional plans are defined in server/src/config/plans.ts. Startup performs a non-destructive legacy migration before accepting requests. Legacy plan IDs are retained; future admin edits are preserved. Active historical duplicates are deactivated before creating the unique active-subscription index. Deploy during a maintenance window with old application writers stopped.

Quotas use UTC calendar months and UTC calendar days. Counters use unique user/metric/period keys and conditional atomic increments. New periods start at zero without a reset cron. AI generation requests and personal executions consume quota before calling the provider, including provider failures. Classroom/exam execution has operational rate limits and does not consume student personal quotas.

Classroom capacity comes from the teacher plan. Existing accepted students retain access after a downgrade. New admissions and capacity changes check the current teacher plan. Duration is captured at creation and cannot be extended through settings. Legacy active classrooms receive deadlines from their original start time on migration. Deadline checks block new actions immediately; a five-second cleanup loop closes rooms/media, emits the end event and reconciles exams even with background grading disabled. This may end old active classrooms on restart.

Project count is serialized per owner using the existing Redis lock. Collaborator admission uses an atomic database size predicate and duplicate-user check at acceptance. Communication, live exams and reports are available on all plans. Existing AI code explanation behavior is retained; unimplemented AI suggestions are removed.

## Deployment

MongoDB must be a replica set (Atlas or a local single-node replica set) because payment activation and classroom creation with quota consumption use transactions. Do not fall back to non-transactional payment activation. Configure DATABASE_URL accordingly.

Set RAZORPAY_KEY_ID and RAZORPAY_SECRET_ID on the backend, NEXT_PUBLIC_RAZORPAY_KEY_ID on the client, and a separate RAZORPAY_WEBHOOK_SECRET on the backend. Register HTTPS /api/payment/webhook for payment.captured and order.paid. The raw body is authenticated with HMAC before parsing. Callbacks and webhooks verify the provider's captured payment, paid order, amount, currency and order association, then use the same atomic idempotent processor. Duplicate deliveries cannot extend a subscription twice. Orders store the server-side price and plan snapshot. Recurrence remains manual checkout renewal; no automatic debit mandate is created.

Set the same strong PISTON_API_KEY on backend and Piston-Lite. The engine rejects unauthenticated requests when a key is configured and refuses production execution without one. If using another Piston distribution, enforce this shared key at its reverse proxy. Do not expose an unauthenticated engine beside the authenticated application endpoint.

Embedded subscription jobs require RUN_BACKGROUND_JOBS=true, or run the standalone scheduler and worker. Entitlement reads also reconcile expiry, so paid access does not depend on the cron being online. Free subscriptions never expire. Upgrades start immediately without proration; same-plan renewal extends the existing deadline; paid downgrades activate for one month after the old deadline and then expire to Free. Hidden plans cannot be newly purchased; referenced plans cannot be deleted. Payment states are provider-managed, not editable in admin. Subscription reads are restricted to the authenticated account; basic project communication no longer needs access to an owner's billing information.

Run npm run test:subscriptions from server for isolated local database quota/payment checks; transaction cases require a replica-set URL in SUBSCRIPTION_TEST_MONGO_URL. This script creates and removes only its uniquely named test database. No live Razorpay calls are made.

## Profile and administration

Profile insights are private to the authenticated user. Administrative insights require an admin token and a non-blocked account. All list views paginate at 20 records; revenue analytics count completed INR payments and use UTC boundaries. Profile activity distinguishes hosted classes from student memberships with presence. ResourceEvent records new quota consumption and backend engine requests; engine requests include evaluation runs and infrastructure probes. MediaUsageSession records signed LiveKit participant join/leave events idempotently by session ID. Only completed observed connections contribute minutes; these are not provider billing totals. Historical resource activity is not backfilled. Health probes run only on explicit refresh, not a polling loop. Configure the existing LiveKit webhook to supply participant_joined and participant_left events.
