import { Router } from "express"
import { ENV } from "../config/env"
import { validate } from "../middlewares/validate"
import { emailSchema, googleAuthSchema, loginSchema, setNewPasswordSchema, updateUser, userSchema, otpVerifySchema, otpResendSchema, refreshSchema } from "../validation/userValidation"
import { userController } from "../container"
import { authenticate } from "../middlewares/authenticate"
import { protect } from "../middlewares/protectMiddleware"
import { isUser } from "../middlewares/isUserMiddleware"
import upload from "../middlewares/upload"

import { authRateLimit, requireSessionHeader } from "../middlewares/authRateLimit";

const router = Router()
const googleAuthLimit = authRateLimit("google", 60);

router.post("/register", validate(userSchema, true), authRateLimit("register", 20), userController.createUser);
router.post("/login", requireSessionHeader, validate(loginSchema, true), authRateLimit("login", 50), userController.loginUser);
router.post("/logout", requireSessionHeader, authRateLimit("logout", 60), userController.logoutUser);
router.post("/verify-otp", requireSessionHeader, validate(otpVerifySchema, true), authRateLimit("otp-verify", 40), userController.verifyOtp);
router.post("/resend-otp", validate(otpResendSchema, true), authRateLimit("otp-resend", 20), userController.resendOtp);
router.post("/reset-link", validate(emailSchema, true), authRateLimit("reset-link", 20), userController.resetLink);
router.post("/set-new-password", validate(setNewPasswordSchema, true), authRateLimit("reset-password", 25), userController.setNewPassword);
router.post("/google-auth-register", requireSessionHeader, validate(googleAuthSchema, true), googleAuthLimit, userController.googleRegisterAuth);
router.post("/google-auth-login", requireSessionHeader, validate(googleAuthSchema, true), googleAuthLimit, userController.googleLoginAuth);
router.post("/auth/refresh-token", requireSessionHeader, validate(refreshSchema, true), authRateLimit("refresh", 180), userController.refreshAccessToken);
router.post("/search-users", userController.searchUsers)
router.put("/update_user", authenticate, protect, isUser, validate(updateUser), userController.updateUser);
router.get("/get_user", authenticate, protect, isUser, userController.getUserData);
router.get("/get_contributer/:id", authenticate, protect, isUser, userController.getContributerDetails);
router.put("/update_profile_visibility/", authenticate, protect, isUser, userController.updateProfileVisiblility);
router.get("/get_profile_visibility/:id", authenticate, protect, isUser, userController.getProfileVisibility);
router.post("/upload_avatar", authenticate, protect, isUser, upload.single("avatar"), userController.uploadAvatar);

router.get("/", (req, res) => {
    res.send(`Api is running on port ${ENV.PORT}`)
})


export default router
