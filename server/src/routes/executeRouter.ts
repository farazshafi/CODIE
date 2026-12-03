import { Router, Request, Response } from "express";
import { pistonExecutionService } from "../container";

const executeRouter = Router();

executeRouter.get("/runtimes", async (req: Request, res: Response) => {
    try {
        const response = await pistonExecutionService.runtimes();

        res.status(response.status).json(response.data);
    } catch (error: any) {
        console.error("Error fetching runtimes from piston:", error?.response?.data || error.message);

        if (error.response) {
            res.status(error.response.status).json(error.response.data);
        } else {
            res.status(500).json({
                message: "Failed to connect to code execution engine",
                error: error.message,
            });
        }
    }
});

executeRouter.post("/", async (req: Request, res: Response) => {
    try {
        const response = await pistonExecutionService.execute(req.body);

        res.status(response.status).json(response.data);
    } catch (error: any) {
        console.error("Error executing code via piston proxy:", error?.response?.data || error.message);

        if (error.response) {
            res.status(error.response.status).json(error.response.data);
        } else {
            res.status(500).json({
                message: "Failed to connect to code execution engine",
                error: error.message,
            });
        }
    }
});

export default executeRouter;
