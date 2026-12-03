"use client";
import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import API from '@/lib/axiosInstance';
import InsightsChart from './InsightsChart';
import Link from 'next/link';
type Row = Record<string, unknown>;
type Graph = {
    _id: string;
    value: number;
}[];
interface Result {
    mediaUsage?: {
        minutes: number;
        sessions: number;
    };
    stats?: Record<string, number>;
    revenue?: Graph;
    registrations?: Graph;
    classes?: Graph;
    usage?: Graph;
    rows?: Row[];
    total?: number;
    queues?: Row[];
    redis?: Row;
    piston?: Row;
    livekit?: Row;
    checkedAt?: string;
    media?: {
        description: string;
    };
}
export default function AdminInsights({ view = 'overview' }: {
    view?: string;
}) { const [selected,setSelected]=useState<string|null>(null);
    const detail=useQuery({queryKey:['admin-classroom',selected],enabled:!!selected,queryFn:async()=>(await API.get('/insights/admin/classrooms/'+selected)).data.data as {participants:{userId:{name:string;email:string}|null;role:string;status:string;lastSeenAt?:string}[]}});
    const [from, setFrom] = useState(new Date().getUTCFullYear() + '-01-01'), [to, setTo] = useState(new Date().toISOString().slice(0, 10)), [page, setPage] = useState(1), [status, setStatus] = useState('all'), [search, setSearch] = useState(''); const endpoint = view === 'resources' ? 'overview' : view; const { data, error, isLoading, isFetching, refetch } = useQuery({ queryKey: ['admin-insights', view, from, to, page, status, search], queryFn: async () => (await API.get('/insights/admin/' + endpoint, { params: { from, to, page, status, search } })).data.data as Result, refetchInterval: false }); const title: Record<string, string> = { overview: 'Overview', users: 'User insights', classrooms: 'Classrooms', exams: 'Exam evaluations', health: 'System health', resources: 'Resource usage' }; const columns: Record<string, string[]> = { users: ['name', 'email', 'plan', 'isBlocked', 'classrooms', 'usage'], classrooms: ['name', 'status', 'mode', 'language', 'participants', 'maxParticipants', 'startedAt', 'endedAt'], exams: ['classroomId', 'userId', 'index', 'state', 'outcome', 'error', 'attempts', 'submittedAt'] }; function cell(v: unknown): string { if (v === undefined || v === null)
    return '—'; if (typeof v === 'boolean')
    return v ? 'Yes' : 'No'; if (Array.isArray(v))
    return v.map(x => typeof x === 'object' && x && 'metric' in x ? (x as {
        metric: string;
        count: number;
    }).metric + ': ' + (x as {
        count: number;
    }).count : cell(x)).join(', ') || '—'; return String(v); } return <main className="min-h-screen bg-[#17191d] p-5 text-white md:p-8"><header className="mb-7 flex flex-wrap items-center justify-between gap-4"><div><p className="text-sm text-green-400">CODIE administration</p><h1 className="text-3xl font-semibold">{title[view]}</h1></div><button onClick={() => void refetch()} disabled={isFetching} className="rounded-lg border border-white/20 px-4 py-2">{isFetching ? 'Refreshing…' : 'Refresh'}</button></header>{view !== 'health' && <div className="mb-6 flex flex-wrap items-end gap-4"><label className="text-sm text-gray-300">From<input type="date" value={from} onChange={e => { setFrom(e.target.value); setPage(1); }} className="mt-1 block rounded-lg bg-gray-800 p-2 text-white"/></label><label className="text-sm text-gray-300">To<input type="date" value={to} min={from} onChange={e => { setTo(e.target.value); setPage(1); }} className="mt-1 block rounded-lg bg-gray-800 p-2 text-white"/></label>{view === 'users' && <input aria-label="Search email" placeholder="Search email" value={search} onChange={e => { setSearch(e.target.value); setPage(1); }} className="rounded-lg bg-gray-800 p-2"/>}{['classrooms', 'exams'].includes(view) && <select aria-label="Status" className="rounded-lg bg-gray-800 p-2" value={status} onChange={e => { setStatus(e.target.value); setPage(1); }}>{(view === 'classrooms' ? ['all', 'active', 'ended'] : ['all', 'queued', 'running', 'completed', 'infrastructure-error', 'superseded']).map(s => <option key={s}>{s}</option>)}</select>}</div>}{isLoading ? <p>Loading…</p> : error || !data ? <p role="alert" className="text-red-300">Could not load this view. Check the selected dates and retry.</p> : <>{view === 'overview' && <><div className="mb-6 grid grid-cols-2 gap-4 xl:grid-cols-4">{Object.entries(data.stats || {}).map(([k, v]) => <section key={k} className="rounded-xl border border-white/10 bg-[#20242a] p-5"><h2 className="capitalize text-gray-400">{k}</h2><p className="mt-3 text-3xl font-semibold">{k === 'revenue' ? '₹' : ''}{v.toLocaleString()}</p></section>)}</div><div className="grid gap-5 xl:grid-cols-2"><InsightsChart title="Completed revenue (INR)" data={data.revenue || []}/><InsightsChart title="New users" data={data.registrations || []}/><InsightsChart title="Classrooms created" data={data.classes || []}/><InsightsChart title="Recorded requests" data={data.usage || []}/></div></>}{view === 'resources' && <><InsightsChart title="Recorded resource requests" data={data.usage || []}/><section className="mt-5 rounded-xl border border-white/10 p-5"><h2 className="font-semibold">Media consumption</h2><p className="my-3 text-2xl">{data.mediaUsage?.minutes.toFixed(1) || 0} connection minutes · {data.mediaUsage?.sessions || 0} completed connections</p><p className="mt-2 text-gray-400">{data.media?.description}</p></section><p className="mt-4 text-gray-400">Quota counters measure charged personal runs, classroom creation and AI generation requests. Engine requests include classroom and exam traffic, runtime tests and retries.</p></>}{view === 'health' && <><p className="mb-5 text-sm text-gray-400">Checked {data.checkedAt ? new Date(data.checkedAt).toLocaleString() : ''}. Refresh runs a new check.</p><div className="mb-6 grid gap-4 md:grid-cols-3">{['redis', 'piston', 'livekit'].map(k => <section key={k} className="rounded-xl border border-white/10 p-5"><h2 className="uppercase">{k}</h2><p className="mt-3 text-lg">{String((data[k as 'redis'] || {}).status)}</p>{typeof (data[k as 'redis'] || {}).latencyMs === 'number' && <p className="text-gray-400">{String(data[k as 'redis']?.latencyMs)} ms</p>}</section>)}</div><h2 className="mb-4 text-xl">BullMQ queues</h2>{data.queues?.length ? <Table rows={data.queues} columns={['name', 'workers', 'waiting', 'active', 'failed', 'delayed']} cell={cell}/> : <p className="text-gray-400">Queue status unavailable while Redis is offline.</p>}</>}{columns[view] && <><Table rows={data.rows || []} columns={columns[view]} cell={cell} onSelect={view==='classrooms'?r=>setSelected(String(r._id)):undefined}/><div className="mt-5 flex items-center justify-between"><button disabled={page === 1} onClick={() => setPage(page - 1)} className="rounded border border-white/20 px-4 py-2 disabled:opacity-30">Previous</button><span>Page {page} · {data.total || 0} records</span><button disabled={page * 20 >= (data.total || 0)} onClick={() => setPage(page + 1)} className="rounded border border-white/20 px-4 py-2 disabled:opacity-30">Next</button></div>{view === 'users' && <Link href="/admin/users" className="mt-5 block text-green-400">Manage blocked accounts</Link>}</>}</>}{selected&&<section className="mt-6 rounded-xl border border-white/10 p-5"><div className="mb-4 flex justify-between"><h2 className="text-xl">Classroom participants</h2><button onClick={()=>setSelected(null)}>Close</button></div>{detail.isLoading?<p>Loading participants...</p>:detail.error?<p>Could not load participants.</p>:<ul className="space-y-3">{detail.data?.participants.map((p,i)=><li key={i} className="border-t border-white/10 pt-3"><strong>{p.userId?.name||'Deleted account'}</strong><p className="text-gray-400">{p.userId?.email} · {p.role} · {p.status}</p></li>)}</ul>}</section>}</main>; }
function Table({ rows, columns, cell, onSelect }: {
    rows: Row[];
    columns: string[];
    cell: (v: unknown) => string;
    onSelect?: (row:Row)=>void;
}) { return <div className="overflow-x-auto rounded-xl border border-white/10"><table className="w-full text-left text-sm"><thead className="bg-[#252a32]"><tr>{columns.map(c => <th key={c} className="whitespace-nowrap px-4 py-3 capitalize">{c.replace(/([A-Z])/g, ' $1')}</th>)}</tr></thead><tbody>{!rows.length ? <tr><td colSpan={columns.length} className="p-8 text-center text-gray-400">No records in this period.</td></tr> : rows.map((r, i) => <tr key={String(r._id || i)} className="border-t border-white/10">{columns.map(c => <td key={c} className="max-w-sm break-words px-4 py-4 text-gray-300">{c===columns[0]&&onSelect?<button onClick={()=>onSelect(r)} className="text-green-400 underline">{cell(r[c])}</button>:cell(r[c])}</td>)}</tr>)}</tbody></table></div>; }
