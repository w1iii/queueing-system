import type { Metadata } from "next";
import StaffLoginForm from "./staff-login-form";
import styles from "../staff.module.css";

export const metadata: Metadata = { title: "Staff Sign In — Campus Queue" };

export default function StaffLoginPage() {
  return (
    <main className="flex min-h-dvh items-center justify-center px-6 py-8">
      <article
        className={`${styles.ticket} relative flex w-full max-w-md flex-col gap-6 rounded-2xl border-2 border-(--staff-primary) bg-white px-6 py-8`}
        aria-labelledby="staff-login-title"
      >
        <header className="flex flex-col gap-1 text-center">
          <p className="text-[11px]/4 font-semibold tracking-[0.75px] text-(--staff-primary) uppercase">
            Campus Queue · Staff Portal
          </p>
          <h1 id="staff-login-title" className={`${styles.heading} text-[28px]/[34px] font-semibold tracking-[-0.5px] text-balance`}>
            Staff Sign In
          </h1>
          <p className="text-sm/5 text-pretty text-(--staff-muted)">
            Sign in to manage your office’s windows and live queue.
          </p>
        </header>
        <StaffLoginForm />
      </article>
    </main>
  );
}
