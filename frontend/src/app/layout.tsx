import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "Overlock — Core State Ledger Dashboard",
  description:
    "Real-time concurrency stress-testing, WebSocket event telemetry, and ACID integrity auditing for the Overlock inventory allocation engine.",
};

export default function RootLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <html lang="en" className="dark">
      <body className="min-h-screen antialiased">{children}</body>
    </html>
  );
}
