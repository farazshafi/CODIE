import React from "react";
import { createRoot } from "react-dom/client";
import {QueryClient,QueryClientProvider} from "@tanstack/react-query";
import {loader} from "@monaco-editor/react";
import {SocketProvider} from "@/context/SocketContext";
import {useUserStore} from "@/stores/userStore";
import {StudentExam} from "@/app/(protected)/classrooms/_components/ExamWorkspace";
import ExamMonitorDashboard from "@/app/(protected)/classrooms/_components/ExamMonitorDashboard";
loader.config({paths:{vs:"/monaco/vs"}});
const data=window.__fixture;
localStorage.setItem("user-storage",JSON.stringify({state:{user:data.user},version:0}));
useUserStore.setState({user:data.user});
function App(){
 const [snapshot,setSnapshot]=React.useState(data.snapshot);
 React.useEffect(()=>{const timer=setInterval(()=>fetch("/test/snapshot").then(r=>r.json()).then(setSnapshot).catch(()=>{}),1000);return()=>clearInterval(timer);},[]);
 return <QueryClientProvider client={new QueryClient({defaultOptions:{queries:{retry:false}}})}><SocketProvider userId={data.user.id} token={data.user.token}><div className="dark min-h-screen bg-[#17191c] p-6 text-white">{data.student?<StudentExam id={data.id} userId={data.user.id} snapshot={snapshot}/>:<ExamMonitorDashboard id={data.id} snapshot={snapshot}/>}</div></SocketProvider></QueryClientProvider>;
}
createRoot(document.getElementById("root")).render(<App/>);
