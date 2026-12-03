# Deploy to Vercel + Render

## 1) Render services

Use the existing Render web service for the API.

Service builds from `server/` with:
- Build: `npm ci && npm run build`
- API start: `npm run start`
- Optional embedded jobs in same API process: `RUN_BACKGROUND_JOBS=true`

## 2) Required backend environment variables (Render)

Set these on the API service:
- `NODE_ENV=production`
- `RUN_BACKGROUND_JOBS=false` (set `true` only if you want worker/scheduler in same process)
- `DATABASE_URL`
- `REDIS_URL` (managed Redis URL, `rediss://` for TLS)
- `ACCESS_TOKEN_SECRET`
- `REFRESH_TOKEN_SECRET`
- `REFRESH_TOKEN_MAX_AGE=604800000`
- `CLIENT_URL=https://<your-vercel-domain>`
- `CORS_ORIGINS=https://<your-custom-domain>,http://localhost:3000` (optional)
- `RESEND_API_KEY` (create a project API key in Resend; keep it in Render environment settings)
- `RESEND_FROM=Faraz Shafi <no-reply@auth.farazshafi.site>` (use a sender on a domain verified in Resend)
- `GEMINI_API_KEY`
- `CLOUDINARY_API_KEY`, `CLOUDINARY_CLOUD_NAME`, `CLOUDINARY_SECRET`
- `RAZORPAY_KEY_ID`, `RAZORPAY_SECRET_ID`
- `PISTON_URL` (if remote piston service is used)
- `LIVEKIT_URL`, `LIVEKIT_API_KEY`, and `LIVEKIT_API_SECRET` (for classroom calls). See [LiveKit Cloud setup](CLASSROOM_MEDIA_DEPLOYMENT.md).

## 3) Vercel environment variables (client)

Set Vercel's Root Directory to `client` so installs use `client/package.json` and its lockfile. For local development, run `npm install --prefix client` from the repository root when client dependencies change.

Set in Vercel project:
- `NEXT_PUBLIC_API_BASE_URL=https://<render-api-domain>/api`
- `NEXT_PUBLIC_SOCKET_URL=https://<render-api-domain>`
- `API_BASE_URL=https://<render-api-domain>/api`
- `NEXT_PUBLIC_RAZORPAY_KEY_ID`

Classroom calls use the existing Render API and Socket.IO URLs. Vercel needs no LiveKit environment variables.

## 4) CORS/Auth behavior now enforced

- API CORS is strict allowlist from `CLIENT_URL` + optional `CORS_ORIGINS`.
- Credentials are enabled.
- Refresh cookies use:
  - production: `Secure=true`, `SameSite=None`
  - non-production: `SameSite=Strict`
- Socket.IO CORS uses the same allowed origins list.

## 5) Preflight and smoke checks

Run before going live:
1. `cd server && npm run build`
2. `cd client && npm run build`
3. Deploy Render API, then deploy Vercel frontend.

Verify after deploy:
1. `GET https://<render-api-domain>/api/health` returns `200`.
2. Login works from Vercel domain and refresh token cookie is set.
3. Authenticated API calls from browser succeed with credentials.
4. WebSocket connection establishes from production frontend.
5. If `RUN_BACKGROUND_JOBS=true`, scheduled/queued jobs are processed in API logs.
