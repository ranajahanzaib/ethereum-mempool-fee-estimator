import type { Metadata } from "next";
import "./globals.css";
import { Providers } from "./providers";
import { PreferencesProvider } from "./preferences-provider";
import { WorkspaceShell } from "./workspace-shell";

export const metadata: Metadata = {
  title: "BlockSignal — Ethereum Inclusion Intelligence",
  description: "Understand the queue. Predict inclusion.",
};

export default function RootLayout({
  children,
}: Readonly<{ children: React.ReactNode }>) {
  return (
    <html lang="en">
      <body><PreferencesProvider><Providers><WorkspaceShell>{children}</WorkspaceShell></Providers></PreferencesProvider></body>
    </html>
  );
}
