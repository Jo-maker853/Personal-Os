import type { Metadata, Viewport } from "next";
import "./globals.css";
import "./experience.css";
import { AppShell } from "@/components/layout/AppShell";

export const metadata: Metadata = {
  title: "Agentic OS // Autonomous Local-First Control Center",
  description: "Autonomous Local-First Agentic Operating System",
};

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  viewportFit: "cover",
};

// Inline before-paint script: applies the persisted theme (localStorage key
// "agentic-theme") to <html data-theme> so the first paint already uses the
// chosen palette instead of flashing the default. Plain string, no fetches.
// Must stay in sync with lib/theme-registry.ts.
const themeInitScript = `(function(){try{var t=localStorage.getItem("agentic-theme");var v=(t==="obsidian"||t==="aurora"||t==="nebula"||t==="cyber"||t==="nord"||t==="paper")?t:"obsidian";document.documentElement.dataset.theme=v;}catch(e){document.documentElement.dataset.theme="obsidian";}})();`;

export default function RootLayout({
  children,
}: Readonly<{ children: React.ReactNode }>) {
  return (
    <html lang="en" data-theme="obsidian" suppressHydrationWarning>
      <head>
        <script dangerouslySetInnerHTML={{ __html: themeInitScript }} />
      </head>
      <body>
        <AppShell>{children}</AppShell>
      </body>
    </html>
  );
}
