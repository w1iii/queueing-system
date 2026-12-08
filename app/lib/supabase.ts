import { createClient } from "@supabase/supabase-js";

const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
const key = process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY;

if (!url || !key) {
  throw new Error("Missing Supabase URL or publishable key");
}
console.log("DATABASE CONNECTED - /lib/supabase.ts")

export const supabase = createClient(url, key);
