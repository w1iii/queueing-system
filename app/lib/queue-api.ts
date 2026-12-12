import "server-only";

import { createClient, type SupabaseClient } from "@supabase/supabase-js";

const auth = {
  persistSession: false,
  autoRefreshToken: false,
  detectSessionInUrl: false,
};

const noStore = { "Cache-Control": "no-store" };
const maxBigint = "9223372036854775807";

export class QueueApiError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
    readonly retryAfter?: number,
  ) {
    super(message);
  }
}

export function serverQueueDb() {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const serviceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !serviceRoleKey) throw new Error("Missing server Supabase configuration");
  return createClient(url, serviceRoleKey, {
    auth,
    global: { fetch: (input, init) => fetch(input, { ...init, cache: "no-store" }) },
  });
}

export async function authenticate(request: Request) {
  const token = request.headers.get("authorization")
    ?.match(/^Bearer ([^\s,]+)$/i)?.[1];
  const unauthorized = new QueueApiError(401, "unauthorized", "Sign in first.");
  if (!token) throw unauthorized;

  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const publishableKey = process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY;
  const serviceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !publishableKey || !serviceRoleKey) {
    throw new Error("Missing Supabase environment variables");
  }

  const { data, error } = await createClient(url, publishableKey, { auth })
    .auth.getUser(token);
  if (error) {
    if (error.status === 400 || error.status === 401 || error.status === 403) {
      throw unauthorized;
    }
    throw error;
  }
  if (!data.user) throw unauthorized;

  return {
    user: data.user,
    // Never attach the caller's access token to the privileged client.
    db: createClient(url, serviceRoleKey, { auth }),
  };
}

export async function readJson(request: Request): Promise<Record<string, unknown>> {
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    throw new QueueApiError(400, "invalid_body", "Expected a JSON object.");
  }
  if (!body || typeof body !== "object" || Array.isArray(body)) {
    throw new QueueApiError(400, "invalid_body", "Expected a JSON object.");
  }
  return body as Record<string, unknown>;
}

export function readBigintId(value: unknown, name: "windowId" | "ticketId" | "noticeId"): string {
  const id = typeof value === "number" && Number.isSafeInteger(value)
    ? String(value)
    : value;
  if (
    typeof id !== "string" ||
    !/^[1-9]\d{0,18}$/.test(id) ||
    (id.length === maxBigint.length && id > maxBigint)
  ) {
    throw new QueueApiError(400, "invalid_id", `${name} must be a positive ID.`);
  }
  return id;
}

export async function enforceRateLimit(db: SupabaseClient, key: string, max: number) {
  const { data, error } = await db.rpc("check_rate_limit", { p_key: key, p_max: max });
  if (error) throw error;
  if (data === false) {
    throw new QueueApiError(429, "rate_limited", "Too many requests.", 60);
  }
  if (data !== true) throw new Error("Missing rate-limit result");
}

const rpcErrors: Record<string, [status: number, message: string, retryAfter?: number]> = {
  already_queued: [409, "You already have an active ticket for this office."],
  guest_session_required: [409, "Browser session expired. Try again to start a new session."],
  invalid_guest_label: [400, "Enter a name or ID of up to 80 characters."],
  token_conflict: [409, "This token belongs to a different request."],
  office_closed: [409, "This office is closed."],
  joins_paused: [409, "This office is temporarily not accepting new tickets."],
  invalid_notice: [400, "Enter a message of up to 240 characters on one line."],
  notice_not_found: [404, "Notice not found."],
  invalid_service: [404, "Office not found."],
  window_not_found: [404, "Window not found."],
  not_staff: [403, "Forbidden."],
  forbidden: [403, "Forbidden."],
  window_busy: [409, "Finish or skip the current ticket first."],
  window_not_owned: [409, "This window is not assigned to you."],
  window_unclaimed: [409, "This window is no longer occupied. Refresh and choose Occupy."],
  already_occupying: [409, "Release your current window before occupying another."],
  window_paused: [409, "Resume the window before calling a ticket."],
  no_waiting_tickets: [409, "No tickets are waiting."],
  no_active_ticket: [409, "This window has no active ticket."],
  ticket_changed: [409, "The current ticket changed. Refresh the queue."],
  recall_too_soon: [429, "Wait 10 seconds between calls.", 10],
};

export function throwRpcError(error: { code: string; message: string }): never {
  if (error.code === "P0001" && Object.hasOwn(rpcErrors, error.message)) {
    const [status, message, retryAfter] = rpcErrors[error.message];
    const code = error.message === "not_staff" ? "forbidden" : error.message;
    throw new QueueApiError(status, code, message, retryAfter);
  }
  throw error;
}

export function queueJson(body: unknown) {
  return Response.json(body, { headers: noStore });
}

export function queueNoContent() {
  return new Response(null, { status: 204, headers: noStore });
}

export function queueError(error: unknown, route: string) {
  if (error instanceof QueueApiError) {
    const headers = new Headers(noStore);
    if (error.status === 401) headers.set("WWW-Authenticate", "Bearer");
    if (error.retryAfter) headers.set("Retry-After", String(error.retryAfter));
    return Response.json({ code: error.code, message: error.message }, {
      status: error.status,
      headers,
    });
  }
  // Database error details may include student IDs or retry tokens.
  const code = error && typeof error === "object" && "code" in error
    ? error.code
    : undefined;
  console.error(`${route} failed`, typeof code === "string" ? code : "");
  return Response.json({ code: "internal_error", message: "Internal server error." }, {
    status: 500,
    headers: noStore,
  });
}
