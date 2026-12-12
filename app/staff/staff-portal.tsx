"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { getBrowserSupabase } from "@/app/lib/supabase";
import AdminQueuePanel from "./admin-queue-panel";
import type { StaffWindow } from "./staff-queue-types";
import { primaryButton, QueueError, secondaryButton, smallLabel, StaffIcon, ticketNumber } from "./staff-queue-ui";
import styles from "./staff.module.css";
import { useStaffQueue, useWindowCommand } from "./use-staff-queue";

type WindowCommand = "occupy" | "release" | "take-over";

function WindowCard({ window, officeOpen, displayName, actionsDisabled, pending, canTakeOver, onCommand }: {
  window: StaffWindow;
  officeOpen: boolean;
  displayName: string | null;
  actionsDisabled: boolean;
  pending: string | null;
  canTakeOver: boolean;
  onCommand: (id: string, action: WindowCommand) => void;
}) {
  const paused = window.occupied && window.status === "closed";
  const status = paused ? "Paused" : window.occupied ? "Occupied"
    : window.status === "busy" ? "Needs staff" : officeOpen ? "Available" : "Closed";
  const manager = window.manager ?? (window.isMine ? displayName : null)
    ?? (window.occupied ? "Not recorded" : "Unassigned");

  return (
    <article className={`${styles.ticket} ${window.occupied ? "border-2 border-(--staff-primary)" : `${styles.idleTicket} border border-(--staff-outline)`} relative flex h-full min-w-0 flex-col justify-between gap-6 rounded-2xl bg-white px-6 py-8`}>
      <header className="flex items-center justify-between gap-2">
        <h2 className="text-base font-semibold">Window {window.number}</h2>
        <span className={`${smallLabel} inline-flex items-center gap-1 rounded-full px-2 py-1 ${status === "Occupied" ? "bg-(--staff-highlight) text-(--staff-primary)" : "bg-(--staff-container) text-(--staff-muted)"}`}>
          {status === "Occupied" && <span aria-hidden="true" className="size-2 rounded-full bg-(--staff-primary)" />}
          {status}
        </span>
      </header>

      <div className="flex flex-col gap-1 py-2">
        <span className={`${smallLabel} text-(--staff-muted) uppercase`}>Now Serving</span>
        <p className={`${styles.heading} text-[32px]/9 font-bold tracking-[-0.75px] tabular-nums ${!window.ticket ? "text-(--staff-muted)" : ""}`}>
          {window.ticket ? ticketNumber(window.ticket.number) : "—"}
        </p>
        <p className={`${window.ticket ? styles.mono : ""} text-sm/5 wrap-break-word text-(--staff-muted)`}>
          {window.ticket
            ? (window.ticket.studentId !== null ? `ID ${window.ticket.studentId}` : `Guest: ${window.ticket.guestLabel ?? "Unverified"}`)
            : paused ? "Window paused" : window.occupied ? "No active ticket" : officeOpen ? "Ready for staff assignment" : "Office closed"}
        </p>
      </div>

      <footer className="flex flex-wrap items-start justify-between gap-2 border-t border-dashed border-(--staff-outline) pt-4">
        <div className="flex min-w-0 flex-col">
          <span className={`${smallLabel} text-(--staff-muted) uppercase`}>Manager</span>
          <span className={`wrap-break-word font-semibold ${window.occupied ? "" : "text-(--staff-muted)"}`}>{manager}</span>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {window.isMine && (
            <Link href={`/staff/windows/${window.id}`} aria-label={`Console for Window ${window.number}`} className={`${smallLabel} inline-flex items-center gap-1 rounded text-(--staff-primary) hover:underline focus-visible:outline-2 focus-visible:outline-offset-2`}>
              Console <StaffIcon name="forward" />
            </Link>
          )}
          {window.isMine && (
            <button type="button" aria-label={`Release Window ${window.number}`} className={`${secondaryButton} ${smallLabel} px-3 py-1`} disabled={actionsDisabled || !!window.ticket} title={window.ticket ? "Finish or skip the active ticket before releasing." : undefined} onClick={() => onCommand(window.id, "release")}>
              {pending === `${window.id}:release` ? "Releasing…" : "Release"}
            </button>
          )}
          {window.canOccupy && (
            <button type="button" aria-label={`Occupy Window ${window.number}`} className={`${primaryButton} ${smallLabel} py-1`} disabled={actionsDisabled} onClick={() => onCommand(window.id, "occupy")}>
              {pending === `${window.id}:occupy` ? "Occupying…" : "Occupy"}
            </button>
          )}
          {canTakeOver && (
            <button type="button" aria-label={`Take over Window ${window.number}`} className={`${secondaryButton} ${smallLabel} px-3 py-1`} disabled={actionsDisabled}
              onClick={() => {
                if (globalThis.confirm(`Take over Window ${window.number}? The current ticket stays assigned, and the previous window owner loses control.`)) {
                  onCommand(window.id, "take-over");
                }
              }}>
              {pending === `${window.id}:take-over` ? "Taking over…" : "Take over"}
            </button>
          )}
        </div>
      </footer>
    </article>
  );
}

export default function StaffPortal({ officeId }: { officeId: string | null }) {
  const router = useRouter();
  const path = `/api/staff/dashboard${officeId ? `?serviceId=${encodeURIComponent(officeId)}` : ""}`;
  const { data, error, refresh } = useStaffQueue(path);
  const command = useWindowCommand(refresh);
  const [signingOut, setSigningOut] = useState(false);
  const [signOutError, setSignOutError] = useState(false);
  const office = data?.office;
  const occupied = office?.windows.filter((window) => window.occupied).length ?? 0;
  const serving = office?.windows.filter((window) => window.ticket !== null).length ?? 0;
  const activeWindowId = data?.activeWindowId;
  const activeWindowShown = office?.windows.some((window) => window.id === activeWindowId);

  async function signOut() {
    setSigningOut(true);
    setSignOutError(false);
    try {
      const { error } = await getBrowserSupabase().auth.signOut({ scope: "local" });
      if (error) throw error;
      router.replace("/staff/login");
    } catch {
      setSignOutError(true);
      setSigningOut(false);
    }
  }

  return (
    <div className={styles.workspace}>
      <header className="flex flex-wrap items-center justify-between gap-4 border-b border-(--staff-outline) pb-4">
        <div>
          <h1 className={`${styles.heading} text-[28px]/[34px] font-semibold tracking-[-0.5px] text-balance`}>
            {office ? `${office.name} · Staff Dashboard` : "Staff Dashboard"}
          </h1>
          <p className="mt-1 text-sm/5 text-pretty text-(--staff-muted)">Live window occupancy and queue status.</p>
        </div>
        {(data || error) && (
          <button type="button" className={`${secondaryButton} px-6 text-[15px]/5`} onClick={signOut} disabled={signingOut || !!command.pending}>
            <StaffIcon name="logout" /> {signingOut ? "Logging out…" : "Logout"}
          </button>
        )}
      </header>

      <main className="my-auto flex flex-col gap-6">
        {signOutError && <QueueError message="Couldn’t log out. Try again." />}
        {error && <QueueError message={error} retry={refresh} />}
        {!data && !error && <p role="status" className="text-sm text-(--staff-muted)">Loading staff dashboard…</p>}
        {!data && error && officeId && <Link href="/staff" className="self-start text-sm font-semibold underline">Back to staff dashboard</Link>}
        {data && !signingOut && (
          <>
            <p className={`${styles.heading} text-[32px]/9 font-bold tracking-[-0.75px] text-balance text-(--staff-primary) lg:text-[56px]/[64px] lg:tracking-[-1.5px]`}>
              {data.displayName ? `Welcome, ${data.displayName}` : "Welcome"}
            </p>
            {data.role === "admin" && (
              <div className="flex flex-wrap items-center gap-3">
                <label htmlFor="staff-office" className="text-sm font-semibold">Office</label>
                <select id="staff-office" value={office?.id ?? ""} disabled={!!command.pending} className="max-w-full rounded-xl border border-(--staff-outline) bg-white px-3 py-2" onChange={(event) => router.replace(event.target.value ? `/staff?serviceId=${event.target.value}` : "/staff")}>
                  <option value="">Choose an office</option>
                  {data.offices.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}
                </select>
              </div>
            )}
            {data.role === "admin" && data.adminControls && (
              <AdminQueuePanel controls={data.adminControls} offices={data.offices} office={office ?? null}
                command={command} disabled={!!error || !!command.pending} />
            )}
            {command.error && <QueueError message={command.error} />}
            {command.message && <p role="status" className="text-sm text-(--staff-primary)">{command.message}</p>}
            {activeWindowId && !activeWindowShown && (
              <p className="text-sm text-(--staff-muted)">
                You already have an active window.{" "}
                <Link href={`/staff/windows/${activeWindowId}`} className="font-semibold text-(--staff-primary) underline">Resume your window</Link>
              </p>
            )}
            {office && (
              <>
                <section aria-label="Queue summary" className="grid grid-cols-2 gap-4">
                  {([
                    { label: "Serving", value: serving, icon: "calendar", accent: true },
                    { label: "Waiting", value: office.waitingCount, icon: "group", accent: false },
                  ] as const).map(({ label, value, icon, accent }) => (
                    <article key={label} className="flex items-center justify-between gap-2 rounded-2xl border border-(--staff-outline) bg-white px-4 py-4 sm:px-6">
                      <div className="flex flex-col gap-1">
                        <h2 className={`${smallLabel} text-(--staff-muted) uppercase`}>{label}</h2>
                        <p className={`${styles.heading} text-[32px]/9 font-bold tracking-[-0.75px] tabular-nums ${accent ? "text-(--staff-primary)" : ""}`}>{value}</p>
                      </div>
                      <StaffIcon name={icon} className={`size-6 sm:size-7 ${accent ? "text-(--staff-primary)" : "text-(--staff-muted)"}`} />
                    </article>
                  ))}
                </section>
                {office.windows.length === 0 && <p className="text-sm text-(--staff-muted)">No windows configured for this office.</p>}
                <section aria-label={`${office.name} windows`} className="grid grid-cols-1 items-stretch gap-6 lg:grid-cols-3">
                  {office.windows.map((window) => (
                    <WindowCard key={window.id} window={window} officeOpen={office.isOpen} displayName={data.displayName} actionsDisabled={!!command.pending || !!error} pending={command.pending}
                      canTakeOver={data.role === "admin" && !activeWindowId && window.occupied && !window.isMine}
                      onCommand={(id, action) => void command.run(`${id}:${action}`, `/api/staff/windows/${id}`, "POST", { action },
                        action === "release" ? undefined : { navigate: () => router.push(`/staff/windows/${id}`) })} />
                  ))}
                </section>
              </>
            )}
          </>
        )}
      </main>

      <footer className="border-t border-(--staff-outline) pt-4 text-sm/5 text-(--staff-muted)">
        {office ? `${occupied} of ${office.windows.length} windows occupied · ${office.name}` : "Campus Queue"}
      </footer>
    </div>
  );
}
