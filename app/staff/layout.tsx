import { Instrument_Sans, Red_Hat_Display, Spline_Sans_Mono } from "next/font/google";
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

const splineSansMono = Spline_Sans_Mono({
  subsets: ["latin"],
  variable: "--font-staff-mono",
});

export default function StaffLayout({ children }: { children: ReactNode }) {
  return (
    <div className={`${styles.portal} ${instrumentSans.variable} ${redHatDisplay.variable} ${splineSansMono.variable} flex-1`}>
      {children}
    </div>
  );
}
