import "server-only";

import {
  authenticate,
  enforceRateLimit,
  QueueApiError,
  queueError,
  queueNoContent,
  readBigintId,
  readJson,
  throwRpcError,
} from "@/app/lib/queue-api";

export type WindowContext = { params: Promise<{ id: string }> };

export async function updateWindow(request: Request, { params }: WindowContext) {
  try {
    const { user, db } = await authenticate(request);
    const windowId = readBigintId((await params).id, "windowId");
    const { status, requireClaim } = await readJson(request);
    if (status !== "available" && status !== "closed") {
      throw new QueueApiError(400, "invalid_status", "Use available or closed.");
    }
    if (requireClaim !== undefined && typeof requireClaim !== "boolean") {
      throw new QueueApiError(400, "invalid_body", "requireClaim must be a boolean.");
    }

    const { error } = await db.rpc("set_window_status", {
      p_window: windowId,
      p_user: user.id,
      p_status: status,
      p_require_claim: requireClaim ?? false,
    });
    if (error) throwRpcError(error);
    return queueNoContent();
  } catch (error) {
    return queueError(error, "PATCH /api/staff/windows/[id]");
  }
}

const windowCommands = {
  occupy: "occupy_window",
  release: "vacate_window",
  "call-next": "call_next_window",
} as const;

export async function commandWindow(request: Request, { params }: WindowContext) {
  try {
    const { user, db } = await authenticate(request);
    const windowId = readBigintId((await params).id, "windowId");
    const { action } = await readJson(request);
    if (action !== "occupy" && action !== "release" && action !== "call-next") {
      throw new QueueApiError(400, "invalid_action", "Use occupy, release, or call-next.");
    }
    await enforceRateLimit(db, `window:${action}:staff:${user.id}`, 30);
    const { error } = await db.rpc(windowCommands[action], { p_window: windowId, p_user: user.id });
    if (error) throwRpcError(error);
    return queueNoContent();
  } catch (error) {
    return queueError(error, "POST /api/staff/windows/[id]");
  }
}

export async function actOnWindow(
  request: Request,
  { params }: WindowContext,
  action: "done" | "skip" | "recall",
) {
  try {
    const { user, db } = await authenticate(request);
    const windowId = readBigintId((await params).id, "windowId");
    const { ticketId } = await readJson(request);
    const args = {
      p_window: windowId,
      p_user: user.id,
      p_ticket: readBigintId(ticketId, "ticketId"),
    };

    if (action !== "recall") {
      await enforceRateLimit(db, `window:release:staff:${user.id}`, 30);
    }
    const { error } = action === "recall"
      ? await db.rpc("recall_window", args)
      : await db.rpc("release_window", { ...args, p_action: action });
    if (error) throwRpcError(error);
    return queueNoContent();
  } catch (error) {
    return queueError(error, `POST /api/staff/windows/[id]/${action}`);
  }
}
