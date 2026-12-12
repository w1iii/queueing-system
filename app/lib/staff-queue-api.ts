import "server-only";

import { authenticate, QueueApiError, throwRpcError } from "@/app/lib/queue-api";
import type { StaffQueueSnapshot } from "@/app/staff/staff-queue-types";

export function readStaffServiceId(value: string | null): number | null {
  if (value === null) return null;
  if (!/^[1-9]\d{0,9}$/.test(value) || Number(value) > 2_147_483_647) {
    throw new QueueApiError(400, "invalid_service_id", "A valid serviceId is required.");
  }
  return Number(value);
}

export async function getStaffQueue(request: Request, serviceId: number | null, windowId: string | null) {
  const { user, db } = await authenticate(request);
  const { data, error } = await db.rpc("staff_queue_snapshot", {
    p_user: user.id,
    p_service: serviceId,
    p_window: windowId,
  });
  if (error) throwRpcError(error);
  const snapshot = data as StaffQueueSnapshot;
  if (windowId === null && snapshot.role === "admin") {
    const { data: controls, error: controlsError } = await db.rpc("admin_queue_controls", { p_user: user.id });
    if (controlsError) throwRpcError(controlsError);
    snapshot.adminControls = controls;
  }
  for (const name of [user.user_metadata.full_name, user.user_metadata.name]) {
    if (snapshot.displayName) break;
    if (typeof name === "string" && name.trim()) snapshot.displayName = name.trim().slice(0, 100);
  }
  return snapshot;
}
