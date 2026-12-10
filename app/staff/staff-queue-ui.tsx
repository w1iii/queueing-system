export function ticketNumber(number: number) {
  return `#${String(number).padStart(3, "0")}`;
}

const icons = {
  logout: "M10 17l5-5-5-5m5 5H3m9-9h7a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2h-7",
  calendar: "M8 3v4m8-4v4M3 10h18M5 5h14a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V7a2 2 0 0 1 2-2Zm4 10 2 2 4-4",
  group: "M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2m20 0v-2a4 4 0 0 0-3-4m-3-11a4 4 0 0 1 0 8M13 8a4 4 0 1 1-8 0 4 4 0 0 1 8 0Z",
  forward: "M4 12h15m-6-6 6 6-6 6",
  back: "M20 12H5m6 6-6-6 6-6",
  dashboard: "M3 3h7v9H3zm11 0h7v5h-7zm0 9h7v9h-7zM3 16h7v5H3z",
  pause: "M9 5H6v14h3zm9 0h-3v14h3z",
  play: "M8 5l12 7-12 7z",
};

export function StaffIcon({ name, className = "size-4" }: { name: keyof typeof icons; className?: string }) {
  return (
    <svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" className={`shrink-0 ${className}`}>
      <path d={icons[name]} />
    </svg>
  );
}

export const secondaryButton = "inline-flex items-center justify-center gap-1 rounded-full border border-(--staff-outline) bg-white px-4 py-2 font-semibold hover:bg-(--staff-field) focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-(--staff-primary) disabled:opacity-55";
export const primaryButton = "inline-flex items-center justify-center gap-1 rounded-full bg-(--staff-primary) px-4 py-2 font-semibold text-white hover:bg-(--staff-primary-hover) focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-(--staff-primary) disabled:opacity-55";
export const smallLabel = "text-[11px]/4 font-semibold tracking-[0.75px]";

export function QueueError({ message, retry }: { message: string; retry?: () => void }) {
  return (
    <div className="flex flex-wrap items-center gap-3 text-sm">
      <p role="alert" className="text-(--staff-error)">{message}</p>
      {retry && <button type="button" onClick={retry} className={secondaryButton}>Retry</button>}
    </div>
  );
}
