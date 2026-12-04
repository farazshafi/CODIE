"use client";

import { useQuery } from "@tanstack/react-query";
import { useParams, useSearchParams } from "next/navigation";
import Link from "next/link";
import { Suspense } from "react";
import { ArrowLeft, Award, CalendarDays, CheckCircle2, Code2, FolderGit2, Github, Globe, LockKeyhole, Users } from "lucide-react";
import API from "@/lib/axiosInstance";
import Navbar from "@/components/ui/navbar";
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";

type PublicProfile = {
    user: { name: string; email?: string; avatar?: string; isPublic: boolean; bio?: string; github?: string; portfolio?: string; joinedAt?: string };
    stats?: { collaborations: number; published: number; examsCompleted: number; questionsPassed: number };
    firstCollaborationAt?: string | null;
    projects?: { _id: string; name: string; language: string; publishedAt?: string }[];
};

function date(value?: string | null) {
    if (!value || Number.isNaN(new Date(value).getTime())) return null;
    return new Date(value).toLocaleDateString(undefined, { month: "short", year: "numeric" });
}
function publicLink(value?: string) {
    try { const url = new URL(value || ""); return ["https:", "http:"].includes(url.protocol) ? url.href : null; }
    catch { return null; }
}

export default function ContributorPage() {
    return (
        <Suspense fallback={<p role="status" className="p-8 text-gray-400">Loading contributor profile…</p>}>
            <ContributorProfile />
        </Suspense>
    );
}

function ContributorProfile() {
    const { id } = useParams<{ id: string }>();
    const snippetId = useSearchParams().get("snippet");
    const { data, isPending, error, refetch } = useQuery<PublicProfile>({
        queryKey: ["public-contributor", id, snippetId],
        queryFn: async ({ signal }) => (await API.get(`/insights/contributors/${encodeURIComponent(id)}`, {
            params: snippetId ? { snippet: snippetId } : undefined,
            signal,
        })).data.data,
        enabled: !!id,
        retry: false,
        gcTime: 0,
    });
    const user = data?.user;
    const stats = data?.stats;
    const joined = date(user?.joinedAt);
    const collaborationDate = date(data?.firstCollaborationAt);
    const metrics = stats ? [
        { label: "Published projects", value: stats.published, icon: FolderGit2 },
        { label: "Collaborations", value: stats.collaborations, icon: Users },
        { label: "Exams completed", value: stats.examsCompleted, icon: Award },
        { label: "Questions passed", value: stats.questionsPassed, icon: CheckCircle2 },
    ] : [];

    return <div className="min-h-screen bg-[#17191d] text-white">
        <Navbar />
        <main className="mx-auto max-w-6xl space-y-6 px-4 py-8 sm:px-6">
            <Link href="/discover" className="inline-flex items-center gap-2 text-sm text-gray-400 transition hover:text-white"><ArrowLeft size={16} />Back to discovery</Link>
            {isPending ? <div role="status" className="animate-pulse space-y-5 rounded-2xl border border-white/10 p-8"><div className="h-20 w-20 rounded-full bg-white/10" /><div className="h-8 w-48 rounded bg-white/10" /><p className="text-gray-400">Loading contributor profile...</p></div>
                : error || !user ? <section role="alert" className="rounded-2xl border border-white/10 p-8"><h1 className="text-2xl font-semibold">Profile unavailable</h1><p className="mt-2 text-gray-400">This contributor could not be found or the profile could not be loaded.</p><button onClick={() => refetch()} className="mt-5 rounded-lg bg-green-400 px-4 py-2 font-medium text-black">Try again</button></section>
                : <>
                    <header className="overflow-hidden rounded-2xl border border-white/10 bg-[#20242a]">
                        <div className="h-24 bg-gradient-to-r from-emerald-500/20 via-emerald-500/5 to-transparent sm:h-32" />
                        <div className={user.isPublic ? "px-6 pb-7 sm:px-8" : "px-6 py-7 sm:px-8"}>
                            {user.isPublic && <Avatar className="-mt-12 mb-4 h-24 w-24 border-4 border-[#20242a] shadow-lg"><AvatarImage src={user.avatar} alt={user.name} /><AvatarFallback className="bg-emerald-950 text-2xl font-semibold text-green-300">{user.name.split(/\s+/).slice(0, 2).map(part => part[0]).join("").toUpperCase()}</AvatarFallback></Avatar>}
                            <div className="flex flex-wrap items-start justify-between gap-5"><div><p className="mb-1 text-xs font-medium uppercase tracking-widest text-green-400">Community contributor</p><h1 className="break-words text-3xl font-semibold sm:text-4xl">{user.name}</h1>{user.isPublic && <div className="mt-4 flex flex-wrap gap-x-5 gap-y-2 text-sm text-gray-400">{joined && <span className="inline-flex items-center gap-2"><CalendarDays size={15} />Joined {joined}</span>}{collaborationDate && <span className="inline-flex items-center gap-2"><Users size={15} />Collaborating since {collaborationDate}</span>}</div>}</div>
                                {user.isPublic && <div className="flex flex-wrap gap-2">{[{ label: "GitHub", url: publicLink(user.github), icon: Github }, { label: "Portfolio", url: publicLink(user.portfolio), icon: Globe }].map(({ label, url, icon: Icon }) => url && <a key={label} href={url} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-2 rounded-lg border border-white/15 px-4 py-2 text-sm text-gray-200 transition hover:bg-white/5"><Icon size={16} />{label}</a>)}</div>}
                            </div>
                            {!user.isPublic && user.email && <p className="mt-2 break-words text-sm text-gray-300">{user.email}</p>}
                        </div>
                    </header>
                    {!user.isPublic ? <section className="rounded-2xl border border-white/10 p-10 text-center"><LockKeyhole className="mx-auto mb-4 text-gray-400" size={28} /><h2 className="text-xl font-semibold">This profile is private</h2><p className="mt-2 text-sm text-gray-400">This contributor has chosen to keep their activity private.</p></section> : <>
                        <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">{metrics.map(({ label, value, icon: Icon }) => <section key={label} className="rounded-xl border border-white/10 bg-[#20242a] p-5"><Icon size={19} className="mb-4 text-green-400" /><p className="text-3xl font-semibold tabular-nums">{value}</p><h2 className="mt-1 text-sm text-gray-400">{label}</h2></section>)}</div>
                        <div className="grid items-start gap-6 lg:grid-cols-[1fr_2fr]">
                            <section className="rounded-xl border border-white/10 p-6"><h2 className="text-lg font-semibold">About</h2><p className="mt-4 whitespace-pre-wrap break-words text-sm leading-7 text-gray-300">{user.bio || "This contributor hasn't added a bio yet."}</p><div className="mt-6 border-t border-white/10 pt-5"><h3 className="flex items-center gap-2 text-sm font-medium"><Award size={17} className="text-green-400" />Learning achievements</h3><p className="mt-3 text-sm leading-6 text-gray-400">{stats?.questionsPassed ? `${stats.questionsPassed} question${stats.questionsPassed === 1 ? "" : "s"} passed across completed exams.` : "No passed questions to show yet."}</p></div></section>
                            <section className="rounded-xl border border-white/10 p-6"><div className="mb-5 flex items-center justify-between gap-3"><h2 className="text-lg font-semibold">Published projects</h2><span className="text-xs text-gray-400">Latest public work</span></div>{data.projects?.length ? <div className="grid gap-3 sm:grid-cols-2">{data.projects.map(project => <article key={project._id} className="min-w-0 rounded-xl border border-white/10 bg-[#20242a] p-4"><Code2 className="mb-4 text-green-400" size={20} /><h3 className="break-words font-medium">{project.name}</h3><div className="mt-3 flex flex-wrap items-center gap-2 text-xs text-gray-400"><span className="rounded-md bg-white/5 px-2 py-1 text-gray-300">{project.language}</span>{date(project.publishedAt) && <span>{date(project.publishedAt)}</span>}</div></article>)}</div> : <div className="rounded-xl border border-dashed border-white/10 px-5 py-10 text-center"><FolderGit2 className="mx-auto mb-3 text-gray-500" size={26} /><p className="text-sm text-gray-400">No published projects yet.</p></div>}</section>
                        </div>
                    </>}
                </>}
        </main>
    </div>;
}
