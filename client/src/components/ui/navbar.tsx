"use client";
import Image from "next/image";
import React, { forwardRef, useCallback, useEffect, useImperativeHandle, useState } from "react";
import Logo from "../../../public/logo.png";
import Link from "next/link";
import { Menu, X, LogOut, User, Banknote, Bell, CircleX, CircleCheckBig, House, Compass, Star, CreditCard, PanelLeftClose, PanelLeftOpen, UsersRound } from "lucide-react";
import {
    DropdownMenu,
    DropdownMenuContent,
    DropdownMenuGroup,
    DropdownMenuItem,
    DropdownMenuSeparator,
    DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Button } from "@/components/ui/button";
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import { usePathname } from "next/navigation";
import { useUserStore } from "@/stores/userStore";
import { useRouter } from "next/navigation";
import { Tabs, TabsList, TabsTrigger, TabsContent } from "@/components/ui/tabs"
import { useMutationHook } from "@/hooks/useMutationHook";
import { getAllRecivedRequestApi, getAllSendedRequestApi } from "@/apis/requestApi";
import useNotificationSocketListner from "@/hooks/useNotificationSocketListner";
import { getRecivedInvitationsApi } from "@/apis/invitationApi";
import { useSocket } from "@/context/SocketContext";
import { logoutUserApi } from "@/apis/userApi";
import { toast } from "sonner";


type NavbarProps = {
    refetchProjects?(): void;

}

type RequestData = {
    _id: string;
    roomId: string;
    senderId?: { name: string };
    reciverId?: { name: string };
};

type InvitationData = {
    _id: string;
    roomId: string;
    senderId?: { name: string };
};


const Navbar = forwardRef((props: NavbarProps, ref) => {
    const { refetchProjects } = props;

    const user = useUserStore((state) => state.user);
    const logout = useUserStore((state) => state.logout);
    const router = useRouter();
    const isActive = (path: string) => pathname === path;
    const { socket } = useSocket();

    const pathname = usePathname();
    const [isOpen, setIsOpen] = useState(false);
    const [isCollapsed, setIsCollapsed] = useState(false);
    const [isLoading, setIsLoading] = useState(false);
    const [notificationOpen, setNotificationOpen] = useState(false);
    const [sendedData, setSendedData] = useState<RequestData[]>([]);
    const [recivedData, setRecivedData] = useState<RequestData[]>([]);
    const [recivedInvitation, setRecivedInvitation] = useState<InvitationData[]>([]);
    const [hasNewNotifications, setHasNewNotifications] = useState(false);
    const [notificationCount, setNotificationCount] = useState(0);

    useEffect(() => {
        const collapsed = localStorage.getItem("codie-dashboard-sidebar-collapsed") === "true";
        setIsCollapsed(collapsed);
        document.documentElement.style.setProperty("--dashboard-sidebar-width", collapsed ? "5rem" : "16rem");
    }, []);

    useEffect(() => {
        document.documentElement.style.setProperty("--dashboard-sidebar-width", isCollapsed ? "5rem" : "16rem");
        localStorage.setItem("codie-dashboard-sidebar-collapsed", String(isCollapsed));
    }, [isCollapsed]);



    const { mutate: logoutUser } = useMutationHook(logoutUserApi, {
        onSuccess() {
            logout();
            router.push("/login");
            toast.success("Thank you for your Support!")
        }
    })


    //functions
    const handleLogout = () => {
        setIsLoading(true);
        logoutUser()
        setIsLoading(false);
    };

    const handleApproveRequest = (requestId: string, roomId: string) => {
        if (!socket) return;

        socket.emit("approve-user", { requestId, roomId });
        updateNotificationData();
    };

    const handleRejectRequest = (requestId: string) => {
        if (!socket) return;

        socket.emit("reject-user", { requestId });
        updateNotificationData();
    };

    const handleApproveInvitation = (invitationId: string, roomId: string) => {
        if (!socket) return;
        socket.emit("approve-invitation", { invitationId, roomId });
        updateNotificationData();
    };

    const handleRejectInvitation = (invitationId: string) => {
        if (!socket) return;

        socket.emit("reject-invitation", { invitationId });
        updateNotificationData();
    };

    const handleNotificationOpen = (open: boolean) => {
        setNotificationOpen(open);
        if (open) {
            setHasNewNotifications(false);
        }
    };

    const { mutate: getAllSndReq } = useMutationHook(getAllSendedRequestApi, {
        onSuccess(res) {
            setSendedData(res?.data || []);
        },
    });

    const { mutate: getAllRecReq } = useMutationHook(getAllRecivedRequestApi, {
        onSuccess(res) {
            setRecivedData(res?.data || []);
        },
    });

    const { mutate: getRecInvitations } = useMutationHook(getRecivedInvitationsApi, {
        onSuccess(data) {
            setRecivedInvitation(data?.data || []);
        },
    });
    const updateNotificationCount = useCallback(() => {
        const totalCount = sendedData.length + recivedData.length + recivedInvitation.length;
        setNotificationCount(totalCount);
    }, [sendedData, recivedData, recivedInvitation]);

    const updateNotificationData = useCallback(() => {
        if (user?.id) {
            getAllSndReq(user.id);
            getAllRecReq(user.id);
            getRecInvitations(user.id);
        }
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [user?.id]);

    const handleRealtimeNotification = useCallback(() => {
        setHasNewNotifications(true);
        updateNotificationData();
    }, [updateNotificationData]);

    useImperativeHandle(ref, () => ({
        updateNotificationData,
    }))

    useNotificationSocketListner(handleRealtimeNotification, refetchProjects ?? (() => { }));


    // useEffects
    useEffect(() => {
        if (user?.id) {
            updateNotificationData();
        }
    }, [user, updateNotificationData]);

    useEffect(() => {
        updateNotificationCount();
    }, [sendedData, recivedData, recivedInvitation, updateNotificationCount]);

    useEffect(() => {
        if (notificationCount > 0) {
            setHasNewNotifications(true);
        }
    }, [notificationCount]);

    const notificationMenuContent = (
        <DropdownMenuContent align="end" className="w-80 sm:w-[380px] p-3 text-black shadow-xl">
            <Tabs defaultValue="received" className="w-full">
                <TabsList className="grid w-full grid-cols-2 mb-3">
                    <TabsTrigger value="received">
                        Received {recivedData.length + recivedInvitation.length > 0 && `(${recivedData.length + recivedInvitation.length})`}
                    </TabsTrigger>
                    <TabsTrigger value="sent">
                        Sent {sendedData.length > 0 && `(${sendedData.length})`}
                    </TabsTrigger>
                </TabsList>

                <TabsContent value="received" className="space-y-3 max-h-[300px] overflow-y-auto pr-1">
                    {recivedData.length > 0 || recivedInvitation.length > 0 ? (
                        <>
                            {recivedData.map((item: RequestData) => (
                                <div key={item._id} className="flex flex-col items-start p-3 bg-gray-50 rounded-md border border-gray-200">
                                    <p className="text-sm mb-2 text-gray-800 leading-snug">
                                        <span className="font-semibold text-green-600">{item?.senderId?.name || "User"}</span> requested to join room: <span className="font-bold text-green-700">{item.roomId}</span>
                                    </p>
                                    <div className="flex gap-2 w-full justify-end">
                                        <Button size="sm" onClick={() => handleApproveRequest(item._id, item.roomId)} className="bg-green-600 hover:bg-green-700 text-white px-3 py-1 h-8 text-xs cursor-pointer">
                                            <CircleCheckBig size={14} className="mr-1" /> Accept
                                        </Button>
                                        <Button size="sm" onClick={() => handleRejectRequest(item._id)} variant="destructive" className="px-3 py-1 h-8 text-xs cursor-pointer">
                                            <CircleX size={14} className="mr-1" /> Reject
                                        </Button>
                                    </div>
                                </div>
                            ))}
                            {recivedInvitation.map((item: InvitationData) => (
                                <div key={item._id} className="flex flex-col items-start p-3 bg-gray-50 rounded-md border border-gray-200">
                                    <p className="text-sm mb-2 text-gray-800 leading-snug">
                                        <span className="font-semibold text-green-600">{item?.senderId?.name || "User"}</span> invited you to join room: <span className="font-bold text-green-700">{item.roomId}</span>
                                    </p>
                                    <div className="flex gap-2 w-full justify-end">
                                        <Button size="sm" onClick={() => handleApproveInvitation(item._id, item.roomId)} className="bg-green-600 hover:bg-green-700 text-white px-3 py-1 h-8 text-xs cursor-pointer">
                                            <CircleCheckBig size={14} className="mr-1" /> Accept
                                        </Button>
                                        <Button size="sm" onClick={() => handleRejectInvitation(item._id)} variant="destructive" className="px-3 py-1 h-8 text-xs cursor-pointer">
                                            <CircleX size={14} className="mr-1" /> Reject
                                        </Button>
                                    </div>
                                </div>
                            ))}
                        </>
                    ) : (
                        <p className="text-center text-sm text-gray-500 py-6">No received requests or invitations</p>
                    )}
                </TabsContent>

                <TabsContent value="sent" className="space-y-3 max-h-[300px] overflow-y-auto pr-1">
                    {sendedData.length > 0 ? (
                        sendedData.map((item: RequestData) => (
                            <div key={item._id} className="flex flex-col items-start p-3 bg-gray-50 rounded-md border border-gray-200">
                                <p className="text-sm text-gray-800 leading-snug">
                                    You requested <span className="font-semibold text-green-600">{item?.reciverId?.name || "User"}</span> to join room: <span className="font-bold text-green-700">{item.roomId}</span>
                                </p>
                            </div>
                        ))
                    ) : (
                        <p className="text-center text-sm text-gray-500 py-6">No sent requests</p>
                    )}
                </TabsContent>
            </Tabs>
        </DropdownMenuContent>
    );

    if (isLoading) {
        return (
            <div className="w-full h-screen flex items-center justify-center bg-[#1f2125]">
                <p className="text-white text-lg">Redirecting...</p>
            </div>
        );
    }

    const links = [
        { href: "/dashboard", label: "Home", icon: House },
        { href: "/classrooms", label: "Classrooms", icon: UsersRound },
        { href: "/discover", label: "Discover", icon: Compass },
        { href: "/starred", label: "Starred", icon: Star },
        { href: "/plan", label: "Plan", icon: CreditCard },
    ];
    const isNavigationActive = (href: string) => pathname === href || (href === "/classrooms" && pathname.startsWith("/classrooms/"));
    const navigation = (mobile = false) => links.map(({ href, label, icon: Icon }) => (
        <Link key={href} href={href} onClick={() => mobile && setIsOpen(false)}
            title={!mobile && isCollapsed ? label : undefined}
            aria-label={!mobile && isCollapsed ? label : undefined}
            aria-current={isNavigationActive(href) ? "page" : undefined}
            className={`flex items-center rounded-xl px-3 py-2.5 text-sm transition-colors ${isCollapsed && !mobile ? "justify-center" : "gap-3"} ${isNavigationActive(href) ? "bg-green-400/15 text-green-300 font-semibold" : "text-gray-300 hover:bg-white/5 hover:text-white"}`}>
            <Icon size={18} />{(!isCollapsed || mobile) && label}
        </Link>
    ));
    const profileMenu = (
        <DropdownMenu>
            <DropdownMenuTrigger asChild>
                <Button variant="outline" title={isCollapsed ? user?.name || "Account" : undefined} aria-label={isCollapsed ? user?.name || "Account" : undefined} className={`w-full border-white/10 bg-white/5 text-white hover:bg-white/10 ${isCollapsed ? "justify-center px-1" : "justify-start"}`}>
                    <Avatar className={isCollapsed ? "h-8 w-8" : "mr-2 h-8 w-8"}><AvatarImage src={user?.avatar || ""} /><AvatarFallback className="bg-green-700 text-white font-bold">{user?.name?.split(" ").map((n) => n[0]).join("").toUpperCase().slice(0, 2) || "U"}</AvatarFallback></Avatar>
                    {!isCollapsed && <span className="truncate">{user?.name || "Account"}</span>}
                </Button>
            </DropdownMenuTrigger>
            {user && <DropdownMenuContent align="start" className="w-56">
                <DropdownMenuGroup>
                    <DropdownMenuItem onClick={() => router.push("/profile")}><User /><span>Profile</span></DropdownMenuItem>
                    <DropdownMenuItem onClick={() => router.push("/plan")}><Banknote /><span>Plan</span></DropdownMenuItem>
                </DropdownMenuGroup>
                <DropdownMenuSeparator />
                <DropdownMenuItem onClick={handleLogout}><LogOut /><span>Log out</span></DropdownMenuItem>
            </DropdownMenuContent>}
        </DropdownMenu>
    );
    const notifications = (
        <DropdownMenu open={notificationOpen} onOpenChange={handleNotificationOpen}>
            <DropdownMenuTrigger asChild>
                <button aria-label="Notifications" className="relative flex h-10 w-10 items-center justify-center rounded-xl text-white hover:bg-white/10">
                    <Bell size={21} className={hasNewNotifications ? "animate-pulse" : ""} />
                    {notificationCount > 0 && <span className="absolute right-1 top-1 flex h-4 min-w-4 items-center justify-center rounded-full bg-red-500 px-1 text-[10px] text-white">{notificationCount}</span>}
                </button>
            </DropdownMenuTrigger>
            {notificationMenuContent}
        </DropdownMenu>
    );

    return (
        <>
            <aside className={`hidden md:flex fixed inset-y-0 left-0 z-40 flex-col border-r border-white/10 bg-[#15171b] py-6 text-white transition-[width,padding] duration-200 ${isCollapsed ? "w-20 px-2" : "w-64 px-4"}`}>
                <Link href="/dashboard" title="CODIE home" className={`mb-8 flex items-center gap-2 ${isCollapsed ? "justify-center" : "px-2"}`}>
                    <Image src={Logo} alt="" className="w-11" />
                    {!isCollapsed && <span className="text-xl font-semibold">COD<span className="text-green-400">IE</span></span>}
                </Link>
                <div className={`mb-3 flex items-center ${isCollapsed ? "justify-center" : "justify-between px-3"}`}>
                    {!isCollapsed && <p className="text-[11px] font-semibold uppercase tracking-[0.18em] text-gray-500">Workspace</p>}
                    <button type="button" onClick={() => setIsCollapsed((value) => !value)} aria-label={isCollapsed ? "Expand sidebar" : "Collapse sidebar"} title={isCollapsed ? "Expand sidebar" : "Collapse sidebar"} className="rounded-lg p-2 text-gray-400 transition-colors hover:bg-white/10 hover:text-white">
                        {isCollapsed ? <PanelLeftOpen size={18} /> : <PanelLeftClose size={18} />}
                    </button>
                </div>
                <nav aria-label="Dashboard navigation" className="flex flex-col gap-1">{navigation()}</nav>
                <div className={`mt-auto flex items-center border-t border-white/10 pt-4 ${isCollapsed ? "flex-col gap-2" : "gap-2"}`}>
                    {notifications}
                    <div className="min-w-0 flex-1">{profileMenu}</div>
                </div>
            </aside>
            <header className="sticky top-0 z-40 border-b border-white/10 bg-[#15171b] px-4 py-3 text-white md:hidden">
                <div className="flex items-center justify-between">
                    <Link href="/dashboard" className="flex items-center gap-2"><Image src={Logo} alt="" className="w-9" /><span className="text-lg font-semibold">COD<span className="text-green-400">IE</span></span></Link>
                    <div className="flex items-center gap-2">{notifications}<button aria-label={isOpen ? "Close navigation" : "Open navigation"} aria-expanded={isOpen} className="rounded-xl p-2 hover:bg-white/10" onClick={() => setIsOpen(!isOpen)}>{isOpen ? <X size={22} /> : <Menu size={22} />}</button></div>
                </div>
                {isOpen && <div className="mt-4 flex flex-col gap-1 border-t border-white/10 pt-3"><nav aria-label="Dashboard navigation" className="flex flex-col gap-1">{navigation(true)}</nav>{user && <div className="mt-2 border-t border-white/10 pt-3">{profileMenu}</div>}</div>}
            </header>
        </>
    );
})

Navbar.displayName = "Navbar";
export default Navbar;
