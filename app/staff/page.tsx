import type { Metadata } from "next";
import StaffPortal from "./staff-portal";

export const metadata: Metadata = { title: "Staff Queue — Campus Queue" };

export default function StaffPage() {
  return <StaffPortal />;
}
