export type StaffProfile = {
  role: "staff" | "admin";
  serviceId: number | null;
  serviceName: string | null;
  windowId: string | null;
};

export class StaffRequestError extends Error {
  constructor(readonly status: number, message = `Staff request failed (${status})`) {
    super(message);
  }
}

export async function staffRequest<T>(
  path: string,
  token: string,
  options: { signal?: AbortSignal; method?: "POST" | "PATCH"; body?: object } = {},
): Promise<T> {
  const response = await fetch(path, {
    method: options.method,
    headers: {
      Authorization: `Bearer ${token}`,
      ...(options.body && { "Content-Type": "application/json" }),
    },
    cache: "no-store",
    body: options.body ? JSON.stringify(options.body) : undefined,
    signal: options.signal,
  });
  if (!response.ok) {
    const error = await response.json().catch(() => null);
    throw new StaffRequestError(response.status, typeof error?.message === "string" ? error.message : undefined);
  }
  if (response.status === 204) return undefined as T;
  return response.json();
}

export function getStaffProfile(token: string, signal?: AbortSignal) {
  return staffRequest<StaffProfile>("/api/staff/me", token, { signal });
}
