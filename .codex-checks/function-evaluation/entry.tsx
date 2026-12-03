import React from "react";
import { createRoot } from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { loader } from "@monaco-editor/react";
import { SocketProvider } from "@/context/SocketContext";
import { useUserStore } from "@/stores/userStore";
import { StudentExam } from "@/app/(protected)/classrooms/_components/ExamWorkspace";
import ExamMonitorDashboard from "@/app/(protected)/classrooms/_components/ExamMonitorDashboard";
import ClassroomExamPanel from "@/app/(protected)/classrooms/_components/ClassroomExamPanel";
import ClassroomPage from "@/app/(protected)/classrooms/[id]/page";
loader.config({ paths: { vs: "/monaco/vs" } });
const data = window.__fixture;
useUserStore.setState({ user: data.user });
localStorage.setItem("user-storage", JSON.stringify({ state: { user: data.user }, version: 0 }));
const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
function App() {
  const [snapshot, setSnapshot] = React.useState(data.snapshot);
  React.useEffect(() => { const timer = setInterval(() => fetch(`/test/snapshot?${data.student ? "student=1&" : ""}${data.lifecycle ? "lifecycle=1" : ""}`).then(r => r.json()).then(value => { setSnapshot(value); if(data.lifecycle) void queryClient.invalidateQueries({queryKey:["classroom-exam",data.id]}); }), 1000); return () => clearInterval(timer); }, []);
  return <QueryClientProvider client={queryClient}><SocketProvider userId={data.user.id} token={data.user.token}>{data.shell ? <ClassroomPage/> : <main className={(data.student ? "flex h-dvh min-h-0 flex-col " : "min-h-screen ") + "dark bg-[#17191c] p-3 text-white sm:p-6 [&_button[data-variant=default]]:!bg-emerald-400 [&_button[data-variant=default]]:!text-slate-950 [&_button[data-variant=outline]]:!text-gray-100 [&_button[data-variant=outline]]:!bg-slate-800"}>{data.lifecycle ? <ClassroomExamPanel id={data.id} userId={data.user.id} language="JavaScript" onChange={()=>void queryClient.invalidateQueries()}/> : data.student ? <StudentExam id={data.id} userId={data.user.id} snapshot={snapshot}/> : <ExamMonitorDashboard id={data.id} snapshot={snapshot}/>}</main>}</SocketProvider></QueryClientProvider>;
}
createRoot(document.getElementById("root")).render(<App/>);
