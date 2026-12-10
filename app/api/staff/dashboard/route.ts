import { connection } from "next/server";
import { queueError, queueJson } from "@/app/lib/queue-api";
import { getStaffQueue, readStaffServiceId } from "@/app/lib/staff-queue-api";

export async function GET(request: Request) {
  await connection();
  try {
    const [id, ...extraIds] = new URL(request.url).searchParams.getAll("serviceId");
    const serviceId = readStaffServiceId(extraIds.length ? "" : id ?? null);
    return queueJson(await getStaffQueue(request, serviceId, null));
  } catch (error) {
    return queueError(error, "GET /api/staff/dashboard");
  }
}
