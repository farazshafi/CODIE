"use client";
import { ResponsiveContainer, BarChart, Bar, XAxis, YAxis, Tooltip, CartesianGrid } from 'recharts';
export default function InsightsChart({ title, data }: {
    title: string;
    data: {
        _id: string;
        value: number;
    }[];
}) { return <section className="rounded-xl border border-white/10 bg-[#20242a] p-5"><h3 className="mb-5 font-semibold">{title}</h3>{!data.length ? <p className="text-gray-400">No activity in this period.</p> : <div className="h-64 min-w-0"><ResponsiveContainer width="100%" height="100%"><BarChart data={data.map(row=>({...row,_id:({engineRequests:"Engine runs",personalExecutions:"Personal runs",aiGenerations:"AI requests",classrooms:"Classrooms"} as Record<string,string>)[row._id]||row._id}))}><CartesianGrid stroke="#374151" vertical={false}/><XAxis dataKey="_id" stroke="#9ca3af"/><YAxis stroke="#9ca3af"/><Tooltip contentStyle={{ background: '#111827', border: '1px solid #374151', color: 'white' }}/><Bar dataKey="value" fill="#4ade80" radius={[4, 4, 0, 0]}/></BarChart></ResponsiveContainer></div>}</section>; }
