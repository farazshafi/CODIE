import axios from "axios";
import { useUserStore } from "@/stores/userStore";

const rawApiUrl = process.env.NEXT_PUBLIC_API_BASE_URL || process.env.NEXT_PUBLIC_API_URL || "/api";

const API_BASE_URL =
    typeof window !== "undefined" && window.location.hostname !== "localhost" && rawApiUrl.includes("localhost")
        ? "/api"
        : rawApiUrl;

const API = axios.create({
    baseURL: API_BASE_URL,
    withCredentials: true,
});

API.interceptors.request.use(
    (config) => {
        const userStorage = typeof window !== "undefined"
            ? localStorage.getItem("user-storage")
            : null;

        const publicRoutes = [
            "/login",
            "/register",
            "/verify-otp",
            "/resend-otp",
            "/google-auth-login",
            "/google-auth-register",
            "/auth/refresh-token",
        ];

        const isPublic = publicRoutes.some(url => config.url?.includes(url));

        if (!isPublic && userStorage) {
            const token = JSON.parse(userStorage).state.user.token;
            if (token) {
                config.headers.Authorization = `Bearer ${token}`;
            }
        }

        return config;
    },
    (error) => Promise.reject(error)
);

API.interceptors.response.use(
    (response) => response,
    async (error) => {
        const originalRequest = error.config;

        if (error.response?.status === 401 && !originalRequest._retry) {
            originalRequest._retry = true;

            try {
                const tokenResponse = await axios.post(
                    `${API_BASE_URL}/auth/refresh-token`,
                    {},
                    { withCredentials: true }
                );
                const newAccessToken = tokenResponse.data.data.accessToken;
                const userStorage = typeof window !== "undefined"
                    ? localStorage.getItem("user-storage")
                    : null;

                if (userStorage) {
                    const userData = JSON.parse(userStorage);
                    userData.state.user.token = newAccessToken;
                    localStorage.setItem("user-storage", JSON.stringify(userData));
                    useUserStore.getState().setUser(userData.state.user);
                }

                // Retry the original request with new token
                originalRequest.headers.Authorization = `Bearer ${newAccessToken}`;
                return API(originalRequest);
            } catch (refreshError) {
                localStorage.removeItem("user-storage");
                const isAdminRoute = typeof window !== "undefined" && window.location.pathname.startsWith("/admin");
                window.location.href = isAdminRoute ? "/admin/login" : "/login";
                return Promise.reject(refreshError);
            }
        }

        if (error.response?.status === 403) {
            const message = error.response?.data?.message || "";
            if (message.toLowerCase().includes("blocked")) {
                localStorage.removeItem("user-storage");
                const isAdminRoute = typeof window !== "undefined" && window.location.pathname.startsWith("/admin");
                window.location.href = isAdminRoute ? "/admin/login" : "/login";
            }
        }


        return Promise.reject(error);
    }
);


export default API;
