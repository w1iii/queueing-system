import type { Metadata } from "next";
import { Suspense } from "react";
import CounterConsole from "./counter-console";

export const metadata: Metadata = { title: "Counter Console — Campus Queue" };

async function Window({ params }: Pick<PageProps<"/staff/windows/[id]">, "params">) {
  const { id } = await params;
  return <CounterConsole key={id} id={id} />;
}

export default function WindowPage({ params }: PageProps<"/staff/windows/[id]">) {
  return (
    <Suspense fallback={<p role="status" className="mx-auto max-w-5xl p-6">Loading counter console…</p>}>
      <Window params={params} />
    </Suspense>
  );
}
