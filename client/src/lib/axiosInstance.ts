import axios from "axios";
import { useUserStore } from "@/stores/userStore";
import { saveAuthReturnPath } from "@/lib/authRedirect";

const rawApiUrl = process.env.NEXT_PUBLIC_API_BASE_URL || process.env.NEXT_PUBLIC_API_URL || "/api";
const API_BASE_URL =
    typeof window !== "undefined" && window.location.hostname !== "localhost" && rawApiUrl.includes("localhost")
        ? "/api"
        : rawApiUrl;

const API = axios.create({ baseURL: API_BASE_URL, withCredentials: true });
const publicRoutes = new Set([
    "/login", "/register", "/verify-otp", "/resend-otp", "/google-auth-login", "/google-auth-register",
    "/reset-link", "/set-new-password", "/admin/login",
]);
const sessionHeader = { "X-Requested-With": "XMLHttpRequest" };
const path = (url?: string) => url?.split("?")[0] || "";
let lastRotation: { previous: string; current: string } | undefined;
let pendingRefresh: { token: string; promise: Promise<string> } | undefined;

export async function withAuthCookieLock<T>(work: () => Promise<T>): Promise<T> {
    return typeof navigator !== "undefined" && navigator.locks
        ? navigator.locks.request("codie-auth-cookie", work)
        : work();
}

function expireSession(originalToken: string) {
    const store = useUserStore.getState();
    if (store.user?.token !== originalToken) return;
    const isAdmin = store.user.isAdmin;
    store.logout();
    if (typeof window === "undefined") return;
    if (!isAdmin) saveAuthReturnPath(window.location.pathname + window.location.search);
    window.location.assign(isAdmin ? "/admin/login" : "/login");
}

export function refreshAuthentication(originalToken: string): Promise<string> {
    if (pendingRefresh?.token === originalToken) return pendingRefresh.promise;
    const originalUser = useUserStore.getState().user;
    if (!originalUser || originalUser.token !== originalToken) return Promise.reject(new Error("Session changed"));
    const promise = withAuthCookieLock(async () => {
        const current = useUserStore.getState().user;
        if (!current || current.id !== originalUser.id) throw new Error("Session changed");
        if (current.token && current.token !== originalToken) return current.token;
        try {
            const response = await axios.post(API_BASE_URL + "/auth/refresh-token", { userId: current.id }, {
                withCredentials: true, headers: sessionHeader, timeout: 10000,
            });
            const accessToken: string = response.data.data.accessToken;
            if (useUserStore.getState().user?.token !== originalToken) throw new Error("Session changed");
            lastRotation = { previous: originalToken, current: accessToken };
            useUserStore.getState().setUser({ ...current, token: accessToken });
            return accessToken;
        } catch (error) {
            const status = axios.isAxiosError(error) ? error.response?.status : undefined;
            if (status === 401 || status === 403) expireSession(originalToken);
            throw error;
        }
    }).finally(() => { if (pendingRefresh?.token === originalToken) pendingRefresh = undefined; });
    pendingRefresh = { token: originalToken, promise };
    return promise;
}

API.interceptors.request.use(config => {
    const route = path(config.url);
    if (publicRoutes.has(route) || route === "/logout") config.headers.set("X-Requested-With", "XMLHttpRequest");
    if (!publicRoutes.has(route)) {
        const token = useUserStore.getState().user?.token;
        if (token && !config.headers.Authorization) config.headers.Authorization = "Bearer " + token;
    }
    return config;
});

API.interceptors.response.use(response => response, async error => {
    const request = error.config;
    const route = path(request?.url);
    const token = request?.headers?.Authorization?.replace(/^Bearer /, "");
    if (!request || !token || publicRoutes.has(route) || route === "/logout") throw error;
    if (error.response?.status === 401 && !request._retry) {
        request._retry = true;
        const current = useUserStore.getState().user?.token;
        // Do not replay a request from an account that changed while it was in flight.
        const matchesRotation = current && lastRotation?.previous === token && lastRotation?.current === current;
        if (current !== token && !matchesRotation) throw error;
        request.headers.Authorization = "Bearer " + (matchesRotation ? current : await refreshAuthentication(token));
        return API(request);
    }
    if (error.response?.status === 403 && error.response?.data?.message === "User is blocked") expireSession(token);
    throw error;
});

export default API;
