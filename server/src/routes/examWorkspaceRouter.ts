import { Router, Request, Response, NextFunction } from "express";
import { z } from "zod";
import { examWorkspaceService as service } from "../container";
const router = Router({ mergeParams: true });
const handle = (fn: (id: string, user: string, body: Request["body"]) => Promise<unknown>) =>
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const id = z.string().regex(/^[a-f\d]{24}$/i).parse(req.params.id).toLowerCase();
      res.set("Cache-Control", "no-store").json({ data: (await fn(id, req.user.id, req.body)) ?? null });
    } catch (error) { next(error); }
  };
const userId = z.string().regex(/^[a-f\d]{24}$/);
const answer = z.object({ index: z.number().int().nonnegative(), code: z.string().max(48000) });
router.get("/", handle((id, user) => service.state(id, user)));
router.post("/media", handle((id, user, body) => service.token(id, user, z.object({ target: userId.optional() }).parse(body).target)));
router.put("/answer", handle((id, user, body) => {
  const { index, code, revision } = answer.extend({ revision: z.number().int().nonnegative() }).parse(body);
  return service.answer(id, user, index, code, revision);
}));
router.post("/run", handle((id, user, body) => {
  const { index, code } = answer.parse(body);
  return service.run(id, user, index, code);
}));
router.post("/visibility", handle((id, user, body) => service.visibility(id, user, z.boolean().parse(body.hidden))));
router.post("/question/submit", handle((id, user, body) => service.submitQuestion(id, user, z.number().int().nonnegative().parse(body.index))));
router.post("/retry", handle((id, user, body) => service.retry(id, user, z.object({index:z.number().int().nonnegative().optional()}).parse(body || {}).index)));
router.post("/submit", handle((id, user) => service.submit(id, user)));
router.post("/finish", handle((id, user) => service.finish(id, user)));
router.get("/monitor", handle((id, user) => service.monitor(id, user)));
router.put("/grade", handle((id, user, body) => {
  const { target, index, outcome, feedback, submissionId } = z.object({ target: userId, index: z.number().int().nonnegative(), outcome: z.enum(["Passed", "Failed"]), feedback: z.string().max(4000).default(""), submissionId: userId.optional() }).parse(body);
  return service.grade(id, user, target, index, outcome, feedback, submissionId);
}));
export default router;
