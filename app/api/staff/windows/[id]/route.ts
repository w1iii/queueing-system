import { connection } from "next/server";
import { queueError, queueJson, readBigintId } from "@/app/lib/queue-api";
import { getStaffQueue } from "@/app/lib/staff-queue-api";
import { commandWindow, updateWindow, type WindowContext } from "@/app/lib/staff-window-api";

export async function GET(request: Request, { params }: WindowContext) {
  await connection();
  try {
    const windowId = readBigintId((await params).id, "windowId");
    return queueJson(await getStaffQueue(request, null, windowId));
  } catch (error) {
    return queueError(error, "GET /api/staff/windows/[id]");
  }
}

export async function POST(request: Request, context: WindowContext) {
  return commandWindow(request, context);
}

export async function PATCH(request: Request, context: WindowContext) {
  return updateWindow(request, context);
}
