import {
  authenticate,
  enforceRateLimit,
  QueueApiError,
  queueError,
  queueNoContent,
  readBigintId,
  readJson,
  throwRpcError,
} from "@/app/lib/queue-api";
import { readStaffServiceId } from "@/app/lib/staff-queue-api";
import { noticeMessageMax } from "@/app/lib/student-queue-types";

function readOfficeId(value: unknown) {
  return readStaffServiceId(typeof value === "number" ? String(value) : "")!;
}

export async function POST(request: Request) {
  try {
    const { user, db } = await authenticate(request);
    const body = await readJson(request);
    await enforceRateLimit(db, `admin:queue:${user.id}`, 30);

    switch (body.action) {
      case "publish-notice": {
        const serviceId = body.serviceId === null ? null : readOfficeId(body.serviceId);
        const message = typeof body.message === "string" ? body.message.trim() : "";
        if (!message || [...message].length > noticeMessageMax || /\p{Cc}/u.test(message)) {
          throw new QueueApiError(400, "invalid_notice", `Enter a message of up to ${noticeMessageMax} characters on one line.`);
        }
        const { error } = await db.rpc("publish_queue_notice", {
          p_user: user.id, p_service: serviceId, p_message: message,
        });
        if (error) throwRpcError(error);
        break;
      }
      case "clear-notice": {
        const { error } = await db.rpc("clear_queue_notice", {
          p_user: user.id, p_notice: readBigintId(body.noticeId, "noticeId"),
        });
        if (error) throwRpcError(error);
        break;
      }
      case "set-joins-paused": {
        const serviceId = readOfficeId(body.serviceId);
        if (typeof body.paused !== "boolean") {
          throw new QueueApiError(400, "invalid_action", "A pause or resume choice is required.");
        }
        const { error } = await db.rpc("set_queue_joins_paused", {
          p_user: user.id, p_service: serviceId, p_paused: body.paused,
        });
        if (error) throwRpcError(error);
        break;
      }
      default:
        throw new QueueApiError(400, "invalid_action", "Choose a supported admin action.");
    }
    return queueNoContent();
  } catch (error) {
    return queueError(error, "POST /api/admin/queue");
  }
}
