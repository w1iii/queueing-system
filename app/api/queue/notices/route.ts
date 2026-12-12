import { connection } from "next/server";
import { queueError, queueJson, serverQueueDb } from "@/app/lib/queue-api";

export async function GET() {
  await connection();
  try {
    const { data, error } = await serverQueueDb().rpc("active_queue_notices", {
      p_public_only: true,
    });
    if (error) throw error;
    return queueJson(data);
  } catch (error) {
    return queueError(error, "GET /api/queue/notices");
  }
}
