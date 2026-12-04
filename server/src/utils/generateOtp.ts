import { randomInt } from "crypto";
export const generateOtp = () => randomInt(0, 1_000_000).toString().padStart(6, "0");
