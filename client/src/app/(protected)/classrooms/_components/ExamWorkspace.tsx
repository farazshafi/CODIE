"use client";
import { ExamSnapshot } from "@/apis/classroomExamApi";
import ExamMonitorDashboard from "./ExamMonitorDashboard";
export { default as StudentExam } from "./StudentExamWorkspace";
export function ExamMonitor({id,snapshot}:{id:string;snapshot:ExamSnapshot}) { return <ExamMonitorDashboard id={id} snapshot={snapshot}/>; }
