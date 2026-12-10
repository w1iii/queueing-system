"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { primaryButton, QueueError, secondaryButton, smallLabel, StaffIcon, ticketNumber } from "../../staff-queue-ui";
import styles from "../../staff.module.css";
import { useStaffQueue, useWindowCommand } from "../../use-staff-queue";

export default function CounterConsole({ id }: { id: string }) {
  const router = useRouter();
  const path = `/api/staff/windows/${encodeURIComponent(id)}`;
  const { data, error, refresh } = useStaffQueue(path);
  const command = useWindowCommand(refresh);
  const office = data?.office;
  const window = office?.windows[0];
  const ticket = window?.ticket;
  const paused = window?.status === "closed";
  const disabled = !!error || !!command.pending;
  const dashboard = office && data.role === "admin" ? `/staff?serviceId=${office.id}` : "/staff";
  const status = paused ? `Queue paused at Window ${window?.number}.`
    : !office?.isOpen ? "Office closed."
    : window?.occupied ? `Queue active at Window ${window.number}.` : "Window unassigned.";

  function actOnTicket(action: "recall" | "skip" | "done") {
    if (!ticket) return;
    const label = { recall: "Recalled", skip: "Skipped", done: "Completed" }[action];
    void command.run(action, `${path}/${action}`, "POST", { ticketId: ticket.id }, { message: `${label} ${ticketNumber(ticket.number)}.` });
  }

  return (
    <div className={styles.workspace}>
      <div className="flex flex-col gap-4">
        <nav aria-label="Primary" className="flex flex-wrap items-center justify-between gap-4 border-b border-(--staff-outline) pb-2">
          <Link href={dashboard} className={`${styles.heading} font-semibold hover:underline`}>Campus Queue</Link>
          <Link href={dashboard} className="inline-flex items-center gap-1 rounded text-[15px]/5 font-semibold text-(--staff-primary) hover:underline focus-visible:outline-2 focus-visible:outline-offset-2">
            <StaffIcon name="dashboard" /> Dashboard
          </Link>
        </nav>
        {window?.isMine && (
          <button type="button" className={`${secondaryButton} self-start py-1 text-[15px]/5`} disabled={disabled || !!ticket}
            title={ticket ? "Finish or skip the active ticket before leaving." : undefined}
            onClick={() => void command.run("release", path, "POST", { action: "release" }, { navigate: () => router.replace(dashboard) })}>
            <StaffIcon name="back" /> {command.pending === "release" ? "Leaving…" : "Leave Window"}
          </button>
        )}
        <header className="border-b border-(--staff-outline) pb-4">
          <h1 className={`${styles.heading} text-[28px]/[34px] font-semibold tracking-[-0.5px] text-balance`}>
            {office && window ? `${office.name} · Window ${window.number}` : "Counter Console"}
          </h1>
        </header>
      </div>

      <main className="my-auto grid grid-cols-1 items-stretch gap-6 lg:grid-cols-12">
        {!data && !error && <p role="status" className="text-sm text-(--staff-muted) lg:col-span-12">Loading counter console…</p>}
        {(error || command.error) && (
          <div className="flex flex-col gap-2 lg:col-span-12">
            {error && <QueueError message={error} retry={refresh} />}
            {command.error && <QueueError message={command.error} />}
          </div>
        )}
        {office && window && (
          <>
            <article className={`${styles.ticket} relative flex flex-col justify-between gap-6 rounded-2xl border-2 border-(--staff-primary) bg-white px-6 py-8 lg:col-span-7`}>
              <div className="flex flex-col items-center gap-2 py-4 text-center">
                <h2 className={`${smallLabel} text-(--staff-primary) uppercase`}>Now Serving</h2>
                <p className={`${styles.heading} text-[32px]/9 font-bold tracking-[-0.75px] tabular-nums lg:text-[56px]/[64px] lg:tracking-[-1.5px]`}>
                  {ticket ? ticketNumber(ticket.number) : "—"}
                </p>
                <p className={`${ticket ? styles.mono : ""} text-sm/5 wrap-break-word text-(--staff-muted)`}>
                  {ticket
                    ? (ticket.studentId !== null ? `Student ID: ${ticket.studentId}` : `Guest: ${ticket.guestLabel ?? "Unverified"}`)
                    : "No active ticket"}
                </p>
              </div>

              <div className="flex flex-col gap-4 border-t border-dashed border-(--staff-outline) pt-6" aria-busy={!!command.pending}>
                {!window.canServe && <p className="text-center text-sm text-(--staff-muted)">Only staff assigned to this window can operate its queue.</p>}
                <button type="button" className={`${primaryButton} w-full py-4 text-[15px]/5`} disabled={disabled || !window.isMine || paused || !!ticket || !office.isOpen || office.waitingCount === 0}
                  onClick={() => void command.run("call-next", path, "POST", { action: "call-next" }, { message: "Called next ticket." })}>
                  {command.pending === "call-next" ? "Calling…" : "Call Next"}
                </button>
                <div className="grid grid-cols-3 gap-2">
                  {(["recall", "skip", "done"] as const).map((action) => (
                    <button key={action} type="button" className={`${secondaryButton} px-2 text-[15px]/5 capitalize ${action === "done" ? "border-transparent bg-(--staff-highlight) text-(--staff-primary) hover:bg-(--staff-highlight)/80" : "bg-(--staff-field) hover:bg-(--staff-container)"}`}
                      disabled={disabled || !window.canServe || !ticket} onClick={() => actOnTicket(action)}>
                      {action}
                    </button>
                  ))}
                </div>
              </div>
            </article>

            <article className="flex flex-col justify-between gap-4 rounded-2xl border border-(--staff-outline) bg-white p-6 lg:col-span-5">
              <div className="flex flex-col gap-4">
                <header className="flex items-center justify-between gap-2 border-b border-(--staff-outline) pb-2">
                  <h2 className="font-semibold tabular-nums">Waiting: {office.waitingCount}</h2>
                  <span className={`${smallLabel} text-(--staff-muted) uppercase`}>Up Next</span>
                </header>
                {office.upNext.length ? (
                  <ul className="flex flex-col gap-2">
                    {office.upNext.map((waiting) => (
                      <li key={waiting.number} className={`${styles.mono} flex flex-wrap items-center gap-4 rounded-xl bg-(--staff-field) px-4 py-2 text-sm/5 tabular-nums`}>
                        <span>{ticketNumber(waiting.number)}</span>
                        <span className="wrap-break-word text-(--staff-muted)">
                          {waiting.studentId ?? `Guest: ${waiting.guestLabel ?? "Unverified"}`}
                        </span>
                      </li>
                    ))}
                  </ul>
                ) : <p className="text-sm text-(--staff-muted)">No tickets waiting.</p>}
              </div>
              <div className="text-sm/5 text-(--staff-muted)">
                <p>{status}</p>
                <p role="status">{command.message}</p>
              </div>
            </article>
          </>
        )}
      </main>

      <footer className="flex justify-end border-t border-(--staff-outline) pt-4">
        {window?.isMine && (
          <button type="button" className={`${secondaryButton} px-6 text-[15px]/5`} disabled={disabled || !!ticket || (paused && !office?.isOpen)} title={ticket ? "Finish or skip the active ticket before pausing." : undefined}
            onClick={() => void command.run("pause", path, "PATCH", { status: paused ? "available" : "closed" })}>
            <StaffIcon name={paused ? "play" : "pause"} />
            {paused ? "Resume queue" : "Pause queue"}
          </button>
        )}
      </footer>
    </div>
  );
}
