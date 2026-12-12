import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { connection, NextResponse } from "next/server";

const MAX_INT4 = 2_147_483_647;

const authOptions = {
  persistSession: false,
  autoRefreshToken: false,
  detectSessionInUrl: false,
};

const manilaDate = new Intl.DateTimeFormat("sv-SE", {
  timeZone: "Asia/Manila",
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
});

type Staff = { role: "staff" | "admin"; service_id: number | null };

class HttpError extends Error {
  constructor(readonly status: number, message: string) {
    super(message);
  }
}

function json(body: unknown, status = 200) {
  return NextResponse.json(body, {
    status,
    headers: { "Cache-Control": "no-store" },
  });
}

function getBearerToken(request: Request): string {
  const token = request.headers
    .get("authorization")
    ?.match(/^Bearer ([^\s,]+)$/i)?.[1];
  if (!token) throw new HttpError(401, "Unauthorized");
  return token;
}

function getConfig() {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const publishableKey = process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY;
  const serviceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !publishableKey || !serviceRoleKey) {
    throw new Error("Missing Supabase environment variables");
  }
  return { url, publishableKey, serviceRoleKey };
}

async function getUserId(
  url: string,
  publishableKey: string,
  token: string,
): Promise<string> {
  const client = createClient(url, publishableKey, { auth: authOptions });
  const { data, error } = await client.auth.getUser(token);

  if (error) {
    // Server-side or rate-limit failures are our problem, not the caller's.
    const { status } = error;
    if (!status || status >= 500 || status === 429) throw error;
    throw new HttpError(401, "Unauthorized");
  }
  if (!data.user) throw new HttpError(401, "Unauthorized");
  return data.user.id;
}

async function getActiveStaff(db: SupabaseClient, userId: string): Promise<Staff> {
  const { data, error } = await db
    .from("staff")
    .select("role, service_id")
    .eq("user_id", userId)
    .eq("is_active", true)
    .maybeSingle<Staff>();

  if (error) throw error;
  if (!data || (data.role !== "staff" && data.role !== "admin")) {
    throw new HttpError(403, "Forbidden");
  }
  // Regular staff must belong to an office. Admins pick one with ?serviceId=.
  if (data.role === "staff" && data.service_id === null) {
    throw new HttpError(403, "Forbidden");
  }
  return data;
}

function resolveServiceId(requested: string | null, staff: Staff): number {
  const isValidFormat = requested === null || /^[1-9]\d*$/.test(requested);
  const serviceId = requested === null ? staff.service_id : Number(requested);

  if (
    !isValidFormat ||
    serviceId === null ||
    !Number.isInteger(serviceId) ||
    serviceId <= 0 ||
    serviceId > MAX_INT4
  ) {
    throw new HttpError(400, "A valid serviceId is required");
  }
  if (staff.role === "staff" && staff.service_id !== serviceId) {
    throw new HttpError(403, "Forbidden");
  }
  return serviceId;
}

export async function GET(request: Request) {
  await connection();
  try {
    const token = getBearerToken(request);
    const { url, publishableKey, serviceRoleKey } = getConfig();

    const userId = await getUserId(url, publishableKey, token);

    // A separate client, so the caller's token is never used for privileged queries.
    const db = createClient(url, serviceRoleKey, { auth: authOptions });
    const staff = await getActiveStaff(db, userId);
    const serviceId = resolveServiceId(
      new URL(request.url).searchParams.get("serviceId"),
      staff,
    );

    const { data, error } = await db
      .from("tickets")
      .select("number, student_id")
      .eq("service_id", serviceId)
      .eq("date", manilaDate.format(new Date()))
      .eq("status", "waiting")
      .order("number", { ascending: true });

    if (error) throw error;
    return json(data);
  } catch (e) {
    if (e instanceof HttpError) return json({ message: e.message }, e.status);
    console.error("GET /api/staff/queue failed:", e);
    return json({ message: "Internal server error" }, 500);
  }
}
