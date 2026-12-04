import { create } from "zustand";


interface useState {
    roomId: string | null;
    projectId: string | null;
    userRole: "owner" | "editor" | "viewer" | null;
    ownerId: string | null;
    isContributionEnabled: boolean;
    collaborationEnabled: boolean;
    collaborationPaused: boolean;
    setCollaborationMode: (enabled: boolean, paused: boolean) => void;
    setRoomId: (roomId: string | null) => void;
    setProjectId: (projectId: string | null) => void;
    setUserRole: (role: "owner" | "editor" | "viewer" | null) => void;
    setOwnerId: (ownerId: string | null) => void,
    setContributionEnabled: (value: boolean) => void
}

export const useEditorStore = create<useState>((set) => ({
            collaborationEnabled: false,
            collaborationPaused: false,
            setCollaborationMode: (collaborationEnabled, collaborationPaused) => set({ collaborationEnabled, collaborationPaused }),
            roomId: null,
            projectId: null,
            userRole: null,
            ownerId: null,
            isContributionEnabled: false,
            setRoomId: (roomId) => set({ roomId }),
            setProjectId: (projectId) => set({ projectId }),
            setUserRole: (userRole) => set({ userRole }),
            setOwnerId: (ownerId) => set({ ownerId }),
            setContributionEnabled: (value) => set({ isContributionEnabled: value })
}));
