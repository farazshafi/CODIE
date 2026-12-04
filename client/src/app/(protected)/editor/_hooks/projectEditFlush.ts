const handlers = new Map<string, Set<() => Promise<void>>>();

export function registerProjectFlush(id: string, flush: () => Promise<void>) {
    const project = handlers.get(id) ?? new Set();
    project.add(flush);
    handlers.set(id, project);
    return () => {
        project.delete(flush);
        if (!project.size) handlers.delete(id);
    };
}

export async function flushProjectEdits(id: string) {
    await Promise.all([...(handlers.get(id) ?? [])].map(flush => flush()));
}
