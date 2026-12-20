"use client";

import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { DeepWorkPanel } from "@/components/deep-work-panel";
import styles from "./deep-work-panel.module.css";

/** Shared mission workspace in chat, all voice modes and Computer Use. */
export function DeepWorkAccess({ className, source = "chat" }: { className?: string; source?: "chat" | "voice" | "work" }) {
  const [open, setOpen] = useState(false);
  const dialog = useRef<HTMLDialogElement>(null);
  const opener = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    const current = dialog.current;
    if (open) current?.showModal();
    return () => { current?.close(); };
  }, [open]);
  return <>
    <button ref={opener} type="button" className={className || "button button-ghost"} onClick={() => setOpen(true)} title="Plan, run and inspect long tasks">Deep Work</button>
    {open && createPortal(<dialog ref={dialog} className={styles.dwDialog} aria-label="Deep Work missions" onCancel={() => setOpen(false)} onClose={() => { setOpen(false); opener.current?.focus(); }}>
      <div className={styles.dwDialogHead}><strong>Deep Work</strong><button type="button" className="button button-ghost" onClick={() => setOpen(false)} aria-label="Close Deep Work">Close</button></div>
      <DeepWorkPanel source={source} />
    </dialog>, document.body)}
  </>;
}
