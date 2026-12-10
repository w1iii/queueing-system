import { updateWindow, type WindowContext } from "@/app/lib/staff-window-api";

export async function PATCH(request: Request, context: WindowContext) {
  return updateWindow(request, context);
}
