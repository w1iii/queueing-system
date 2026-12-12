import type { QueueNoticeRecord } from "@/app/lib/student-queue-types";

export type StaffOffice = { id: number; name: string };
export type AdminQueueControls = { notices: QueueNoticeRecord[]; pausedServiceIds: number[] };
export type WaitingTicket = { number: number; studentId: string | null; guestLabel?: string | null };
export type ServingTicket = WaitingTicket & { id: string };

export type StaffWindow = {
  id: string;
  number: number;
  status: "available" | "busy" | "closed";
  occupied: boolean;
  manager: string | null;
  isMine: boolean;
  canOccupy: boolean;
  canServe: boolean;
  ticket: ServingTicket | null;
};

export type StaffQueueSnapshot = {
  displayName: string | null;
  role: "staff" | "admin";
  activeWindowId: string | null;
  offices: StaffOffice[];
  adminControls?: AdminQueueControls;
  office: (StaffOffice & {
    isOpen: boolean;
    windows: StaffWindow[];
    waitingCount: number;
    upNext: WaitingTicket[];
  }) | null;
};
