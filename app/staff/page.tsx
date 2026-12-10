import type { Metadata } from "next";
import { Suspense } from "react";
import StaffPortal from "./staff-portal";

export const metadata: Metadata = { title: "Staff Dashboard — Campus Queue" };

async function Dashboard({ searchParams }: Pick<PageProps<"/staff">, "searchParams">) {
  const { serviceId } = await searchParams;
  const officeId = typeof serviceId === "string" ? serviceId : null;
  return <StaffPortal key={officeId} officeId={officeId} />;
}

export default function StaffPage({ searchParams }: PageProps<"/staff">) {
  return (
    <Suspense fallback={<p role="status" className="mx-auto max-w-5xl p-6">Loading staff dashboard…</p>}>
      <Dashboard searchParams={searchParams} />
    </Suspense>
  );
}
