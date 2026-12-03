'use client';

import { getUserSubscriptionApi } from '@/apis/userSubscriptionApi';
import Loading from '@/components/Loading';
import { SocketProvider } from '@/context/SocketContext';
import { useLivemessage } from '@/hooks/useLiveMessage';
import { useMutationHook } from '@/hooks/useMutationHook';
import { useUserStore } from '@/stores/userStore';
import { usePathname, useRouter } from 'next/navigation';
import { useEffect } from 'react';
import { toast, Toaster } from 'sonner';
import { saveAuthReturnPath } from '@/lib/authRedirect';

export default function ProtectedLayout({ children }: { children: React.ReactNode }) {
    const user = useUserStore((state) => state.user)
    const setSubscription = useUserStore((state) => state.setSubscription)
    const router = useRouter()
    const pathname = usePathname()
    const isClassroomSession = /^\/classrooms\/[a-f\d]{24}$/i.test(pathname)
    const hasDashboardNavigation = !isClassroomSession && (['/dashboard', '/discover', '/starred', '/plan', '/profile'].includes(pathname)
        || pathname.startsWith('/contributor/') || pathname === '/classrooms' || pathname.startsWith('/classrooms/'))

    const { mutate: getUserSubscriptions } = useMutationHook(getUserSubscriptionApi, {
        onSuccess(data) {
            console.log("User subscription data", data.data)
            setSubscription(data.data)
        }
    })

    useEffect(() => {
        if (!user) {
            const returnPath = typeof window !== 'undefined' ? `${pathname}${window.location.search}` : pathname;
            saveAuthReturnPath(returnPath);
            router.push(`/login?redirect=${encodeURIComponent(returnPath)}`)
            return
        }
        if (user.isAdmin) {
            toast.error("Admin accounts cannot access user dashboard/features");
            router.push("/admin/dashboard");
            return;
        }
        getUserSubscriptions(user?.id)
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [user])

    if (!user || user.isAdmin) {
        return <Loading fullScreen text='Redirecting...' />
    }

    return (
        <SocketProvider userId={user?.id} token={user?.token}>
            <ToastWrapper />
            <div className={hasDashboardNavigation ? 'min-h-screen md:pl-[var(--dashboard-sidebar-width,16rem)]' : undefined}>{children}</div>
            <Toaster richColors />
        </SocketProvider>
    );
}

const ToastWrapper = () => {
    useLivemessage()

    return (
        <>
        </>
    )
}
