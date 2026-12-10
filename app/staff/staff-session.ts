export type StaffProfile = {
  role: "staff" | "admin";
  serviceId: number | null;
  serviceName: string | null;
  windowId: string | null;
};

export class StaffRequestError extends Error {
  constructor(readonly status: number) {
    super(`Staff request failed (${status})`);
  }
}

export async function staffRequest<T>(path: string, token: string, signal?: AbortSignal): Promise<T> {
  const response = await fetch(path, {
    headers: { Authorization: `Bearer ${token}` },
    cache: "no-store",
    signal,
  });
  if (!response.ok) throw new StaffRequestError(response.status);
  return response.json();
}

export function getStaffProfile(token: string, signal?: AbortSignal) {
  return staffRequest<StaffProfile>("/api/staff/me", token, signal);
}
