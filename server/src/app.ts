import {recordMediaEvent} from './models/ResourceEventModel';
import {LiveKitMediaService} from './services/LiveKitMediaService';
import insightsRouter from './routes/insightsRouter';
import {billing} from './services/BillingService';
import express from "express";
import userRouter from "./routes/userRouter";
import projectRouter from "./routes/projectRouter";
import roomRouter from "./routes/roomRouter";
import { errorHandler } from "./middlewares/errorHandler";
import requestRouter from "./routes/requestRouter";
import cookieParser from "cookie-parser";
import colors from 'colors';
import invitationRouter from "./routes/invitationRouter";
import adminRouter from "./routes/adminRouter";
import subscriptionRouter from "./routes/subscriptionRouter";
import messageRouter from "./routes/messageRouter";
import discoverRouter from "./routes/discoverRouter";
import userSubscriptionRouter from "./routes/userSubscriptionRouter";
import paymentRouter from "./routes/paymentRouter";
import starredRouter from "./routes/StarredRouter";
import { attachLogger } from "./utils/loggerContext";
import commentRouter from "./routes/commentRouter";
import executeRouter from "./routes/executeRouter";
import { classroomMediaService, socketEventPublisher } from "./container";
import { HttpError } from "./utils/HttpError";
import { requireProjectAccess } from "./services/projectAccess";
import classroomRouter from "./routes/classroomRouter";
import cors from "cors";
import { getAllowedOrigins, isOriginAllowed } from "./config/origins";

const app = express();
const proxyHops = Number(process.env.AUTH_TRUST_PROXY_HOPS || 0);
if (Number.isSafeInteger(proxyHops) && proxyHops > 0) app.set("trust proxy", proxyHops);
app.post('/api/payment/webhook',express.raw({type:'application/json',limit:'256kb'}),async(req,res,next)=>{try{await billing.webhook(req.body,req.get('x-razorpay-signature')||'');res.sendStatus(200);}catch(error){next(error);}});

app.post("/api/livekit/webhook", express.raw({ type: ["application/webhook+json", "application/json"], limit: "64kb" }), async (req, res) => {
  const token = req.get("authorization")?.replace(/^Bearer\s+/i, "");
  if (!token || !Buffer.isBuffer(req.body)) { res.sendStatus(401); return; }
  try {
    const activity = await classroomMediaService.handleWebhook(token, req.body);
    const media = LiveKitMediaService.fromEnv();
    const event = media.verifyWebhook(token, req.body);
    if (event.event === "participant_joined" && /^project-[a-f\d]{24}$/i.test(event.room?.name || "") && /^[a-f\d]{24}$/i.test(event.participant?.identity || "")) {
      const room = event.room!.name!;
      const userId = event.participant!.identity!;
      try {
        await requireProjectAccess(room.slice(8), userId);
        await media.setPermissions(room, userId, { canPublish: true, canSubscribe: true,
          canPublishSources: ["camera", "microphone"],
          canPublishData: false, canUpdateOwnMetadata: false });
      } catch (error) {
        if (!(error instanceof HttpError) || ![403, 404].includes(error.statusCode)) throw error;
        await media.remove(room, userId);
      }
    }
    await recordMediaEvent(event);
    if (activity) socketEventPublisher.publishClassroomEvent(activity.classroomId, "classroom:media:activity", activity);
    res.sendStatus(204);
  } catch (error) {
    res.sendStatus(error instanceof HttpError && error.statusCode === 403 ? 403 : 503);
  }
});

const allowedOrigins = getAllowedOrigins();
const corsOptions: cors.CorsOptions = {
  credentials: true,
  methods: ["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"],
  allowedHeaders: ["Origin", "X-Requested-With", "Content-Type", "Accept", "Authorization", "authorization", "Idempotency-Key"],
  origin: (origin, callback) => {
    if (isOriginAllowed(origin)) {
      callback(null, true);
      return;
    }
    callback(new Error(`CORS rejected origin: ${origin || "unknown"}`));
  },
};
app.use(cors(corsOptions));
app.options("*", cors(corsOptions));
app.use(cookieParser())
app.use("/api/classrooms/:id/exam", express.json({ limit: "1mb" }));
app.use(express.json());
app.use(express.urlencoded({ extended: true }))
app.use(attachLogger)
colors.enable()
if (!allowedOrigins.length) {
  console.warn("No CORS origins configured. Set CLIENT_URL and/or CORS_ORIGINS.");
}

// Health check
app.get("/api/health", (_req, res) => {
  res.status(200).json({ status: "ok" });
});

app.use('/api/insights',insightsRouter);
// User Routes
app.use("/api", userRouter);
app.use("/api/project", projectRouter);
app.use("/api/room", roomRouter);
app.use("/api/classrooms", classroomRouter);
app.use("/api/message", messageRouter);
app.use("/api/request", requestRouter);
app.use("/api/invitation", invitationRouter);
app.use("/api/subscription", subscriptionRouter)
app.use("/api/discover", discoverRouter)
app.use("/api/userSubscription", userSubscriptionRouter)
app.use("/api/starred", starredRouter)
app.use("/api/comment", commentRouter)
app.use("/api/execute", executeRouter);

// Admin Routes
app.use("/api/admin", adminRouter)
app.use("/api/payment", paymentRouter)

// Error Handler
app.use(errorHandler);

export default app;
