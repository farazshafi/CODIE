import {Router,Request,Response,NextFunction} from 'express';
import {z} from 'zod';
import {authenticate} from '../middlewares/authenticate';
import {protect} from '../middlewares/protectMiddleware';
import {entitlements} from '../services/EntitlementService';
import {examRateLimit} from '../services/ExamFunctionExecutionService';
import {pistonExecutionService} from '../container';
const router=Router();
router.use(authenticate,protect);
const executionInput=z.object({language:z.string().min(1).max(40),version:z.string().min(1).max(40),files:z.array(z.object({name:z.string().max(80).optional(),content:z.string().max(48000)})).min(1).max(1),stdin:z.string().max(12000).optional()});
router.get('/runtimes',async(req:Request,res:Response,next:NextFunction)=>{
  try{
    await examRateLimit(req.user.id,'runtimes',30);
    const response=await pistonExecutionService.runtimes();
    res.status(response.status).json(response.data);
  }catch(error){next(error);}
});
router.post('/',async(req:Request,res:Response,next:NextFunction)=>{
  try{
    const input=executionInput.parse(req.body);
    await examRateLimit(req.user.id,'personal-run',10);
    await entitlements.consume(req.user.id,'personalExecutions');
    const response=await pistonExecutionService.execute({...input,run_timeout:10000,compile_timeout:10000} as Parameters<typeof pistonExecutionService.execute>[0]);
    res.status(response.status).json(response.data);
  }catch(error){next(error);}
});
export default router;
