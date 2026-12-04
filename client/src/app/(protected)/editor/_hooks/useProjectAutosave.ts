import { useEffect, useMemo, type RefObject } from "react";
import debounce from "lodash.debounce";
import { registerProjectFlush } from "./projectEditFlush";
import { toast } from "sonner";
import { saveCodeApi } from "@/apis/projectApi";

export function useProjectAutosave(projectId: string, editable: RefObject<boolean>, collaborative: RefObject<boolean>) {
  const save = useMemo(() => {
    let queue = Promise.resolve();
    const debounced = debounce((code: string) => {
      queue = queue.catch(() => undefined).then(async () => {
        if (!editable.current || collaborative.current) return;
        try { await saveCodeApi({ projectId, code }); }
        catch (error) {
          toast.error("Could not save your code. Keep a copy before leaving.", { id: "project-autosave" });
          throw error;
        }
      });
      void queue.catch(() => undefined);
      return queue;
    }, 650, { maxWait: 2400 });
    return Object.assign(debounced, { drain: () => debounced.flush() ?? queue });
  }, [projectId, editable, collaborative]);

  useEffect(() => {
    const unregister = registerProjectFlush(projectId, async () => { await save.drain(); });
    return () => { unregister(); void save.flush(); save.cancel(); };
  }, [projectId, save]);
  return save;
}
