import { connection } from "next/server";
import { authenticate, QueueApiError, queueError, queueJson } from "@/app/lib/queue-api";

type StaffRecord = {
  role: "staff" | "admin";
  service_id: number | null;
  window_id: string | null;
  services: { name: string } | null;
};

export async function GET(request: Request) {
  await connection();

  try {
    const { user, db } = await authenticate(request);
    const { data: staff, error } = await db
      .from("staff")
      .select("role,service_id,window_id::text,services(name)")
      .eq("user_id", user.id)
      .eq("is_active", true)
      .maybeSingle<StaffRecord>();
    if (error) throw error;
    if (!staff || (staff.role === "staff" && staff.service_id === null)) {
      throw new QueueApiError(403, "forbidden", "This account does not have staff access.");
    }

    return queueJson({
      role: staff.role,
      serviceId: staff.service_id,
      serviceName: staff.services?.name ?? null,
      windowId: staff.window_id,
    });
  } catch (error) {
    return queueError(error, "GET /api/staff/me");
  }
}
