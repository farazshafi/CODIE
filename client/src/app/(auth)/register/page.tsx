"use client";
import React, { useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import Image from "next/image";
import Logo from "../../../../public/logo-light.png";
import Link from "next/link";
import { googleAuthRegisterApi, registerUserApi } from "@/apis/userApi";
import { useMutationHook } from "@/hooks/useMutationHook";
import { Eye, EyeOff } from "lucide-react";
import { toast } from "sonner";
import { useRouter } from 'next/navigation';
import { useUserStore } from "@/stores/userStore";
import { signInWithPopup } from "firebase/auth";
import { auth, gProvider } from "../../../lib/firebaseSetup";
import { userSchema } from "@/lib/validations/userSchema";
import Loading from "@/components/Loading";
import { getUserSubscriptionApi } from "@/apis/userSubscriptionApi";
import Navbar from "@/components/Navbar";
import Footer from "@/components/Footer";
import { getAuthReturnPath } from "@/lib/authRedirect";

interface ApiError extends Error {
  response?: {
    data?: {
      errors?: { message: string }[];
      message?: string;
      error?: string;
    };
  };
}

const Page = () => {
  const router = useRouter();
  const setUser = useUserStore((state) => state.setUser);
  const setSubscription = useUserStore((state) => state.setSubscription)
  const user = useUserStore((state) => state.user);

  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [username, setUsername] = useState("");


  const [isPasswordHidden, setIsPasswordHidden] = useState(true)
  const [checkingAuth, setCheckingAuth] = useState(true);

  const { mutate, isLoading } = useMutationHook(registerUserApi, {
    onSuccess: (data) => {
      toast.info(data.message || "OTP sent to email");
      localStorage.setItem("tempMail", email)
      router.push(`/otp?redirect=${encodeURIComponent(getAuthReturnPath())}`);
    },

    onError: (e: ApiError) => {
      console.log("registration error: ", e);
      const errors = e?.response?.data?.errors;
      let message = "Registration failed";
      if (Array.isArray(errors)) {
        message = errors.map(err => err.message).join("\n");
      } else if (e?.response?.data?.message) {
        message = e.response.data.message;
      }

      toast.error(message);
    }

  });

  const { mutate: getSubscription } = useMutationHook(getUserSubscriptionApi, {
    onSuccess(res) {
      setSubscription(res.data)
    }
  })

  const { mutate: googleAuthMutate } = useMutationHook(googleAuthRegisterApi, {
    onSuccess: (data) => {
      toast.success(data.message || "Google Auth Success");
      setUser({
        email: data.data.email,
        name: data.data.name,
        token: data.accessToken,
        avatar: data.data.avatar,
        id: data.data.id,
        isAdmin: data.data.isAdmin,
      })
      getSubscription(data.data.id)
      router.push(getAuthReturnPath())
    },
    onError: (e: ApiError) => {
      console.log("Error:", e?.response?.data);

      const message =
        e?.response?.data?.message ||
        e?.response?.data?.error ||
        "Something went wrong";
      toast.error(message);
    }

  })


  const handlePassHidden = () => setIsPasswordHidden(prev => !prev)


  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();

    const result = userSchema.safeParse({
      email,
      name: username,
      password
    });

    if (!result.success) {
      result.error.errors.forEach(err => {
        toast.error(err.message);
      });
      return;
    }

    mutate({ email, name: username, password });
  };

  const handleGoogleSignIn = async () => {
    try {
      const { user } = await signInWithPopup(auth, gProvider);
      const { displayName, email, uid, photoURL } = user;
      if (email && displayName) {
        googleAuthMutate({
          email,
          name: displayName,
          googleId: uid,
          avatarUrl: photoURL ? photoURL : "",
        })
      }
    } catch (error) {
      console.error("Google Sign In Error: ", error);
    }
  }

  useEffect(() => {
    if (user && user.token) {
      router.push(getAuthReturnPath());
    } else {
      setCheckingAuth(false);
    }
  }, [user, router]);

  if (checkingAuth) {
    return (
      <div className="w-full h-screen flex items-center justify-center bg-[#1f2123]">
        <p className="text-white text-lg">Redirecting...</p>
      </div>
    );
  }

  if (isLoading) {
    return <Loading fullScreen={true} />
  }

  return (
    <>
      <Navbar />
      <div style={{ background: 'linear-gradient(to right bottom, #363940, #000000)' }} className="h-screen w-full px-6 sm:px-10 md:px-20 lg:px-32 py-10 flex items-center justify-center">
        <div className="w-full max-w-5xl flex flex-col md:flex-row justify-between gap-10">
          {/* Left Section */}
          <div className="text-white md:text-left flex flex-col justify-between md:items-start">
            <h2 className="text-2xl text-left sm:text-3xl">
              Create Your Account &<br />
              Start Coding Together!
            </h2>
            <h1 className="text-4xl sm:text-5xl font-bold mt-6 leading-tight">
              Real-Time <br />
              Coding, Real <br />
              Time Innovation.
            </h1>
          </div>

          {/* Right Section*/}
          <div className="bg-white rounded-lg p-6 sm:p-8 w-full max-w-md shadow-md">
            {/* Logo */}
            <div className="flex items-center justify-center">
              <Image src={Logo} alt="logo" width={80} height={80} />
              <p className="text-2xl font-semibold mt-2">
                COD<span className="mygreen font-semibold">IE</span>
              </p>
            </div>

            {/* Social Login */}
            <div className="mt-6">
              <p className="text-center text-gray-600 mb-4">
                Other signup options
              </p>
              <div className="w-full">
                <Button
                  onClick={handleGoogleSignIn}
                  variant="outline"
                  className="w-full"
                >
                  <svg
                    xmlns="http://www.w3.org/2000/svg"
                    viewBox="0 0 488 512"
                    className="h-5 w-5"
                  >
                    <path d="M488 261.8C488 403.3 391.1 504 248 504 110.8 504 0 393.2 0 256S110.8 8 248 8c66.8 0 123 24.5 166.3 64.9l-67.5 64.9C258.5 52.6 94.3 116.6 94.3 256c0 86.5 69.1 156.6 153.7 156.6 98.2 0 135-70.4 140.8-106.9H248v-85.3h236.1c2.3 12.7 3.9 24.9 3.9 41.4z" />
                  </svg>
                  Google
                </Button>
              </div>
            </div>

            {/* Signup Form */}
            <form onSubmit={handleSubmit} className="mt-6 space-y-4">
              <div className="space-y-1">
                {username && (
                  <label htmlFor="username" className="text-xs text-gray-500">
                    Name
                  </label>
                )}

                <Input
                  id="username"
                  type="text"
                  placeholder="Name"
                  value={username}
                  onChange={(e) => setUsername(e.target.value)}
                  className="py-4 border-b border-gray-300"
                />
              </div>

              <div className="space-y-1">
                {email && (
                  <label htmlFor="email" className="text-xs text-gray-500">
                    Email
                  </label>
                )}

                <Input
                  id="email"
                  type="email"
                  placeholder="Email"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  className="py-4 border-b border-gray-300"
                />
              </div>
              <div className="space-y-1">
                {password && (
                  <label htmlFor="password" className="text-xs text-gray-500">
                    Password
                  </label>
                )}

                <div className="flex flex-row gap-x-3 items-center">
                  <Input
                    id="password"
                    type={isPasswordHidden ? "password" : "text"}
                    placeholder="Password"
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    className="py-4 border-b border-gray-300"
                  />

                  <div
                    onClick={handlePassHidden}
                    className="bg-black p-2 text-white rounded-md cursor-pointer"
                  >
                    {isPasswordHidden ? <Eye /> : <EyeOff />}
                  </div>
                </div>
              </div>

              <Button
                type="submit"
                disabled={isLoading}
                className="w-full py-4 bg-green-500 text-white rounded-md hover:bg-green-600 transition"
              >
                {isLoading ? <p>Loading...</p> : <p>Register</p>}
              </Button>
            </form>

            <div className="mt-4 text-center text-sm text-gray-600">
              Already have an account?
              <Link href={`/login?redirect=${encodeURIComponent(getAuthReturnPath())}`}>
                <p className="mygreen inline ml-2 font-medium hover:underline">
                  Sign in
                </p>
              </Link>
            </div>
          </div>
        </div>
      </div>
      <Footer />
    </>
  );
};

export default Page;
