"use client";

import { useEffect, useId, useRef } from "react";
import { officeNames, type PublicOffice, type QueueNoticeRecord } from "@/app/lib/student-queue-types";
import styles from "./student.module.css";

const seenInTab = new Set<string>();

function noticeKey(id: string) {
  return `campus-queue:notice:${id}`;
}

function wasSeen(id: string) {
  if (seenInTab.has(id)) return true;
  try {
    return localStorage.getItem(noticeKey(id)) === "1";
  } catch {
    return false;
  }
}

function markSeen(id: string) {
  seenInTab.add(id);
  try {
    localStorage.setItem(noticeKey(id), "1");
  } catch {
    // A blocked browser store still allows once-per-tab notices.
  }
}

export function StudentNotices({ notices, offices, serviceIds }: {
  notices: QueueNoticeRecord[];
  offices: PublicOffice[] | null;
  serviceIds: number[];
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  const relevant = notices.filter((notice) =>
    notice.serviceId === null || serviceIds.includes(notice.serviceId));

  useEffect(() => {
    if (!dialog.current || !relevant.some(({ id }) => !wasSeen(id))) return;
    if (!dialog.current.open) dialog.current.showModal();
    relevant.forEach(({ id }) => markSeen(id));
  });

  if (!relevant.length) return null;

  function messages() {
    return (
      <ul className={styles.noticeList}>
        {relevant.map((notice) => {
          const office = offices?.find(({ serviceId }) => serviceId === notice.serviceId);
          const scope = notice.serviceId === null ? "All offices" : office ? officeNames[office.office] : "Office update";
          return (
            <li key={notice.id}>
              <p className={styles.small}>{scope}</p>
              <p>{notice.message}</p>
            </li>
          );
        })}
      </ul>
    );
  }

  return (
    <>
      <section className={styles.noticeBanner} aria-label="Queue updates">
        {messages()}
      </section>
      <dialog ref={dialog} className={styles.noticeDialog} aria-labelledby={titleId}>
        <div className={styles.stack}>
          <h2 id={titleId} className={styles.heading}>Queue update</h2>
          {messages()}
          <form method="dialog">
            <button type="submit" className={`${styles.pill} ${styles.primary}`}>Dismiss</button>
          </form>
        </div>
      </dialog>
    </>
  );
}
