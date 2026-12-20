"use client";

import { ArrowUpRight, AtSign, Mail, Radio } from "lucide-react";
import type { BriefCategory, DailyBriefSnapshotSection } from "@/lib/types";
import { useLocalPreference } from "@/components/use-local-preference";
import styles from "./daily-snapshot.module.css";

const labels = { industry: "Industry", mentions: "Mentions", newsletters: "Newsletters" };
const icons = { industry: Radio, mentions: AtSign, newsletters: Mail };

type Reading = { mode: "headlines" | "summaries"; category: string };
const defaultReading: Reading = { mode: "summaries", category: "all" };
function normalizeReading(v: unknown): Reading {
 const value = v as Partial<Reading> | null;
 return { mode: value?.mode === "headlines" ? "headlines" : "summaries", category: ["industry", "mentions", "newsletters"].includes(value?.category || "") ? value!.category! : "all" };
}
export function DailySnapshot({ sections, onOpen }: {
  sections: DailyBriefSnapshotSection[];
  onOpen: (category: BriefCategory) => void;
}) {
  const [reading, setReading] = useLocalPreference("brief-reading-v1", defaultReading, normalizeReading);
  return <div><div className="brief-reading-controls"><label>Reading mode<select value={reading.mode} onChange={e => setReading({ ...reading, mode: e.target.value as Reading["mode"] })}><option value="summaries">Concise summaries</option><option value="headlines">Headlines only</option></select></label><label>Section<select value={reading.category} onChange={e => setReading({ ...reading, category: e.target.value })}><option value="all">All sections</option>{sections.map(s => <option key={s.category} value={s.category}>{labels[s.category]}</option>)}</select></label><span>Saved queues · refresh sources in each tab for new coverage</span></div><div className={styles.grid}>
    {sections.filter(section => reading.category === "all" || section.category === reading.category).map((section) => {
      const Icon = icons[section.category];
      return <section className={`${styles.section} ${styles[section.category]}`} key={section.category}>
        <div className={styles.header}>
          <span className={styles.icon}><Icon size={16} /></span>
          <div><h3>{labels[section.category]}</h3><span>Top {section.requestedCount} · {section.availableCount} available</span></div>
          <button type="button" onClick={() => onOpen(section.category)} aria-label={`Open ${labels[section.category]}`}><ArrowUpRight size={18} /></button>
        </div>
        {section.items.length ? <ol className={styles.list}>
          {section.items.map((item, index) => <li key={item.id}>
            <span className={styles.number}>{String(index + 1).padStart(2, "0")}</span>
            <div>
              <a href={item.url} target="_blank" rel="noreferrer">{item.title}</a>
              {reading.mode === "summaries" && <p>{item.summary.length > 240 ? item.summary.slice(0, 237) + "…" : item.summary}</p>}
              <small>{item.source}{item.publishedAt ? ` · ${new Date(item.publishedAt).toLocaleString()}` : " · Publication time unavailable"}</small>
              <small>{item.summaryKind === "generated" ? "Generated summary · verify against the original" : "Source excerpt / locally selected summary"}</small>
              {item.relevanceReason && <details><summary>Why this is in your brief</summary><p>{item.relevanceReason}</p></details>}
            </div>
          </li>)}
        </ol> : <div className={styles.empty}>
          <b>{section.configured ? "Nothing new in this queue" : "No saved results yet"}</b>
          <p>{section.configured ? "Archived stories stay out of your brief." : "Add your sources or run the first refresh in this tab."}</p>
        </div>}
        <div className={styles.footer}>
          <span>{section.checkedAt && Number.isFinite(Date.parse(section.checkedAt)) ? `${section.stale ? "Stale · last checked" : "Checked"} ${new Date(section.checkedAt).toLocaleString()}` : "No reliable refresh timestamp"}</span>
          <button type="button" onClick={() => onOpen(section.category)}>See all <ArrowUpRight size={12} /></button>
        </div>
      </section>;
    })}
  </div></div>;
}
