const isSafeInternalPath = (value: string | null): value is string => Boolean(value && value.startsWith("/") && !value.startsWith("//") && !/[\\\u0000-\u0020\u007f]/.test(value) && !["/login", "/register", "/otp", "/reset-password"].some((path) => value === path || value.startsWith(`${path}?`)));

export const saveAuthReturnPath = (value: string) => {
  if (typeof window === "undefined" || !isSafeInternalPath(value)) return;
  window.sessionStorage.setItem("codie-auth-return-to", value);
};

export const getAuthReturnPath = (fallback = "/dashboard") => {
  if (typeof window === "undefined") return fallback;
  const queryPath = new URL(window.location.href).searchParams.get("redirect");
  const storedPath = window.sessionStorage.getItem("codie-auth-return-to");
  const path = isSafeInternalPath(queryPath) ? queryPath : isSafeInternalPath(storedPath) ? storedPath : null;
  if (path) saveAuthReturnPath(path);
  return path || fallback;
};
