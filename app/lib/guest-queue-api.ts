import "server-only";

import { createHash, randomBytes } from "node:crypto";
import { isIP } from "node:net";
import type { SupabaseClient } from "@supabase/supabase-js";
import { type NextRequest, NextResponse } from "next/server";
import { enforceRateLimit, QueueApiError } from "./queue-api";

const secureCookie = process.env.NODE_ENV === "production";
const cookieName = secureCookie ? "__Host-campus_queue_guest" : "campus_queue_guest";

function fingerprint(value: string) {
  return createHash("sha256").update(value).digest("hex");
}

export function assertGuestWrite(request: NextRequest) {
  const origin = request.headers.get("origin");
  const site = request.headers.get("sec-fetch-site");
  if ((origin && origin !== request.nextUrl.origin) || (site && site !== "same-origin" && site !== "none")) {
    throw new QueueApiError(403, "cross_origin_request", "Open Campus Queue to make this request.");
  }
  if (request.headers.get("content-type")?.split(";")[0].trim().toLowerCase() !== "application/json") {
    throw new QueueApiError(415, "invalid_content_type", "Expected application/json.");
  }
}

export function guestCookie(request: NextRequest) {
  const value = request.cookies.get(cookieName)?.value;
  return value && /^[A-Za-z0-9_-]{43}$/.test(value) ? value : null;
}

export async function findGuestSession(db: SupabaseClient, value: string | null) {
  if (!value) return null;
  const { data, error } = await db.from("guest_sessions")
    .select("id")
    .eq("secret_hash", fingerprint(value))
    .gt("expires_at", new Date().toISOString())
    .maybeSingle<{ id: string }>();
  if (error) throw error;
  return data?.id ?? null;
}

export async function limitGuestIp(db: SupabaseClient, request: NextRequest, action: "join" | "session") {
  // Do not trust caller-supplied forwarding headers on other hosts.
  if (process.env.VERCEL !== "1") return;
  const ip = request.headers.get("x-vercel-forwarded-for");
  if (!ip || !isIP(ip)) throw new Error("Missing trusted client IP");
  await enforceRateLimit(db, `guest:${action}:ip:${fingerprint(ip)}`, 100);
}

export async function startGuestSession(db: SupabaseClient, request: NextRequest) {
  const response = new NextResponse(null, { status: 204, headers: { "Cache-Control": "no-store" } });
  if (await findGuestSession(db, guestCookie(request))) return response;
  await limitGuestIp(db, request, "session");

  const value = randomBytes(32).toString("base64url");
  const { data, error } = await db.from("guest_sessions").insert({
    secret_hash: fingerprint(value),
  }).select("expires_at").single<{ expires_at: string }>();
  if (error) throw error;

  response.cookies.set(cookieName, value, {
    httpOnly: true,
    sameSite: "lax",
    secure: secureCookie,
    path: "/",
    expires: new Date(data.expires_at),
  });
  return response;
}
