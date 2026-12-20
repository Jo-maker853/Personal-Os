"use client";
import type { ReactNode } from "react";
import { UnifiedNavBar } from "./UnifiedNavBar";
import { MobileTabBar } from "./mobile-tab-bar";
import { ControlSessionProvider } from "@/components/control-session";
export interface AppShellProps { children: ReactNode }
export function AppShell({ children }: AppShellProps) {
 return <ControlSessionProvider><div className="experience-shell"><a className="skip-navigation" href="#workspace-content">Skip to workspace</a><UnifiedNavBar /><div id="workspace-content" tabIndex={-1}>{children}</div><footer className="experience-footer"><span>AGENTIC OS · Local workspace</span><span>Jarvis holds full owner-authorized device access</span></footer></div><MobileTabBar /></ControlSessionProvider>;
}
