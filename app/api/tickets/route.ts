import { isIP } from "node:net";
import {
  authenticate,
  enforceRateLimit,
  QueueApiError,
  queueError,
  queueJson,
  readJson,
  throwRpcError,
} from "@/app/lib/queue-api";

const uuidPattern = /^[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}$/i;
const maxInt = 2_147_483_647;

type TicketRow = {
  out_id: string;
  out_number: number;
  out_status: string;
  out_window: number | null;
  out_ahead: number;
};

export async function POST(request: Request) {
  try {
    const { user, db } = await authenticate(request);
    const { serviceId, token } = await readJson(request);
    if (
      typeof serviceId !== "number" || !Number.isInteger(serviceId) ||
      serviceId < 1 || serviceId > maxInt
    ) {
      throw new QueueApiError(400, "invalid_service_id", "A valid serviceId is required.");
    }
    if (typeof token !== "string" || !uuidPattern.test(token)) {
      throw new QueueApiError(400, "invalid_token", "token must be a UUID.");
    }
    if (!user.email || !user.email_confirmed_at) {
      throw new QueueApiError(403, "student_required", "Use a confirmed school email.");
    }

    // Only trust the IP header set by Vercel, never a local caller's headers.
    if (process.env.VERCEL === "1") {
      const ip = request.headers.get("x-vercel-forwarded-for");
      if (!ip || !isIP(ip)) throw new Error("Missing trusted client IP");
      await enforceRateLimit(db, `ticket:create:ip:${ip}`, 100);
    }

    const { data: student, error: studentError } = await db
      .from("students")
      .select("student_id")
      .eq("email", user.email.toLowerCase())
      .maybeSingle<{ student_id: string }>();
    if (studentError) throw studentError;
    if (!student) {
      throw new QueueApiError(403, "student_required", "Use a confirmed school email.");
    }

    await enforceRateLimit(db, `ticket:create:student:${student.student_id}`, 10);
    const { data: ticket, error } = await db.rpc("create_ticket", {
      p_service: serviceId,
      p_student: student.student_id,
      p_token: token,
    })
      .select("out_id::text,out_number,out_status,out_window,out_ahead")
      .single<TicketRow>();
    if (error) throwRpcError(error);
    if (!ticket) throw new Error("Missing ticket result");

    return queueJson({
      id: ticket.out_id,
      number: ticket.out_number,
      status: ticket.out_status,
      window: ticket.out_window,
      ahead: ticket.out_ahead,
    });
  } catch (error) {
    return queueError(error, "POST /api/tickets");
  }
}
