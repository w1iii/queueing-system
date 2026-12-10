import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { Suspense } from "react";
import { TicketDetail } from "@/app/student/student-pages";

export const metadata: Metadata = { title: "Your Queue Ticket — Campus Queue" };

async function TicketRoute({ params }: Pick<PageProps<"/tickets/[id]">, "params">) {
  const { id } = await params;
  if (!/^[1-9]\d{0,18}$/.test(id)) notFound();
  return <TicketDetail key={id} id={id} />;
}

export default function Page({ params }: PageProps<"/tickets/[id]">) {
  return (
    <Suspense fallback={<p role="status" className="mx-auto p-6">Loading ticket…</p>}>
      <TicketRoute params={params} />
    </Suspense>
  );
}
