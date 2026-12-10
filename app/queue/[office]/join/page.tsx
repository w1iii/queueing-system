import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { Suspense } from "react";
import { isOfficeSlug } from "@/app/lib/student-queue-types";
import { JoinOffice } from "@/app/student/student-pages";

export const metadata: Metadata = { title: "Join Queue — Campus Queue" };

async function JoinRoute({ params }: Pick<PageProps<"/queue/[office]/join">, "params">) {
  const { office } = await params;
  if (!isOfficeSlug(office)) notFound();
  return <JoinOffice key={office} office={office} />;
}

export default function Page({ params }: PageProps<"/queue/[office]/join">) {
  return (
    <Suspense fallback={<p role="status" className="mx-auto p-6">Loading office…</p>}>
      <JoinRoute params={params} />
    </Suspense>
  );
}
