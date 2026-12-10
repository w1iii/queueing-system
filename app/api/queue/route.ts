import { createClient } from "@supabase/supabase-js";
import type { NextRequest } from "next/server";
import { QueueApiError, queueError, queueJson } from "@/app/lib/queue-api";

const maxInt = 2_147_483_647;

type PublicService = {
  id: number;
  name: string;
  is_open: boolean;
  windows: {
    number: number;
    status: "available" | "busy" | "closed";
    current_number: number;
  }[];
};

export async function GET(request: NextRequest) {
  const [id, ...extraIds] = request.nextUrl.searchParams.getAll("serviceId");

  try {
    if (!id || extraIds.length || !/^[1-9]\d{0,9}$/.test(id) || Number(id) > maxInt) {
      throw new QueueApiError(400, "invalid_service_id", "A valid serviceId is required.");
    }

    const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
    const key = process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY;
    if (!url || !key) throw new Error("Missing public Supabase configuration");

    // Use only anonymous read permissions, even if the caller sends a token.
    const db = createClient(url, key, {
      auth: {
        persistSession: false,
        autoRefreshToken: false,
        detectSessionInUrl: false,
      },
      global: {
        fetch: (input, init) => fetch(input, { ...init, cache: "no-store" }),
      },
    });
    const { data: service, error } = await db
      .from("services")
      .select("id,name,is_open,windows(number,status,current_number)")
      .eq("id", Number(id))
      .order("number", { referencedTable: "windows", ascending: true })
      .maybeSingle<PublicService>();
    if (error) throw error;
    if (!service) throw new QueueApiError(404, "service_not_found", "Office not found.");

    return queueJson({
      serviceId: service.id,
      serviceName: service.name,
      isOpen: service.is_open,
      windows: service.windows.map((window) => ({
        number: window.number,
        status: window.status,
        nowServing: window.status === "busy" ? window.current_number : null,
      })),
    });
  } catch (error) {
    return queueError(error, "GET /api/queue");
  }
}
