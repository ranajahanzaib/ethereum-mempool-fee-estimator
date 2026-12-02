import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "BlockSignal — Ethereum Inclusion Intelligence",
  description: "Understand the queue. Predict inclusion.",
};

export default function RootLayout({
  children,
}: Readonly<{ children: React.ReactNode }>) {
  return (
    <html lang="en">
      <body>{children}</body>
    </html>
  );
}
