import type { Metadata } from "next";
import { YourTickets } from "@/app/student/student-pages";

export const metadata: Metadata = { title: "Your Tickets — Campus Queue" };

export default function Page() {
  return <YourTickets />;
}
