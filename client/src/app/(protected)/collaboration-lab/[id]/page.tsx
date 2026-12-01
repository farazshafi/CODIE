"use client";

import { useParams } from "next/navigation";
import YjsCollaborationLab from "./YjsCollaborationLab";

export default function CollaborationLabPage() {
    const params = useParams<{ id: string }>();
    return <YjsCollaborationLab projectId={params.id} />;
}
