"use client";

import { useRef, useState, type FormEvent } from "react";
import { useRouter } from "next/navigation";
import { getBrowserSupabase } from "@/app/lib/supabase";
import { getStaffProfile, StaffRequestError } from "../staff-session";

const labelClass = "text-[11px]/4 font-semibold tracking-[0.75px] text-(--staff-muted) uppercase";
const inputClass = "w-full rounded-xl border border-(--staff-outline) bg-(--staff-field) px-4 py-2 text-base placeholder:text-[#687168] focus:border-(--staff-primary) focus:ring-1 focus:ring-(--staff-primary) focus:outline-none sm:text-sm/5";

function PasswordIcon({ visible }: { visible: boolean }) {
  return (
    <svg aria-hidden="true" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
      <path d="M2 12s3.5-6 10-6 10 6 10 6-3.5 6-10 6-10-6-10-6Z" />
      <circle cx="12" cy="12" r="2.5" />
      {visible && <path d="m3 3 18 18" />}
    </svg>
  );
}

export default function StaffLoginForm() {
  const router = useRouter();
  const emailInput = useRef<HTMLInputElement>(null);
  const passwordInput = useRef<HTMLInputElement>(null);
  const submitting = useRef(false);
  const [visible, setVisible] = useState(false);
  const [showHelp, setShowHelp] = useState(false);
  const [pending, setPending] = useState(false);
  const [problem, setProblem] = useState<{
    message: string;
    field?: "email" | "password";
  } | null>(null);

  async function signIn(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (submitting.current) return;

    const email = emailInput.current?.value.trim() ?? "";
    const password = passwordInput.current?.value ?? "";
    if (!email || emailInput.current?.validity.typeMismatch) {
      setProblem({ message: "Enter a valid staff email address.", field: "email" });
      emailInput.current?.focus();
      return;
    }
    if (!password) {
      setProblem({ message: "Enter your password.", field: "password" });
      passwordInput.current?.focus();
      return;
    }

    submitting.current = true;
    setPending(true);
    setProblem(null);
    setVisible(false);
    let navigating = false;

    try {
      const supabase = getBrowserSupabase();
      const { data, error } = await supabase.auth.signInWithPassword({ email, password });
      if (error) {
        const message = error.status === 429
          ? "Too many sign-in attempts. Wait a moment and try again."
          : error.code === "invalid_credentials" || error.code === "email_not_confirmed"
            ? "Couldn’t sign in with that email and password."
            : "Sign-in is temporarily unavailable. Try again.";
        setProblem({ message });
        return;
      }
      if (!data.session) throw new Error("Missing sign-in session");

      try {
        await getStaffProfile(data.session.access_token);
      } catch (error) {
        // A valid Supabase session does not grant access to the staff portal.
        if (error instanceof StaffRequestError && (error.status === 401 || error.status === 403)) {
          await supabase.auth.signOut({ scope: "local" });
          setProblem({
            message: error.status === 403
              ? "This account doesn’t have staff portal access. Contact your campus administrator."
              : "Your session expired. Sign in again.",
          });
          return;
        }
        throw error;
      }

      router.replace("/staff");
      navigating = true;
    } catch {
      setProblem({ message: "Couldn’t verify staff access. Try signing in again." });
    } finally {
      if (!navigating) {
        submitting.current = false;
        setPending(false);
      }
    }
  }

  return (
    <form method="post" className="flex flex-col gap-4" noValidate onSubmit={signIn} aria-busy={pending}>
      <div className="flex flex-col gap-1">
        <label htmlFor="staff-email" className={labelClass}>Staff email</label>
        <input
          ref={emailInput}
          id="staff-email"
          name="email"
          type="email"
          autoComplete="email"
          autoCapitalize="none"
          spellCheck={false}
          required
          placeholder="name@campus.edu"
          className={inputClass}
          aria-invalid={problem?.field === "email" || undefined}
          aria-describedby={problem?.field === "email" ? "staff-login-error" : undefined}
        />
      </div>
      <div className="flex flex-col gap-1">
        <div className="flex flex-wrap items-center justify-between gap-x-2 gap-y-1">
          <label htmlFor="staff-password" className={labelClass}>Password</label>
          <button
            type="button"
            aria-controls="staff-password-help"
            aria-expanded={showHelp}
            onClick={() => setShowHelp((shown) => !shown)}
            className="rounded text-[11px]/4 font-semibold tracking-[0.75px] text-(--staff-primary) hover:underline focus-visible:outline-2 focus-visible:outline-offset-2"
          >
            Forgot password?
          </button>
        </div>
        <div className="relative">
          <input
            ref={passwordInput}
            id="staff-password"
            name="password"
            type={visible ? "text" : "password"}
            autoComplete="current-password"
            required
            placeholder="Enter your password"
            className={`${inputClass} pr-12`}
            aria-invalid={problem?.field === "password" || undefined}
            aria-describedby={problem?.field === "password" ? "staff-login-error" : undefined}
          />
          <button
            type="button"
            aria-label={visible ? "Hide password" : "Show password"}
            onClick={() => setVisible((shown) => !shown)}
            className="absolute inset-y-0 right-1 my-auto grid size-9 place-items-center rounded-full text-(--staff-muted) hover:bg-[#e7e9e3] focus-visible:outline-2 focus-visible:outline-(--staff-primary)"
          >
            <PasswordIcon visible={visible} />
          </button>
        </div>
      </div>

      <p id="staff-password-help" hidden={!showHelp} className="text-sm/5 text-(--staff-muted)">
        Contact your campus administrator to reset your staff password.
      </p>
      {problem && <p id="staff-login-error" className="text-sm/5 text-(--staff-error)" role="alert">{problem.message}</p>}

      <div className="border-t border-dashed border-(--staff-outline) pt-2">
        <button
          type="submit"
          disabled={pending}
          className="inline-flex w-full items-center justify-center gap-1 rounded-full bg-(--staff-primary) px-8 py-4 text-[15px]/5 font-semibold tracking-[0.25px] text-white transition-colors duration-150 hover:bg-(--staff-primary-hover) focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-(--staff-primary) active:opacity-90 disabled:cursor-wait disabled:opacity-70"
        >
          {pending ? "Signing in…" : "Sign In"}
          {!pending && (
            <svg aria-hidden="true" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
              <path d="M4 12h15m-6-6 6 6-6 6" />
            </svg>
          )}
        </button>
      </div>
    </form>
  );
}
