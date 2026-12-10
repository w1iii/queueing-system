import { actOnWindow, type WindowContext } from "@/app/lib/staff-window-api";

export async function POST(request: Request, context: WindowContext) {
  return actOnWindow(request, context, "recall");
}
