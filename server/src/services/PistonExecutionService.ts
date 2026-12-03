import axios, { AxiosInstance } from "axios";

export class PistonExecutionService {
  private readonly client: AxiosInstance;
  constructor(baseUrl = process.env.PISTON_URL || "https://piston-4hy6.onrender.com") {
    this.client = axios.create({ baseURL: baseUrl.replace(/\/$/, ""), timeout: 25000 });
  }
  async runtimes() { return this.client.get("/api/v2/runtimes", { headers: { Accept: "application/json" } }); }
  async execute(payload: { language: string; version: string; files: { name: string; content: string }[]; stdin?: string; run_timeout?: number; compile_timeout?: number }) {
    return this.client.post("/api/v2/execute", payload, { headers: { "Content-Type": "application/json" } });
  }
}
