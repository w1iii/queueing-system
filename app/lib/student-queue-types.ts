export const officeNames = {
  "students-account": "Student's Account",
  "business-office": "Business Office",
} as const;

export type OfficeSlug = keyof typeof officeNames;
export const officeOrder = ["students-account", "business-office"] as const;
export const guestLabelMax = 80;
export const noticeMessageMax = 240;

export type QueueNoticeRecord = {
  id: string;
  serviceId: number | null;
  message: string;
  publishedAt: string;
};

export function isOfficeSlug(value: unknown): value is OfficeSlug {
  return typeof value === "string" && Object.hasOwn(officeNames, value);
}

export type PublicOffice = {
  serviceId: number;
  office: OfficeSlug;
  isOpen: boolean;
  joinsPaused: boolean;
  waitingCount: number;
  serving: { window: number; number: number }[];
};

export type GuestTicket = {
  id: string;
  serviceId: number;
  office: OfficeSlug | null;
  label: string;
  number: number;
  status: "waiting" | "serving" | "done" | "skipped" | "cancelled" | "expired";
  window: number | null;
  ahead: number | null;
};
