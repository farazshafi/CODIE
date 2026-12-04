import API from "@/lib/axiosInstance";

export async function getChatMessagesApi(roomId: string) {
    const { data } = await API.get("/message/" + encodeURIComponent(roomId));
    return data;
}
