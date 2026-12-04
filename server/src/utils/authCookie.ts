import { CookieOptions } from "express";

const isProduction = process.env.NODE_ENV === "production";

export const getRefreshTokenCookieOptions = (maxAge = Number(process.env.REFRESH_TOKEN_MAX_AGE || 604800000)): CookieOptions => ({
  httpOnly: true,
  secure: isProduction,
  sameSite: isProduction ? "none" : "strict",
  path: "/",
  maxAge,
});
