"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useId, useRef, useState, type FormEvent } from "react";
import { guestLabelMax, officeNames, officeOrder, type OfficeSlug } from "@/app/lib/student-queue-types";
import { joinGuestQueue, retryToken, useStudentQueue } from "./student-queue-client";
import { StudentNotices } from "./student-notices";
import { displayNumber, Icon, QueueNotice, ServingNumbers, StudentShell, ticketStatus } from "./student-ui";
import styles from "./student.module.css";

const guestTicketsPath = "/api/guest/tickets";
const primary = `${styles.pill} ${styles.primary}`;

export function QueueLanding() {
  const [selected, setSelected] = useState<OfficeSlug>("students-account");
  const { offices, notices, refresh, refreshing } = useStudentQueue();
  const choice = offices.data?.find(({ office }) => office === selected);

  return (
    <StudentShell title="Campus Queue" description="Select an office counter to join." notices={
      <StudentNotices notices={notices} offices={offices.data} serviceIds={choice ? [choice.serviceId] : []} />
    } action={
      <button type="button" className={styles.iconButton} aria-label="Refresh queue status" onClick={refresh} disabled={refreshing}>
        <Icon name="refresh" />
      </button>
    }>
      <main className={styles.stack}>
        <fieldset className={styles.grid}>
          <legend className="sr-only">Office queue counters</legend>
          {officeOrder.map((slug) => {
            const office = offices.data?.find((entry) => entry.office === slug);
            return (
              <div key={slug} className={styles.officeChoice}>
                <input className={`${styles.radio} sr-only`} type="radio" name="office" id={slug} checked={selected === slug} onChange={() => setSelected(slug)} />
                <label htmlFor={slug} className={`${styles.ticket} ${styles.officeCard}`}>
                  <span className={styles.cardRow}>
                    <span className={styles.title}>{officeNames[slug]}</span>
                    <Icon name="check" className={styles.check} />
                  </span>
                  <span className={styles.stack}>
                    <span className={styles.small}>Now Serving</span>
                    <ServingNumbers office={office} compact />
                  </span>
                  <span className={`${styles.dash} ${styles.small}`}>
                    {office ? (!office.isOpen ? "Closed" : office.joinsPaused ? "New tickets paused" : "Open") : "Status unavailable"}
                  </span>
                </label>
                <p className={`${styles.small} ${styles.count}`}>{office ? `${office.waitingCount} waiting` : "— waiting"}</p>
              </div>
            );
          })}
        </fieldset>
        {!offices.data && !offices.error && <p role="status" className={styles.muted}>Loading queue status…</p>}
        {offices.error && <QueueNotice message={offices.error} retry={refresh} />}
      </main>
      <footer className={styles.actions}>
        {choice?.isOpen && !choice.joinsPaused
          ? <Link className={primary} href={`/queue/${selected}/join`}>Join Queue</Link>
          : <button type="button" className={primary} disabled>{choice?.isOpen && choice.joinsPaused ? "New tickets paused" : "Join Queue"}</button>}
        <Link className={styles.pill} href="/tickets"><Icon name="ticket" /> Your Tickets</Link>
      </footer>
    </StudentShell>
  );
}

export function JoinOffice({ office }: { office: OfficeSlug }) {
  const router = useRouter();
  const fieldId = useId();
  const { offices, notices, refresh } = useStudentQueue();
  const selected = offices.data?.find((entry) => entry.office === office);
  const canJoin = selected?.isOpen && !selected.joinsPaused;
  const [input, setInput] = useState("");
  const [pending, setPending] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);
  const submitting = useRef(false);
  const retry = useRef<{ label: string; token: string } | null>(null);
  const labelValid = input.trim().length > 0 && !/[\p{Cc}\p{Cf}]/u.test(input.trim());

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (submitting.current || !canJoin || !labelValid) return;
    submitting.current = true;
    setPending(true);
    setFailure(null);
    try {
      const label = input.trim();
      if (retry.current?.label !== label) retry.current = { label, token: retryToken() };
      const ticket = await joinGuestQueue(office, label, retry.current.token);
      retry.current = null;
      setInput("");
      router.replace(`/tickets/${ticket.id}`);
    } catch (error) {
      setFailure(error instanceof Error ? error.message : "Couldn’t create your ticket. Try again.");
      refresh();
    } finally {
      submitting.current = false;
      setPending(false);
    }
  }

  return (
    <StudentShell title={officeNames[office]} description="Enter your name or ID to join the queue." notices={
      <StudentNotices notices={notices} offices={offices.data} serviceIds={selected ? [selected.serviceId] : []} />
    }>
      <main>
        <form className={styles.stack} onSubmit={submit} aria-busy={pending}>
          <div className={styles.ticket}>
            <div>
              <label htmlFor={fieldId} className={styles.small}>Name or ID</label>
              <input className={styles.field} id={fieldId} maxLength={guestLabelMax} required type="text" value={input}
                autoComplete="off" placeholder="e.g. Alex Rivera or 2302407" disabled={pending}
                aria-describedby={`${fieldId}-help`} onChange={(event) => setInput(event.target.value)} />
              <p id={`${fieldId}-help`} className={`${styles.muted} mt-2`}>Staff see this as an unverified reference. Keep this browser to reopen your ticket.</p>
            </div>
            <div className={styles.dash}>
              <p className={styles.small}>Now Serving</p>
              <ServingNumbers office={selected} />
            </div>
          </div>
          {!offices.data && !offices.error && <p role="status" className={styles.muted}>Loading office status…</p>}
          {offices.error && <QueueNotice message={offices.error} retry={refresh} />}
          {offices.data && !selected?.isOpen && (
            <p role="status" className={styles.muted}>{selected ? "This office is closed." : "This office is not available."}</p>
          )}
          {selected?.isOpen && selected.joinsPaused && (
            <p role="status" className={styles.muted}>This office has paused new tickets. Existing tickets are still active.</p>
          )}
          {failure && <QueueNotice message={failure} />}
          <button type="submit" className={`${primary} mt-6`} disabled={pending || !canJoin || !labelValid}>
            {pending ? "Creating ticket…" : "Create Queue"}
          </button>
        </form>
      </main>
    </StudentShell>
  );
}

export function YourTickets() {
  const { offices, notices, tickets, refresh } = useStudentQueue(guestTicketsPath);
  const entries = Array.isArray(tickets.data) ? tickets.data : null;

  return (
    <StudentShell title="Your Tickets" description="Active queue tickets in this browser." notices={
      <StudentNotices notices={notices} offices={offices.data} serviceIds={entries?.map(({ serviceId }) => serviceId) ?? []} />
    }>
      <main className={styles.stack}>
        {tickets.error && <QueueNotice message={tickets.error} retry={refresh} />}
        {offices.error && !!entries?.length && <QueueNotice message={offices.error} retry={refresh} />}
        {!entries && !tickets.error && <p role="status" className={styles.muted}>Loading tickets…</p>}
        {entries?.length === 0 && (
          <div className={`${styles.panel} ${styles.stack}`}>
            <p className={styles.title}>No active tickets</p>
            <p className={styles.muted}>Tickets you create in this browser will appear here.</p>
            <Link className={styles.pill} href="/">View office queues</Link>
          </div>
        )}
        {entries?.map((ticket) => {
          const office = offices.data?.find(({ serviceId }) => serviceId === ticket.serviceId);
          return (
            <Link key={ticket.id} href={`/tickets/${ticket.id}`} className={`${styles.ticket} ${styles.ticketLink}`}>
              <div className={styles.cardRow}>
                <h2 className={styles.title}>{ticket.office ? officeNames[ticket.office] : "Office queue"}</h2>
                <Icon name="ticket" />
              </div>
              <div className={styles.cardRow}>
                <div>
                  <p className={styles.small}>Your Ticket</p>
                  <p className={styles.number}>{displayNumber(ticket.number)}</p>
                </div>
                <div className={styles.alignEnd}>
                  <p className={styles.small}>Now Serving</p>
                  <p className={styles.mono}>{office?.serving.map(({ number }) => displayNumber(number)).join(", ") || "—"}</p>
                </div>
              </div>
              <div className={`${styles.dash} ${styles.cardRow}`}>
                <span className={`${styles.mono} ${styles.muted}`}>{ticket.label}</span>
                <span className={styles.status}>{ticketStatus[ticket.status]}</span>
              </div>
            </Link>
          );
        })}
      </main>
    </StudentShell>
  );
}

export function TicketDetail({ id }: { id: string }) {
  const { offices, notices, tickets, refresh } = useStudentQueue(`${guestTicketsPath}/${encodeURIComponent(id)}`);
  const ticket = Array.isArray(tickets.data) ? null : tickets.data;
  const office = offices.data?.find(({ serviceId }) => serviceId === ticket?.serviceId);
  const description = ticket?.status === "serving" && ticket.window !== null ? `Please go to Window ${ticket.window}.`
    : ticket?.status === "waiting" ? "Keep this ticket handy while you wait."
      : "Check your ticket and the current queue.";

  return (
    <StudentShell title={ticket?.office ? officeNames[ticket.office] : "Your Queue Ticket"} description={description} notices={
      <StudentNotices notices={notices} offices={offices.data} serviceIds={ticket ? [ticket.serviceId] : []} />
    }>
      <main className={styles.stack}>
        {!ticket && !tickets.error && <p role="status" className={styles.muted}>Loading ticket…</p>}
        {tickets.error && <QueueNotice message={tickets.error} retry={tickets.missing ? undefined : refresh} />}
        {ticket && (
          <>
            <article className={`${styles.ticket} ${styles.selected}`} aria-label="Your ticket">
              <div className={styles.cardRow}>
                <span className={styles.small}>Your Ticket</span>
                <Icon name="ticket" />
              </div>
              <p className={`${styles.number} ${styles.largeTicket}`}>{displayNumber(ticket.number)}</p>
              <div className={`${styles.dash} ${styles.cardRow}`}>
                <span className={styles.small}>Name / ID</span>
                <span className={`${styles.mono} ${styles.muted} ${styles.alignEnd}`}>{ticket.label}</span>
              </div>
              <div className={styles.cardRow} role="status">
                <span className={styles.status}>{ticketStatus[ticket.status]}</span>
                {ticket.status === "waiting" && ticket.ahead !== null && (
                  <span className={styles.muted}>{ticket.ahead} waiting ahead</span>
                )}
                {ticket.status === "serving" && ticket.window !== null && (
                  <span className={styles.muted}>Window {ticket.window}</span>
                )}
              </div>
            </article>
            <section className={styles.panel} aria-label="Now serving">
              <h2 className={styles.title}>Now Serving</h2>
              <ServingNumbers office={office} />
            </section>
            {offices.error && <QueueNotice message={offices.error} retry={refresh} />}
          </>
        )}
        <Link className={`${styles.pill} self-center`} href="/tickets"><Icon name="ticket" /> Your Tickets</Link>
      </main>
    </StudentShell>
  );
}
