"use client";
import { useState, useEffect } from 'react';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import API from '@/lib/axiosInstance';
import Navbar from '@/components/ui/navbar';
import InsightsChart from '@/components/InsightsChart';
import PaymentHistory from './_components/PaymentHistory';
import EditProfileModal from './_components/EditProfileModal';
import { ContributionGraph } from '../contributor/_components/ContributionGraph';
import { useUserStore } from '@/stores/userStore';
import { updateUserApi, getUserApi } from '@/apis/userApi';
import Link from 'next/link';
import { toast } from 'sonner';
interface Data {
    hostedGraph: {
        _id: string;
        value: number;
    }[];
    examGraph: {
        _id: string;
        value: number;
    }[];
    user: {
        name: string;
        email: string;
        bio?: string;
        avatarUrl: string;
        github?: string;
        portfolio?: string;
        isPublic: boolean;
    };
    plan: {
        name: string;
        maxProjects: number;
        studentsPerClassroom: number;
        classroomDurationMinutes: number;
        classroomsPerMonth: number;
        aiGenerationsPerMonth: number;
        limits: {
            codeExecutionsPerDay: number;
        };
    };
    subscription: {
        endDate?: string;
        nextPlan?: string;
    };
    usage: {
        metric: string;
        count: number;
    }[];
    stats: Record<string, number>;
    graph: {
        _id: string;
        value: number;
    }[];
}
const tabs = ['Overview', 'Activity', 'Subscription', 'Billing', 'Settings'];
export default function Profile() {
    const [tab, setTab] = useState('Overview'), [editing, setEditing] = useState(false);
    const user = useUserStore(s => s.user), setUser = useUserStore(s => s.setUser);
    const cache = useQueryClient();
    const { data, isLoading, error } = useQuery({ queryKey: ['profile-insights', user?.id], queryFn: async () => (await API.get('/insights/profile')).data.data as Data, enabled: !!user });
    const [form, setForm] = useState({ name: '', bio: '', github: '', portfolio: '', isPublic: true });
    useEffect(() => { if (data)
        setForm({ name: data.user.name, bio: data.user.bio || '', github: data.user.github || '', portfolio: data.user.portfolio || '', isPublic: data.user.isPublic }); }, [data]);
    const save = useMutation({ mutationFn: () => API.patch('/insights/profile', form), onSuccess: async () => { const response = await getUserApi(); if (user)
            setUser({ ...user, ...response.data }); await cache.invalidateQueries({ queryKey: ['profile-insights'] }); toast.success('Profile saved'); }, onError: () => toast.error('Could not save profile. Check your links and try again.') });
    return <div className="min-h-screen bg-[#17191d] text-white"><Navbar /><main className="mx-auto max-w-6xl px-5 py-8"><header className="mb-8 flex items-center gap-5"><img src={data?.user.avatarUrl || user?.avatar} alt="Profile" className="h-20 w-20 rounded-full object-cover"/><div><p className="text-sm text-green-400">Your account</p><h1 className="text-3xl font-semibold">{data?.user.name || user?.name}</h1><p className="text-gray-400">{user?.email}</p></div></header><nav aria-label="Profile sections" className="mb-8 flex gap-2 overflow-x-auto border-b border-white/10 pb-3">{tabs.map(t => <button key={t} aria-current={tab === t ? 'page' : undefined} onClick={() => setTab(t)} className={"rounded-lg px-4 py-2 whitespace-nowrap " + (tab === t ? "bg-green-400 text-black" : "bg-white/5 text-gray-300")}>{t}</button>)}</nav>{isLoading ? <p>Loading profile…</p> : error || !data ? <p role="alert">Unable to load your profile. Refresh to retry.</p> : <>
        {tab === 'Overview' && <><section className="mb-6 rounded-xl border border-white/10 p-6"><h2 className="text-xl font-semibold">About</h2><p className="my-4 whitespace-pre-wrap text-gray-300">{data.user.bio || 'Add a bio in Settings to introduce yourself.'}</p><div className="flex flex-wrap gap-4">{['github', 'portfolio'].map(k => { const url = data.user[k as 'github' | 'portfolio']; return url && /^https?:/.test(url) ? <a key={k} href={url} target="_blank" rel="noreferrer" className="text-green-400 underline">{k === 'github' ? 'GitHub' : 'Portfolio'}</a> : null; })}<button onClick={() => setTab('Settings')} className="text-green-400">Edit account</button></div></section><Stats stats={data.stats}/><InsightsChart title="Projects created by month" data={data.graph}/></>}
        {tab === 'Activity' && <><Stats stats={data.stats}/><div className="grid gap-5 lg:grid-cols-2"><InsightsChart title="Project activity" data={data.graph}/><InsightsChart title="Classrooms hosted" data={data.hostedGraph}/><InsightsChart title="Exams completed" data={data.examGraph}/></div>{user && <ContributionGraph id={user.id}/>}<Link href="/classrooms" className="mt-6 inline-block text-green-400">View classrooms and exam reports →</Link></>}
        {tab === 'Subscription' && <><section className="mb-6 rounded-xl border border-white/10 p-6"><h2 className="text-2xl font-semibold">{data.plan.name}</h2><p className="mt-2 text-gray-300">{data.subscription.endDate ? 'Current period ends: ' + new Date(data.subscription.endDate).toLocaleDateString() : 'Free plan · No expiry'}</p>{data.subscription.nextPlan && <p className="mt-2 text-amber-300">A plan change is scheduled for the end of this period.</p>}<p className="my-3 text-gray-400">Renewals use manual checkout.</p><Link href="/plan" className="inline-block rounded-lg bg-green-400 px-4 py-2 text-black">Upgrade or renew</Link></section><div className="mb-6 grid gap-4 sm:grid-cols-2">{[{ metric: 'projects', label: 'Projects', max: data.plan.maxProjects, count: data.stats.projects }, { metric: 'classrooms', label: 'Classrooms this month', max: data.plan.classroomsPerMonth }, { metric: 'aiGenerations', label: 'AI question requests this month', max: data.plan.aiGenerationsPerMonth }, { metric: 'personalExecutions', label: 'Personal executions today', max: data.plan.limits.codeExecutionsPerDay }].map(q => { const used = q.count ?? data.usage.find(r => r.metric === q.metric)?.count ?? 0; return <section key={q.metric} className="rounded-xl border border-white/10 p-5"><h3>{q.label}</h3><p className="my-3 text-xl">{used} / {q.max}</p><progress aria-label={q.label} max={q.max} value={used} className="h-2 w-full accent-green-400"/></section>; })}</div><p className="text-gray-400">Up to {data.plan.studentsPerClassroom} students per classroom · {data.plan.classroomDurationMinutes} minutes per session. Quotas reset at UTC day/month boundaries.</p></>}
        {tab === 'Billing' && <PaymentHistory />}
        {tab === 'Settings' && <form onSubmit={e => { e.preventDefault(); save.mutate(); }} className="max-w-2xl space-y-5 rounded-xl border border-white/10 p-6"><h2 className="text-xl font-semibold">Account settings</h2><button type="button" onClick={() => setEditing(true)} className="text-green-400">Change avatar</button>{(['name', 'bio', 'github', 'portfolio'] as const).map(k => <label key={k} className="block capitalize">{k}{k === 'bio' ? <textarea maxLength={1000} value={form[k]} onChange={e => setForm({ ...form, [k]: e.target.value })} className="mt-2 min-h-28 w-full rounded-lg bg-white/5 p-3"/> : <input required={k === 'name'} maxLength={k === 'name' ? 100 : 2000} value={form[k]} onChange={e => setForm({ ...form, [k]: e.target.value })} className="mt-2 w-full rounded-lg bg-white/5 p-3"/>}</label>)}<label className="flex gap-3"><input type="checkbox" checked={form.isPublic} onChange={e => setForm({ ...form, isPublic: e.target.checked })}/>Public profile</label><button type="button" onClick={async () => { try {
            await API.post("/reset-link", { email: user?.email });
            toast.success("Password reset email requested");
        }
        catch {
            toast.error("Could not request password reset");
        } }} className="block text-green-400">Email password reset link</button><button disabled={save.isPending} className="rounded-lg bg-green-400 px-5 py-2 text-black">{save.isPending ? 'Saving…' : 'Save changes'}</button></form>}
        </>}{user && <EditProfileModal isOpen={editing} onClose={() => setEditing(false)} user={user} onSave={async (values) => { try {
        await updateUserApi(values);
        const response = await getUserApi();
        setUser({ ...user, ...response.data });
        await cache.invalidateQueries({ queryKey: ['profile-insights'] });
        toast.success('Profile updated');
    }
    catch {
        toast.error('Could not update profile');
    } }}/>}</main></div>;
}
function Stats({ stats }: {
    stats: Record<string, number>;
}) { const labels: Record<string, string> = { projects: 'Projects', hosted: 'Classrooms hosted', attended: 'Classrooms attended', exams: 'Exams completed' }; return <div className="mb-6 grid grid-cols-2 gap-4 lg:grid-cols-4">{Object.entries(stats).map(([k, v]) => <section key={k} className="rounded-xl border border-white/10 bg-[#20242a] p-5"><p className="text-sm text-gray-400">{labels[k]}</p><p className="mt-2 text-3xl font-semibold">{v}</p></section>)}</div>; }
