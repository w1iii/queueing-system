import type { NextRequest } from "next/server";
import { findGuestSession, guestCookie } from "@/app/lib/guest-queue-api";
import { QueueApiError, queueError, queueJson, readBigintId, serverQueueDb, throwRpcError } from "@/app/lib/queue-api";

export async function GET(request: NextRequest, context: RouteContext<"/api/guest/tickets/[id]">) {
  const notFound = new QueueApiError(404, "ticket_not_found", "This ticket isn’t available in this browser.");
  try {
    const cookie = guestCookie(request);
    if (!cookie) throw notFound;
    const id = readBigintId((await context.params).id, "ticketId");
    const db = serverQueueDb();
    const guest = await findGuestSession(db, cookie);
    if (!guest) throw notFound;
    const { data, error } = await db.rpc("guest_ticket_snapshot", { p_guest: guest, p_ticket: id });
    if (error) throwRpcError(error);
    if (!data?.[0]) throw notFound;
    return queueJson(data[0]);
  } catch (error) {
    return queueError(error, "GET /api/guest/tickets/[id]");
  }
}
