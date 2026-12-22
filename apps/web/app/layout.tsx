import type { Metadata, Viewport } from "next";
import { GeistMono } from "geist/font/mono";
import { GeistSans } from "geist/font/sans";
import type { ReactNode } from "react";
import { Toaster } from "@/components/toaster";
import { WakingNotice } from "@/components/waking-notice";
import "./globals.css";

export const metadata: Metadata = {
  title: { default: "Mirro: the whiteboard everyone sees at once", template: "%s · Mirro" },
  description:
    "An infinite whiteboard for retros, brainstorms and system design. Edit together, keep working offline, and let the AI facilitator sort the notes.",
};

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  themeColor: "#f7faf9",
};

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="en" className={`${GeistSans.variable} ${GeistMono.variable} h-full antialiased`}>
      <body className="flex min-h-full flex-col">
        {children}
        <WakingNotice />
        <Toaster />
      </body>
    </html>
  );
}
