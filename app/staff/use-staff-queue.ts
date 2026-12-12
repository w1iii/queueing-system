"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { watchQueueChanges } from "@/app/lib/queue-realtime";
import { getBrowserSupabase } from "@/app/lib/supabase";
import { StaffRequestError, staffRequest } from "./staff-session";
import type { StaffQueueSnapshot } from "./staff-queue-types";

async function accessToken() {
  const { data, error } = await getBrowserSupabase().auth.getSession();
  if (error) throw error;
  if (!data.session) throw new StaffRequestError(401);
  return data.session.access_token;
}

const refreshInterval = 10_000;

export function useStaffQueue(path: string) {
  const router = useRouter();
  const [data, setData] = useState<StaffQueueSnapshot | null>(null);
  const [error, setError] = useState<string | null>(null);
  const refreshRef = useRef<(() => Promise<void>) | null>(null);

  useEffect(() => {
    const lifetime = new AbortController();
    let request: AbortController | undefined;
    let unsubscribe: (() => void) | undefined;
    let serviceId: number | undefined;
    let refreshQueued = false;

    function signedOut() {
      lifetime.abort();
      request?.abort();
      setData(null);
      setError(null);
      router.replace("/staff/login");
    }

    async function load(force = false) {
      if (lifetime.signal.aborted || (request && !force)) return;
      request?.abort();
      const controller = new AbortController();
      request = controller;

      try {
        if (!unsubscribe) {
          const { data: { subscription } } = getBrowserSupabase().auth.onAuthStateChange((event) => {
            if (event === "SIGNED_OUT") signedOut();
          });
          unsubscribe = () => subscription.unsubscribe();
        }
        const token = await accessToken();
        const snapshot = await staffRequest<StaffQueueSnapshot>(path, token, { signal: controller.signal });
        if (!controller.signal.aborted) {
          serviceId = snapshot.adminControls ? undefined : snapshot.office?.id;
          setData(snapshot);
          setError(null);
        }
      } catch (cause) {
        if (controller.signal.aborted) return;
        if (cause instanceof StaffRequestError && cause.status === 401) {
          signedOut();
          return;
        }
        if (cause instanceof StaffRequestError && [400, 403, 404].includes(cause.status)) {
          setData(null);
          setError(cause.status === 403
            ? (path.startsWith("/api/staff/windows/")
              ? "This window isn’t assigned to you. Open your window from the dashboard."
              : "You don’t have access to this queue.")
            : cause.message);
        } else {
          setError("Couldn’t refresh the queue. Try again.");
        }
      } finally {
        if (request === controller) {
          request = undefined;
          if (refreshQueued) {
            refreshQueued = false;
            refreshVisible();
          }
        }
      }
    }

    function refreshVisible() {
      if (document.visibilityState === "visible") void load();
    }

    refreshRef.current = () => load(true);
    void load();
    const stopRealtime = watchQueueChanges(() => {
      if (document.visibilityState !== "visible") return;
      if (request) refreshQueued = true;
      else refreshVisible();
    }, (changed) => serviceId === undefined || changed === serviceId);
    const timer = window.setInterval(refreshVisible, refreshInterval);
    document.addEventListener("visibilitychange", refreshVisible);
    window.addEventListener("focus", refreshVisible);
    window.addEventListener("online", refreshVisible);

    return () => {
      lifetime.abort();
      request?.abort();
      unsubscribe?.();
      stopRealtime();
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", refreshVisible);
      window.removeEventListener("focus", refreshVisible);
      window.removeEventListener("online", refreshVisible);
      refreshRef.current = null;
    };
  }, [path, router]);

  const refresh = useCallback(() => refreshRef.current?.() ?? Promise.resolve(), []);
  return { data, error, refresh };
}

export function useWindowCommand(refresh: () => Promise<void>) {
  const [pending, setPending] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const running = useRef(false);

  async function run(
    key: string,
    path: string,
    method: "POST" | "PATCH",
    body: object,
    options: { message?: string; failure?: string; navigate?: () => void } = {},
  ) {
    if (running.current) return;
    running.current = true;
    setPending(key);
    setError(null);
    setMessage(null);
    let saved = false;
    try {
      await staffRequest<void>(path, await accessToken(), { method, body });
      saved = true;
    } catch (cause) {
      setError(cause instanceof StaffRequestError && ![401, 500].includes(cause.status)
        ? cause.message : options.failure ?? "Couldn’t update the window. Try again.");
    } finally {
      if (saved && options.navigate) {
        options.navigate();
      } else {
        await refresh();
        if (saved) setMessage(options.message ?? null);
      }
      running.current = false;
      setPending(null);
    }
    return saved;
  }

  return { pending, error, message, run };
}
