import API, { withAuthCookieLock } from "../lib/axiosInstance";

export const registerUserApi = async (userData: { email: string; name: string; password: string }) =>
    (await API.post("/register", userData)).data;

export const loginUserApi = async (userData: { email: string; password: string }) =>
    withAuthCookieLock(async () => (await API.post("/login", userData)).data);

export const logoutUserApi = async () =>
    withAuthCookieLock(async () => (await API.post("/logout")).data);

export const verifyOtpApi = async (userData: { challengeId: string; otp: string }) =>
    withAuthCookieLock(async () => (await API.post("/verify-otp", userData)).data);

export const resendOtpApi = async (userData: { challengeId: string }) =>
    (await API.post("/resend-otp", userData)).data;

export const getResetLinkApi = async (userData: { email: string }) =>
    (await API.post("/reset-link", userData)).data;

export const setNewPasswordApi = async (userData: { email: string; token: string; password: string }) =>
    (await API.post("/set-new-password", userData)).data;

export const googleAuthRegisterApi = async (userData: { credential: string }) =>
    withAuthCookieLock(async () => (await API.post("/google-auth-register", userData)).data);

export const googleAuthLoginApi = async (userData: { credential: string }) =>
    withAuthCookieLock(async () => (await API.post("/google-auth-login", userData)).data);

export const searchUsersApi = async (data: { email: string, userId: string }) => {
    try {
        const response = await API.post("/search-users", data);
        return response.data;
    } catch (err) {
        console.log("api error", err);
        throw err;
    }
}

export const updateUserApi = async (data: { name: string, github: string, portfolio: string, avatar: string }) => {
    try {
        const response = await API.put("/update_user", data);
        return response.data;
    } catch (err) {
        console.log("api error", err);
        throw err;
    }
}

export const getUserApi = async () => {
    try {
        const response = await API.get("/get_user");
        return response.data;
    } catch (err) {
        console.log("api error", err);
        throw err;
    }
}

export const getContributerData = async (email: string) => {
    try {
        const response = await API.get(`/get_contributer/${email}`);
        return response.data;
    } catch (err) {
        console.log("api error", err);
        throw err;
    }
}

export const updateProfileVisibilityApi = async (isVisible: boolean) => {
    try {
        const response = await API.put(`/update_profile_visibility`, { isVisible });
        return response.data;
    } catch (err) {
        console.log("api error", err);
        throw err;
    }
}

export const getProfileVisibilityApi = async (userId: string) => {
    try {
        const response = await API.get(`/get_profile_visibility/${userId}`);
        return response.data;
    } catch (err) {
        console.log("api error", err);
        throw err;
    }
}

export const uploadAvatarApi = async (file: File) => {
    try {
        const formData = new FormData();
        formData.append("avatar", file);
        const response = await API.post("/upload_avatar", formData, {
            headers: { "Content-Type": "multipart/form-data" },
        });
        return response.data;
    } catch (err) {
        console.log("api error", err);
        throw err;
    }
}
