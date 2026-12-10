import { Instrument_Sans, Red_Hat_Display } from "next/font/google";
import type { ReactNode } from "react";
import styles from "./staff.module.css";

const instrumentSans = Instrument_Sans({
  subsets: ["latin"],
  variable: "--font-staff-body",
});

const redHatDisplay = Red_Hat_Display({
  subsets: ["latin"],
  variable: "--font-staff-heading",
});

export default function StaffLayout({ children }: { children: ReactNode }) {
  return (
    <div className={`${styles.portal} ${instrumentSans.variable} ${redHatDisplay.variable} flex-1`}>
      {children}
    </div>
  );
}
