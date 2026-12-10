import type { NextRequest } from "next/server";
import { assertGuestWrite, findGuestSession, guestCookie, limitGuestIp } from "@/app/lib/guest-queue-api";
import { enforceRateLimit, QueueApiError, queueError, queueJson, readJson, serverQueueDb, throwRpcError } from "@/app/lib/queue-api";
import { guestLabelMax, isOfficeSlug } from "@/app/lib/student-queue-types";

const uuid = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;

export async function GET(request: NextRequest) {
  try {
    const cookie = guestCookie(request);
    if (!cookie) return queueJson([]);

    const db = serverQueueDb();
    const guest = await findGuestSession(db, cookie);
    if (!guest) return queueJson([]);

    const { data, error } = await db.rpc("guest_ticket_snapshot", { p_guest: guest, p_ticket: null });
    if (error) throwRpcError(error);
    return queueJson(data);
  } catch (error) {
    return queueError(error, "GET /api/guest/tickets");
  }
}

export async function POST(request: NextRequest) {
  try {
    assertGuestWrite(request);
    const { office, label, token } = await readJson(request);
    if (!isOfficeSlug(office)) throw new QueueApiError(404, "invalid_service", "Office not found.");
    const nameOrId = typeof label === "string" ? label.trim() : "";
    if (!nameOrId || [...nameOrId].length > guestLabelMax || /[\p{Cc}\p{Cf}]/u.test(nameOrId)) {
      throw new QueueApiError(400, "invalid_guest_label", "Enter a name or ID of up to 80 characters.");
    }
    if (typeof token !== "string" || !uuid.test(token)) {
      throw new QueueApiError(400, "invalid_token", "token must be a UUID.");
    }

    const db = serverQueueDb();
    await limitGuestIp(db, request, "join");
    const guest = await findGuestSession(db, guestCookie(request));
    if (!guest) throw new QueueApiError(409, "guest_session_required", "Start a browser session, then try again.");
    await enforceRateLimit(db, `guest:join:session:${guest}`, 10);

    const { data, error } = await db.rpc("create_guest_ticket", {
      p_office: office,
      p_guest: guest,
      p_label: nameOrId,
      p_token: token,
    });
    if (error) throwRpcError(error);
    if (!data) throw new Error("Missing guest ticket result");
    return queueJson(data);
  } catch (error) {
    return queueError(error, "POST /api/guest/tickets");
  }
}
