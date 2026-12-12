import Link from "next/link";
import type { ReactNode } from "react";
import type { GuestTicket, PublicOffice } from "@/app/lib/student-queue-types";
import styles from "./student.module.css";

const paths = {
  home: "M3 10.5 12 3l9 7.5M5 9v11h14V9M10 20v-6h4v6",
  back: "M20 12H5m6 6-6-6 6-6",
  refresh: "M20 7v5h-5m-11 5v-5h5m-4-4a8 8 0 0 1 13-2l2 3M4 15l2 3a8 8 0 0 0 13-2",
  ticket: "M3 7h18v3a2 2 0 0 0 0 4v3H3v-3a2 2 0 0 0 0-4V7Zm12 0v2m0 2v2m0 2v2",
  check: "M20 12a8 8 0 1 1-16 0 8 8 0 0 1 16 0Zm-12 0 3 3 5-6",
} as const;

export function Icon({ name, className = "" }: { name: keyof typeof paths; className?: string }) {
  return (
    <svg aria-hidden="true" className={`${styles.icon} ${className}`} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round">
      <path d={paths[name]} />
    </svg>
  );
}

export const displayNumber = (number: number) => String(number).padStart(2, "0");
export const ticketStatus: Record<GuestTicket["status"], string> = {
  waiting: "Waiting", serving: "Now serving", done: "Completed",
  skipped: "Skipped", cancelled: "Cancelled", expired: "Expired",
};

export function StudentShell({ title, description, action, notices, children }: {
  title: string;
  description: string;
  action?: ReactNode;
  notices?: ReactNode;
  children: ReactNode;
}) {
  return (
    <div className={styles.shell}>
      <div className={styles.frame}>
        <div>
          <nav aria-label="Primary" className={styles.nav}>
            <Link href="/">Campus Queue</Link>
            <Link href="/" className={styles.navLink}><Icon name="home" /> Home</Link>
          </nav>
          <header className={styles.header}>
            <div>
              <h1 className={styles.heading}>{title}</h1>
              <p className={styles.muted}>{description}</p>
            </div>
            {action ?? <Link href="/" aria-label="Back to queue status" className={styles.iconButton}><Icon name="back" /></Link>}
          </header>
          {notices}
        </div>
        {children}
      </div>
    </div>
  );
}

export function QueueNotice({ message, retry }: { message: string; retry?: () => void }) {
  return (
    <div className={styles.notice}>
      <p role="alert">{message}</p>
      {retry && <button type="button" onClick={retry}>Retry</button>}
    </div>
  );
}

export function ServingNumbers({ office, compact = false }: { office?: PublicOffice; compact?: boolean }) {
  if (compact) {
    return (
      <span className={styles.number}>
        {office?.serving.length ? office.serving.map(({ number }) => displayNumber(number)).join(", ") : "—"}
      </span>
    );
  }
  if (!office) return <p className={styles.muted}>Queue status unavailable.</p>;
  if (!office.serving.length) return <p className={styles.muted}>No ticket being served.</p>;
  return (
    <ul className={styles.servingList}>
      {office.serving.map(({ window, number }) => (
        <li className={`${styles.cardRow} ${styles.muted}`} key={window}>
          <span>Window {window}</span> <b className={styles.mono}>{displayNumber(number)}</b>
        </li>
      ))}
    </ul>
  );
}
