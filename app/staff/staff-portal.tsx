"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { getBrowserSupabase } from "@/app/lib/supabase";
import { getStaffProfile, staffRequest, StaffRequestError, type StaffProfile } from "./staff-session";
import styles from "./staff.module.css";

type Office = { id: number; name: string };
type Ticket = { number: number; student_id: string };
type PortalState =
  | { status: "loading" }
  | { status: "error"; message: string }
  | { status: "ready"; profile: StaffProfile; offices: Office[] };
type QueueState =
  | { status: "loading" }
  | { status: "error"; message: string }
  | { status: "ready"; tickets: Ticket[] };

const actionClass = "rounded-full border border-(--staff-primary) px-4 py-2 text-sm font-semibold text-(--staff-primary) hover:bg-(--staff-field) focus-visible:outline-2 focus-visible:outline-offset-2 disabled:opacity-60";

function WaitingList({ officeId }: { officeId: number }) {
  const router = useRouter();
  const [queue, setQueue] = useState<QueueState>({ status: "loading" });
  const [refresh, setRefresh] = useState(0);

  useEffect(() => {
    const controller = new AbortController();

    async function load() {
      try {
        const { data, error } = await getBrowserSupabase().auth.getSession();
        if (error) throw error;
        if (!data.session) throw new StaffRequestError(401);
        if (controller.signal.aborted) return;

        const tickets = await staffRequest<Ticket[]>(
          `/api/staff/queue?serviceId=${officeId}`,
          data.session.access_token,
          controller.signal,
        );
        if (!controller.signal.aborted) setQueue({ status: "ready", tickets });
      } catch (error) {
        if (controller.signal.aborted) return;
        if (error instanceof StaffRequestError && error.status === 401) {
          setQueue({ status: "loading" });
          router.replace("/staff/login");
          return;
        }
        const message = error instanceof StaffRequestError && error.status === 403
          ? "You no longer have access to this queue."
          : "Couldn’t load the waiting list. Try refreshing.";
        setQueue({ status: "error", message });
      }
    }

    void load();
    return () => controller.abort();
  }, [officeId, refresh, router]);

  return (
    <section aria-labelledby="staff-waiting-title" className="rounded-2xl border border-(--staff-outline) bg-white p-6">
      <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
        <h2 id="staff-waiting-title" className={`${styles.heading} text-xl font-semibold`}>Waiting list</h2>
        <button
          type="button"
          disabled={queue.status === "loading"}
          onClick={() => {
            setQueue({ status: "loading" });
            setRefresh((value) => value + 1);
          }}
          className={actionClass}
        >
          Refresh queue
        </button>
      </div>
      {queue.status === "loading" && <p role="status">Loading the waiting list…</p>}
      {queue.status === "error" && <p role="alert" className="text-(--staff-error)">{queue.message}</p>}
      {queue.status === "ready" && (
        queue.tickets.length === 0 ? <p className="text-(--staff-muted)">No students are waiting.</p> : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead className="border-b border-(--staff-outline) text-(--staff-muted)">
                <tr><th scope="col" className="py-2 pr-4">Ticket</th><th scope="col" className="py-2">Student ID</th></tr>
              </thead>
              <tbody className="divide-y divide-(--staff-outline)">
                {queue.tickets.map((ticket) => (
                  <tr key={ticket.number}>
                    <td className="py-2 pr-4 font-semibold">#{ticket.number}</td>
                    <td className="py-2">{ticket.student_id}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )
      )}
    </section>
  );
}

export default function StaffPortal() {
  const router = useRouter();
  const [portal, setPortal] = useState<PortalState>({ status: "loading" });
  const [refresh, setRefresh] = useState(0);
  const [selectedOffice, setSelectedOffice] = useState<number | null>(null);
  const [signingOut, setSigningOut] = useState(false);
  const [signOutError, setSignOutError] = useState(false);

  useEffect(() => {
    const controller = new AbortController();
    let unsubscribe: (() => void) | undefined;

    async function load() {
      try {
        const supabase = getBrowserSupabase();
        const { data: { subscription } } = supabase.auth.onAuthStateChange((event) => {
          if (event === "SIGNED_OUT") {
            controller.abort();
            setPortal({ status: "loading" });
            router.replace("/staff/login");
          }
        });
        unsubscribe = () => subscription.unsubscribe();

        const { data, error } = await supabase.auth.getSession();
        if (error) throw error;
        if (!data.session) throw new StaffRequestError(401);
        if (controller.signal.aborted) return;
        const profile = await getStaffProfile(data.session.access_token, controller.signal);

        let offices: Office[] = [];
        if (profile.role === "admin") {
          const result = await supabase
            .from("services")
            .select("id,name")
            .order("name")
            .abortSignal(controller.signal);
          if (result.error) throw result.error;
          offices = result.data ?? [];
        }

        if (!controller.signal.aborted) setPortal({ status: "ready", profile, offices });
      } catch (error) {
        if (controller.signal.aborted) return;
        if (error instanceof StaffRequestError && error.status === 401) {
          router.replace("/staff/login");
          return;
        }
        const message = error instanceof StaffRequestError && error.status === 403
          ? "This account doesn’t have staff portal access."
          : "Couldn’t verify staff access. Try again.";
        setPortal({ status: "error", message });
      }
    }

    void load();
    return () => {
      controller.abort();
      unsubscribe?.();
    };
  }, [refresh, router]);

  async function signOut() {
    setSigningOut(true);
    setSignOutError(false);
    try {
      const { error } = await getBrowserSupabase().auth.signOut({ scope: "local" });
      if (error) throw error;
      setPortal({ status: "loading" });
      router.replace("/staff/login");
    } catch {
      setSignOutError(true);
      setSigningOut(false);
    }
  }

  const profile = portal.status === "ready" ? portal.profile : null;
  const officeId = profile?.role === "admin" ? selectedOffice : profile?.serviceId ?? null;

  return (
    <main className="mx-auto flex w-full max-w-3xl flex-col gap-6 px-6 py-8 sm:py-12">
      <header className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <p className="text-[11px]/4 font-semibold tracking-[0.75px] text-(--staff-primary) uppercase">
            Campus Queue · Staff Portal
          </p>
          <h1 className={`${styles.heading} mt-1 text-[28px]/[34px] font-semibold`}>
            {profile?.role === "staff" ? profile.serviceName ?? "Office queue" : "Staff Queue"}
          </h1>
        </div>
        {portal.status !== "loading" && (
          <button type="button" className={actionClass} onClick={signOut} disabled={signingOut}>
            {signingOut ? "Signing out…" : "Sign out"}
          </button>
        )}
      </header>
      {signOutError && <p role="alert" className="text-(--staff-error)">Couldn’t sign out. Try again.</p>}
      {portal.status === "loading" && <p role="status">Checking staff access…</p>}
      {portal.status === "error" && (
        <div className="flex items-start gap-4">
          <p role="alert" className="py-2 text-(--staff-error)">{portal.message}</p>
          <button
            type="button"
            className={actionClass}
            onClick={() => {
              setPortal({ status: "loading" });
              setRefresh((value) => value + 1);
            }}
          >
            Retry
          </button>
        </div>
      )}
      {portal.status === "ready" && !signingOut && (
        <>
          {profile?.role === "admin" && (
            <div className="flex flex-col items-start gap-2">
              <label htmlFor="staff-office" className="text-sm font-semibold">Office</label>
              <select
                id="staff-office"
                value={selectedOffice ?? ""}
                onChange={(event) => setSelectedOffice(event.target.value ? Number(event.target.value) : null)}
                className="max-w-full rounded-xl border border-(--staff-outline) bg-white px-4 py-2"
              >
                <option value="">Choose an office</option>
                {portal.offices.map((office) => <option key={office.id} value={office.id}>{office.name}</option>)}
              </select>
            </div>
          )}
          {officeId !== null && <WaitingList key={officeId} officeId={officeId} />}
        </>
      )}
    </main>
  );
}
