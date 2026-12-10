"use client";

import { getBrowserSupabase } from "./supabase";

let sequence = 0;

export function watchQueueChanges(refresh: () => void, matches?: (serviceId: number) => boolean) {
  try {
    const db = getBrowserSupabase();
    let timer: number | undefined;
    let stopped = false;
    function schedule() {
      if (stopped || timer !== undefined) return;
      timer = window.setTimeout(() => {
        timer = undefined;
        refresh();
      }, 150);
    }

    const channel = db.channel(`queue-revisions:${++sequence}`)
      .on("postgres_changes", { event: "*", schema: "public", table: "queue_revisions" }, (change) => {
        const row = change.eventType === "DELETE" ? change.old : change.new;
        const id = row.service_id;
        if (!matches || typeof id !== "number" || matches(id)) schedule();
      })
      .subscribe((status) => {
        // Catch changes between the initial fetch and subscribe, and on reconnect.
        if (status === "SUBSCRIBED") schedule();
      });

    return () => {
      stopped = true;
      window.clearTimeout(timer);
      void db.removeChannel(channel);
    };
  } catch {
    // Clients can still use polling and manual refresh when Realtime is unavailable.
    return () => {};
  }
}
