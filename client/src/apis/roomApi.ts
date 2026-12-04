import API from "@/lib/axiosInstance"
const API_BASE_URL = "/room"

export const ensureProjectRoomApi = async (projectId: string) => {
    const response = await API.post(`${API_BASE_URL}/create_room`, { projectId })
    return response.data
}

export const getRoomByProjectIdApi = async (projectId: string) => {
    if (!projectId || projectId === "undefined") {
        return { data: null };
    }
    const response = await API.get(`${API_BASE_URL}/get_room/${projectId}`)
    return response.data
}

export const getContributersApi = async (projectId: string) => {
    if (!projectId || projectId === "undefined") {
        return { data: [] };
    }
    const response = await API.get(`${API_BASE_URL}/get_contributers/${projectId}`)
    return response.data
}

export const updateCollabratorRoleApi = async (data: { roomId: string, userId: string, role: "viewer" | "editor" }) => {
    const response = await API.post(`${API_BASE_URL}/update_role`, data)
    return response.data
}

export const checkIsEligibleToEditApi = async (data: { roomId: string }) => {
    const response = await API.post(`${API_BASE_URL}/ceck_permission_to_edit`, data)
    return response.data
}

export const removeFromProjectApi = async (data: { projectId: string, userId: string }) => {
    const response = await API.put(`${API_BASE_URL}/remove_from_project`, data)
    return response.data
}

export const getAllContributersForUserApi = async () => {
    const response = await API.get(`${API_BASE_URL}/get_all_contributers`)
    return response.data
}

export const getContributedProjectsGraphData = async (userId: string) => {
    const response = await API.get(`${API_BASE_URL}/contributed_Projects_graph/${userId}`)
    return response.data
}

export const getRecentContributionProjectsApi = async (userId: string) => {
    const response = await API.get(`${API_BASE_URL}/recent_contributed_projects/${userId}`)
    return response.data
}
