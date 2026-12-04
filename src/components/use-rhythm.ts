"use client";
import { apiFetch } from "@/lib/offline";

import { useState, useCallback, useEffect, useRef } from "react";
import type { RhythmData } from "./task-composer";
type Reload = () => Promise<void>;

// A mutation already refreshes its own view before releasing the controls.
// Notify other views without repeating the exact same request.
export function shouldRefreshAfterSave(event: Event | undefined, reload: Reload) {
  return (event as CustomEvent<Reload> | undefined)?.detail !== reload;
}
function announceSaved(reload: Reload) {
  window.dispatchEvent(new CustomEvent<Reload>("samgad:saved", {detail: reload}));
}

export function useRhythm(month: string, active = true) {
  const [data, setData] = useState<RhythmData | null>(null),
    [error, setError] = useState("");
  const sequence = useRef(0);
  const initialLoad = useRef<Reload | null>(null);
  const load = useCallback(async () => {
    const seq = ++sequence.current;
    try {
      const r = await apiFetch(`/api/rhythm?month=${encodeURIComponent(month)}`, {
        cache: "no-store"
      });
      const j = await r.json();
      if (!r.ok) throw Error(j.error || "המידע אינו זמין");
      if (seq === sequence.current) {
        setData(j);
        setError("");
      }
    } catch (e) {
      if (seq === sequence.current) setError(e instanceof Error ? e.message : "שגיאה בטעינה");
    }
  }, [month]);
  useEffect(() => () => { sequence.current++; }, [load]);
  useEffect(() => {
    // Even a closed quick-add panel warms the offline snapshot once; it does
    // not compete for each save until someone opens the panel.
    const first = initialLoad.current !== load;
    initialLoad.current = load;
    if (active || first) void load();
    if (!active) return;
    const refresh = (event?: Event) => { if (shouldRefreshAfterSave(event, load)) void load(); };
    window.addEventListener("samgad:saved", refresh);
    const visibleRefresh=()=>{if(document.visibilityState==="visible")refresh();};
    const timer=setInterval(visibleRefresh,60000);
    document.addEventListener("visibilitychange",visibleRefresh);
    return () => {
      clearInterval(timer);
      document.removeEventListener("visibilitychange",visibleRefresh);
      window.removeEventListener("samgad:saved", refresh);
    };
  }, [active, load]);
  return {
    data,
    error,
    setError,
    load
  };
}
export const currentMonth = () => new Intl.DateTimeFormat("en-CA", {
  timeZone: "Asia/Jerusalem",
  year: "numeric",
  month: "2-digit"
}).format(new Date());
export function useTaskMutations(reload: Reload) {
  const [busy, setBusy] = useState(false),
    [error, setError] = useState(""),
    [undo, setUndo] = useState<string[]>([]),
    [notice, setNotice] = useState("");
  const requests = useRef(new Map<string, string>());
  async function request(url: string, method: string, body: Record<string, unknown>) {
    const key = url + JSON.stringify(body);
    if (method === "POST" && !requests.current.has(key)) requests.current.set(key, crypto.randomUUID());
    const r = await apiFetch(url, {
      method,
      headers: {
        "Content-Type": "application/json"
      },
      body: JSON.stringify(method === "POST" && !url.endsWith("/undo") ? {
        ...body,
        clientRequestId: requests.current.get(key)
      } : body)
    });
    const j = await r.json();
    if (!r.ok) throw Error(j.error || "השינוי לא נשמר");
    requests.current.delete(key);
    const queued = r.headers.get("X-Samgad-Queued") === "1" || j.queued === true;
    const token = !queued && (j.undoToken || j.item?.undoToken || j.occurrence?.undoToken || j.task?.undoToken);
    return {queued, token: typeof token === "string" ? token : undefined};
  }
  async function run(operations: {
    url: string;
    method: string;
    body: Record<string, unknown>;
  }[]) {
    setBusy(true);
    setError("");
    setNotice("");
    const tokens: string[] = [];
    let confirmed = 0;
    let queued = 0;
    const localStatus = () => queued === 1
      ? "נשמר במכשיר ונוסף לתור הסנכרון"
      : `${queued} שינויים נוספו לתור הסנכרון במכשיר`;
    try {
      for (const op of operations) {
        const result = await request(op.url, op.method, op.body);
        if (result.token) tokens.push(result.token);
        if (result.queued) queued++;
        else confirmed++;
      }
      if (queued) setNotice([confirmed ? `${confirmed} נשמרו בשרת` : "", localStatus()].filter(Boolean).join(" · "));
      else setNotice(confirmed > 1 ? `${confirmed} פעולות נשמרו` : "השינוי נשמר");
      return true;
    } catch (e) {
      setError([e instanceof Error ? e.message : "השינוי לא נשמר", confirmed ? `${confirmed} נשמרו בשרת לפני השגיאה` : "", queued ? localStatus() : ""].filter(Boolean).join(" · "));
      return false;
    } finally {
      setUndo(tokens);
      await reload();
      announceSaved(reload);
      setBusy(false);
    }
  }
  async function cancel() {
    setBusy(true);
    setError("");
    let restored = 0;
    try {
      for (const token of [...undo].reverse()) {
        await request("/api/rhythm/undo", "POST", {
          token
        });
        restored++;
      }
      setUndo([]);
      setNotice("הפעולה בוטלה");
    } catch (e) {
      setUndo(undo.slice(0, undo.length - restored));
      setError(e instanceof Error ? e.message : "לא ניתן לבטל");
    } finally {
      await reload();
      announceSaved(reload);
      setBusy(false);
    }
  }
  useEffect(() => {
    if (!undo.length) return;
    const timer = setTimeout(() => setUndo([]), 55_000);
    return () => clearTimeout(timer);
  }, [undo]);
  return {
    busy,
    error,
    notice,
    undo,
    run,
    cancel
  };
}
