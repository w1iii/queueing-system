"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { watchQueueChanges } from "@/app/lib/queue-realtime";
import type { GuestTicket, OfficeSlug, PublicOffice, QueueNoticeRecord } from "@/app/lib/student-queue-types";

class StudentRequestError extends Error {
  constructor(readonly status: number, message: string) {
    super(message);
  }
}

async function request<T>(path: string, options?: RequestInit): Promise<T> {
  let response: Response;
  try {
    response = await fetch(path, { cache: "no-store", ...options });
  } catch (error) {
    if (options?.signal?.aborted) throw error;
    throw new Error("Couldn’t connect. Check your connection and try again.");
  }

  if (!response.ok) {
    const body = await response.json().catch(() => null);
    throw new StudentRequestError(response.status,
      response.status < 500 && typeof body?.message === "string"
        ? body.message
        : "Queue service is temporarily unavailable. Try again.");
  }
  return response.status === 204 ? undefined as T : response.json();
}

function post<T>(path: string, body: object) {
  return request<T>(path, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
}

export function retryToken() {
  // getRandomValues also works when testing from a phone on a local HTTP network.
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  bytes[6] = (bytes[6] & 0x0f) | 0x40;
  bytes[8] = (bytes[8] & 0x3f) | 0x80;
  const hex = Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("");
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

export async function joinGuestQueue(office: OfficeSlug, label: string, token: string) {
  // Establish the cookie before writing a ticket, so a lost POST response can be retried.
  const startSession = () => post<void>("/api/guest/session", {});
  if (navigator.locks) await navigator.locks.request("campus-queue-guest-session", startSession);
  else await startSession();
  return post<GuestTicket>("/api/guest/tickets", { office, label, token });
}

type Snapshot<T> = { data: T | null; error: string | null; missing?: boolean };
type GuestRead = GuestTicket | GuestTicket[];

export function useStudentQueue(ticketPath?: string) {
  const [offices, setOffices] = useState<Snapshot<PublicOffice[]>>({ data: null, error: null });
  const [notices, setNotices] = useState<Snapshot<QueueNoticeRecord[]>>({ data: null, error: null });
  const [tickets, setTickets] = useState<Snapshot<GuestRead>>({ data: null, error: null });
  const [refreshing, setRefreshing] = useState(false);
  const refreshRef = useRef<(() => void) | null>(null);
  const refresh = useCallback(() => refreshRef.current?.(), []);

  useEffect(() => {
    let running: AbortController | undefined;
    let disposed = false;
    let queued = false;

    async function load(force = false) {
      if (disposed || (running && !force)) return;
      running?.abort();
      const controller = new AbortController();
      running = controller;
      if (force) setRefreshing(true);

      async function read<T>(url: string, set: (update: (previous: Snapshot<T>) => Snapshot<T>) => void) {
        try {
          const data = await request<T>(url, { signal: controller.signal });
          if (!controller.signal.aborted) set(() => ({ data, error: null }));
        } catch (error) {
          if (controller.signal.aborted) return;
          const missing = error instanceof StudentRequestError && [400, 404].includes(error.status);
          set((previous) => ({
            data: missing ? null : previous.data,
            error: error instanceof Error ? error.message : "Couldn’t refresh the queue. Try again.",
            missing,
          }));
        }
      }
      await Promise.all([
        read("/api/queue/offices", setOffices),
        read("/api/queue/notices", setNotices),
        ticketPath ? read(ticketPath, setTickets) : null,
      ]);

      if (running === controller) {
        running = undefined;
        if (disposed) return;
        setRefreshing(false);
        if (queued) {
          queued = false;
          refreshVisible();
        }
      }
    }

    function refreshVisible() {
      if (document.visibilityState === "visible") void load();
    }

    refreshRef.current = () => void load(true);
    void load();
    const stopRealtime = watchQueueChanges(() => {
      if (document.visibilityState !== "visible") return;
      if (running) queued = true;
      else refreshVisible();
    });
    const interval = window.setInterval(refreshVisible, 10_000);
    document.addEventListener("visibilitychange", refreshVisible);
    window.addEventListener("focus", refreshVisible);
    window.addEventListener("online", refreshVisible);
    return () => {
      disposed = true;
      running?.abort();
      stopRealtime();
      window.clearInterval(interval);
      document.removeEventListener("visibilitychange", refreshVisible);
      window.removeEventListener("focus", refreshVisible);
      window.removeEventListener("online", refreshVisible);
      refreshRef.current = null;
    };
  }, [ticketPath]);

  return { offices, notices: notices.data ?? [], tickets, refreshing, refresh };
}
