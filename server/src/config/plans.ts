export const PLAN_DEFAULTS = [
    ['Free', 0, 3, 2, 5, 3, 30, 5, 30],
    ['Pro', 499, 15, 10, 20, 20, 120, 50, 150],
    ['Team', 999, 50, 25, 50, 50, 240, 150, 500],
    ['Enterprise', 1999, 200, 100, 100, 100, 360, 500, 2000],
].map(([name, price, maxProjects, maxCollaborators, studentsPerClassroom, classroomsPerMonth, classroomDurationMinutes, aiGenerationsPerMonth, codeExecutionsPerDay]) => ({
    name: String(name), pricePerMonth: Number(price), maxProjects: Number(maxProjects), maxCollaborators: Number(maxCollaborators),
    studentsPerClassroom: Number(studentsPerClassroom), classroomsPerMonth: Number(classroomsPerMonth), classroomDurationMinutes: Number(classroomDurationMinutes), aiGenerationsPerMonth: Number(aiGenerationsPerMonth),
    chatSupport: { text: true, voice: true }, aiFeature: { codeExplanation: name !== 'Free' }, limits: { codeExecutionsPerDay: Number(codeExecutionsPerDay) }, isVisible: true,
}));
