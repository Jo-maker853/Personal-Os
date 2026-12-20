"use client";

import { useState } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { Bot, Briefcase, LayoutDashboard, LayoutGrid, MonitorPlay } from "lucide-react";

// The single mobile chrome: at most five primary destinations plus a More
// sheet. Secondary sections live here instead of a second in-page nav row.
const PRIMARY: Array<{ href: string; label: string; icon: typeof Bot }> = [
  { href: "/", label: "Today", icon: LayoutDashboard },
  { href: "/jarvis", label: "Jarvis", icon: Bot },
  { href: "/computer-use", label: "Control", icon: MonitorPlay },
  { href: "/work", label: "Work", icon: Briefcase },
];

const SECONDARY: Array<[string, string]> = [
  ["/missions", "Missions"],
  ["/operations", "Operations"],
  ["/intelligence", "Industry"],
  ["/remote", "Remote"],
  ["/codex", "Codex Studio"],
  ["/expenses", "Expenses"],
  ["/media", "Media"],
];

export function MobileTabBar() {
  const pathname = usePathname();
  const [moreOpen, setMoreOpen] = useState(false);
  const secondaryActive = SECONDARY.some(([href]) => pathname === href);

  return (
    <>
      {moreOpen && <div className="mobile-sheet-backdrop" onClick={() => setMoreOpen(false)} aria-hidden="true" />}
      {moreOpen && (
        <div className="mobile-more-sheet" role="dialog" aria-label="More destinations">
          {SECONDARY.map(([href, label]) => (
            <Link key={href} href={href} onClick={() => setMoreOpen(false)} aria-current={pathname === href ? "page" : undefined}>
              {label}
            </Link>
          ))}
        </div>
      )}
      <nav className="mobile-tabbar" aria-label="Primary navigation">
        {PRIMARY.map(({ href, label, icon: Icon }) => (
          <Link key={href} href={href} className={pathname === href ? "active" : undefined} aria-current={pathname === href ? "page" : undefined}>
            <Icon size={19} aria-hidden="true" />
            <span>{label}</span>
          </Link>
        ))}
        <button onClick={() => setMoreOpen((v) => !v)} aria-expanded={moreOpen} className={secondaryActive || moreOpen ? "active" : undefined}>
          <LayoutGrid size={19} aria-hidden="true" />
          <span>More</span>
        </button>
      </nav>
    </>
  );
}
