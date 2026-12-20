"use client";
import type { IndustryPreferences } from "@/lib/industry-preferences";

export function IndustryControls({ value, onChange, topics, sources, count, total, checkedAt, onConfigure }: {
  value: IndustryPreferences; onChange: (value: IndustryPreferences) => void;
  topics: string[]; sources: string[]; count: number; total: number; checkedAt?: string; onConfigure: () => void;
}) {
  const patch = (next: Partial<IndustryPreferences>) => onChange({ ...value, ...next });
  return <section className="intel-controls" aria-label="Personalize Industry">
    <div className="intel-control-grid">
      <label>Collection<select value={value.channel} onChange={e => patch({ channel: e.target.value as IndustryPreferences["channel"] })}><option value="all">All collections</option><option value="watched">Watched websites</option><option value="topics">Topic discovery</option></select></label>
      <label>Topic<select value={value.topic} onChange={e => patch({ topic: e.target.value })}><option value="">All topics</option>{topics.map(t => <option key={t}>{t}</option>)}</select></label>
      <label>Publisher<select value={value.source} onChange={e => patch({ source: e.target.value })}><option value="">All publishers</option>{sources.map(s => <option key={s}>{s}</option>)}</select></label>
      <label>Reading layout<select value={value.density} onChange={e => patch({ density: e.target.value as IndustryPreferences["density"] })}><option value="comfortable">Comfortable</option><option value="compact">Compact</option></select></label>
    </div>
    <details><summary>Personalize your reading priorities</summary>
      <label>Boost interests (comma separated)<input value={value.interests} maxLength={500} onChange={e => patch({ interests: e.target.value })} placeholder="Security, research, product launches" /></label>
      <label>Exclude words or phrases (comma separated)<input value={value.exclusions} maxLength={500} onChange={e => patch({ exclusions: e.target.value })} placeholder="Sponsored, giveaways" /></label>
      <p>Interests and exclusions apply to published text. Region, language, and news-versus-opinion metadata are not supplied reliably by these feeds; use specific sources or topic terms rather than inferred labels.</p>
      <fieldset><legend>Hide publishers from this view</legend><div className="intel-source-choices">{sources.map(source => <label key={source}><input type="checkbox" checked={value.hiddenSources.includes(source)} onChange={e => patch({ hiddenSources: e.target.checked ? [...value.hiddenSources, source] : value.hiddenSources.filter(s => s !== source) })} />{source}</label>)}</div></fieldset>
      <button className="button button-ghost" onClick={onConfigure}>Manage collection topics and sources</button>
    </details>
    <div className="intel-result-status" role="status"><span>{count} matching stories · {total} in this queue</span><span>{checkedAt ? `Sources checked ${new Date(checkedAt).toLocaleString()}` : "Awaiting source check"}</span><button onClick={() => patch({ topic: "", source: "", channel: "all", hiddenSources: [], interests: "", exclusions: "" })}>Reset filters</button></div>
  </section>;
}
