"use client";

import { useState, type FormEvent } from "react";
import { noticeMessageMax } from "@/app/lib/student-queue-types";
import type { AdminQueueControls, StaffOffice } from "./staff-queue-types";
import { primaryButton, secondaryButton } from "./staff-queue-ui";
import type { useWindowCommand } from "./use-staff-queue";

const fieldClass = "w-full min-w-0 rounded-xl border border-(--staff-outline) bg-white px-3 py-2";
const commandPath = "/api/admin/queue";

export default function AdminQueuePanel({ controls, offices, office, disabled, command }: {
  controls: AdminQueueControls;
  offices: StaffOffice[];
  office: StaffOffice | null;
  disabled: boolean;
  command: ReturnType<typeof useWindowCommand>;
}) {
  const [scope, setScope] = useState("");
  const [message, setMessage] = useState("");
  const [preview, setPreview] = useState(false);
  const normalized = message.trim();
  const target = offices.find(({ id }) => String(id) === scope);
  const scopeLabel = scope === "all" ? "All offices" : target?.name;
  const scopedNotice = controls.notices.find(({ serviceId }) =>
    scope === "all" ? serviceId === null : target !== undefined && serviceId === target.id);
  const paused = office ? controls.pausedServiceIds.includes(office.id) : false;
  const messageValid = normalized.length > 0 && [...normalized].length <= noticeMessageMax && !/\p{Cc}/u.test(normalized);

  async function publish(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (disabled || !scopeLabel || !messageValid) return;
    if (!preview) {
      setPreview(true);
      return;
    }
    const saved = await command.run("publish-notice", commandPath, "POST", {
      action: "publish-notice", serviceId: target?.id ?? null, message: normalized,
    }, { message: "Notice published.", failure: "Couldn’t publish the notice. Try again." });
    if (saved) {
      setPreview(false);
      setMessage("");
    }
  }

  return (
    <section aria-labelledby="admin-queue-title" className="flex min-w-0 flex-col gap-5 rounded-2xl border border-(--staff-outline) bg-white p-4 sm:p-6">
      <header>
        <h2 id="admin-queue-title" className="text-xl font-semibold">Admin controls</h2>
        <p className="text-sm text-(--staff-muted)">Post an update for students with Campus Queue open.</p>
      </header>

      <form aria-label="Notify users" onSubmit={publish} className="flex min-w-0 flex-col gap-3">
        <h3 className="font-semibold">Notify Users</h3>
        <label className="flex flex-col gap-1 text-sm font-semibold">
          Audience
          <select className={fieldClass} value={scope} disabled={disabled || preview} required onChange={(event) => setScope(event.target.value)}>
            <option value="">Choose an audience</option>
            <option value="all">All offices</option>
            {offices.map(({ id, name }) => <option key={id} value={id}>{name}</option>)}
          </select>
        </label>
        <label className="flex flex-col gap-1 text-sm font-semibold">
          Message
          <input className={fieldClass} value={message} disabled={disabled || preview}
            required onChange={(event) => setMessage(event.target.value)} aria-describedby="notice-message-help" />
        </label>
        <p id="notice-message-help" className="text-sm text-(--staff-muted)">
          Up to {noticeMessageMax} characters. This is public; don’t include names or student IDs.
        </p>
        {preview && (
          <div aria-live="polite" className="rounded-xl bg-(--staff-field) p-3 wrap-break-word">
            <p className="text-sm font-semibold">Preview · {scopeLabel}</p>
            <p>{normalized}</p>
            {scopedNotice && <p className="mt-2 text-sm text-(--staff-muted)">Publishing replaces the current notice for this audience.</p>}
          </div>
        )}
        <div className="flex flex-wrap gap-2">
          <button type="submit" className={primaryButton} disabled={disabled || !scopeLabel || !messageValid}>
            {command.pending === "publish-notice" ? "Publishing…" : preview ? "Publish notice" : "Preview notice"}
          </button>
          {preview && <button type="button" className={secondaryButton} disabled={disabled} onClick={() => setPreview(false)}>Edit</button>}
        </div>
      </form>

      {controls.notices.length > 0 && (
        <div className="border-t border-(--staff-outline) pt-4">
          <h3 className="font-semibold">Active notices</h3>
          <ul className="mt-2 flex flex-col gap-2">
            {controls.notices.map((notice) => {
              const audience = notice.serviceId === null ? "All offices"
                : offices.find(({ id }) => id === notice.serviceId)?.name ?? "Office";
              const key = `clear-notice:${notice.id}`;
              return (
                <li key={notice.id} className="flex flex-wrap items-start justify-between gap-2 rounded-xl bg-(--staff-field) p-3">
                  <div className="min-w-0 wrap-break-word">
                    <p className="text-sm font-semibold">{audience}</p>
                    <p>{notice.message}</p>
                  </div>
                  <button type="button" className={secondaryButton} disabled={disabled}
                    aria-label={`Clear notice for ${audience}`}
                    onClick={() => void command.run(key, commandPath, "POST", {
                      action: "clear-notice", noticeId: notice.id,
                    }, { message: "Notice cleared.", failure: "Couldn’t clear the notice. Try again." })}>
                    {command.pending === key ? "Clearing…" : "Clear notice"}
                  </button>
                </li>
              );
            })}
          </ul>
        </div>
      )}

      <div className="flex flex-wrap items-center justify-between gap-3 border-t border-(--staff-outline) pt-4">
        <div>
          <h3 className="font-semibold">New tickets{office ? ` · ${office.name}` : ""}</h3>
          <p className="text-sm text-(--staff-muted)">
            {!office ? "Select an office to manage new tickets."
              : paused ? "Joining is paused. Staff can still serve existing tickets."
                : "Pausing new tickets won’t stop service at existing windows."}
          </p>
        </div>
        {office && (
          <button type="button" className={secondaryButton} disabled={disabled}
            onClick={() => void command.run("set-joins-paused", commandPath, "POST", {
              action: "set-joins-paused", serviceId: office.id, paused: !paused,
            }, { message: paused ? "New tickets resumed." : "New tickets paused.", failure: "Couldn’t change ticket joining. Try again." })}>
            {command.pending === "set-joins-paused" ? "Saving…" : paused ? "Resume new tickets" : "Pause new tickets"}
          </button>
        )}
      </div>
    </section>
  );
}
