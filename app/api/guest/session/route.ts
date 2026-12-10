import type { NextRequest } from "next/server";
import { assertGuestWrite, startGuestSession } from "@/app/lib/guest-queue-api";
import { queueError, serverQueueDb } from "@/app/lib/queue-api";

export async function POST(request: NextRequest) {
  try {
    assertGuestWrite(request);
    return await startGuestSession(serverQueueDb(), request);
  } catch (error) {
    return queueError(error, "POST /api/guest/session");
  }
}
