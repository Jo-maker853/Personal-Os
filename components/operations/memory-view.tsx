"use client";

import React, { useState } from "react";
import {
  Bookmark,
  Check,
  Copy,
  Download,
  Edit3,
  ExternalLink,
  Filter,
  Plus,
  Search,
  ShieldCheck,
  Trash2,
  Users,
} from "lucide-react";
import { MemoryCategory, MemoryItem } from "@/lib/operations/types";

const DETERMINISTIC_CATEGORIES: Array<{ id: MemoryCategory; label: string; count?: number }> = [
  { id: "people", label: "People" },
  { id: "preferences", label: "Preferences" },
  { id: "routines", label: "Routines" },
  { id: "projects", label: "Projects" },
  { id: "commitments", label: "Commitments" },
  { id: "documents", label: "Documents" },
  { id: "health", label: "Health" },
  { id: "subscriptions", label: "Subscriptions" },
  { id: "purchases", label: "Purchases" },
  { id: "problems", label: "Problems" },
];

interface MemoryViewProps {
  items: MemoryItem[];
  onUpsertItem: (item: { category: MemoryCategory; key: string; value: string; source: string }) => Promise<void>;
  onOverrideItem: (id: string, newValue: string) => Promise<void>;
  onSoftDeleteItem: (id: string) => Promise<void>;
}

export function MemoryView({
  items,
  onUpsertItem,
  onOverrideItem,
  onSoftDeleteItem,
}: MemoryViewProps) {
  const [selectedCategory, setSelectedCategory] = useState<MemoryCategory | "all">("all");
  const [searchQuery, setSearchQuery] = useState("");
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editValue, setEditValue] = useState("");
  const [copiedCitation, setCopiedCitation] = useState<string | null>(null);
  const [isCreating, setIsCreating] = useState(false);
  const [newCategory, setNewCategory] = useState<MemoryCategory>("preferences");
  const [newKey, setNewKey] = useState("");
  const [newValue, setNewValue] = useState("");

  const filteredItems = items.filter((item) => {
    if (selectedCategory !== "all" && item.category !== selectedCategory) return false;
    if (searchQuery) {
      const q = searchQuery.toLowerCase();
      return (
        item.key.toLowerCase().includes(q) ||
        item.value.toLowerCase().includes(q) ||
        item.citationLink.toLowerCase().includes(q)
      );
    }
    return true;
  });

  const handleCopyCitation = (citation: string) => {
    navigator.clipboard?.writeText(citation);
    setCopiedCitation(citation);
    setTimeout(() => setCopiedCitation(null), 2000);
  };

  const handleStartEdit = (item: MemoryItem) => {
    setEditingId(item.id);
    setEditValue(item.value);
  };

  const handleSaveEdit = async (id: string) => {
    if (!editValue) return;
    await onOverrideItem(id, editValue);
    setEditingId(null);
  };

  const handleCreateNew = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newKey || !newValue) return;
    await onUpsertItem({
      category: newCategory,
      key: newKey,
      value: newValue,
      source: "OPERATOR_IN_PLACE",
    });
    setNewKey("");
    setNewValue("");
    setIsCreating(false);
  };

  const handleExportJSON = () => {
    const blob = new Blob([JSON.stringify(items, null, 2)], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `poc-memory-provenance-${new Date().toISOString().slice(0, 10)}.json`;
    a.click();
    URL.revokeObjectURL(url);
  };

  return (
    <div className="space-y-6">
      {/* 1. Header & Controls */}
      <div className="bg-zinc-900/90 border border-zinc-800 rounded-xl p-5 shadow-sm flex flex-col md:flex-row items-start md:items-center justify-between gap-4">
        <div>
          <h2 className="text-lg font-bold text-zinc-100 flex items-center gap-2">
            <Bookmark className="w-5 h-5 text-indigo-400" />
            Personal Knowledge &amp; Provenance Graph
          </h2>
          <p className="text-xs text-zinc-400 mt-0.5">
            Immutable source citations, confidence metrics, and deterministic 10-category curation.
          </p>
        </div>

        <div className="flex items-center gap-2">
          <button
            onClick={() => setIsCreating(true)}
            className="px-3.5 py-1.5 bg-indigo-600 hover:bg-indigo-500 text-white rounded-lg text-xs font-semibold flex items-center gap-1.5 transition-colors cursor-pointer"
          >
            <Plus className="w-3.5 h-3.5" /> Add Knowledge
          </button>
          <button
            onClick={handleExportJSON}
            className="px-3 py-1.5 bg-zinc-800 hover:bg-zinc-700 text-zinc-200 rounded-lg text-xs font-medium border border-zinc-700 flex items-center gap-1.5 transition-colors cursor-pointer"
          >
            <Download className="w-3.5 h-3.5" /> Export Graph
          </button>
        </div>
      </div>

      {/* 2. In-Place Creation Modal */}
      {isCreating && (
        <form
          onSubmit={handleCreateNew}
          className="bg-zinc-900 border border-indigo-500/60 rounded-xl p-5 shadow-lg space-y-4"
        >
          <div className="text-sm font-bold text-zinc-100">Add Personal Knowledge Item</div>
          <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
            <div>
              <label className="text-[11px] text-zinc-400 font-semibold block mb-1">Category</label>
              <select
                value={newCategory}
                onChange={(e) => setNewCategory(e.target.value as MemoryCategory)}
                className="w-full px-3 py-1.5 bg-zinc-950 border border-zinc-700 text-zinc-200 text-xs rounded-lg focus:outline-none"
              >
                {DETERMINISTIC_CATEGORIES.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.label}
                  </option>
                ))}
              </select>
            </div>
            <div className="md:col-span-2">
              <label className="text-[11px] text-zinc-400 font-semibold block mb-1">Key / Anchor</label>
              <input
                type="text"
                placeholder="e.g. Preferred Morning Coffee Routine"
                value={newKey}
                onChange={(e) => setNewKey(e.target.value)}
                className="w-full px-3 py-1.5 bg-zinc-950 border border-zinc-700 text-zinc-200 text-xs rounded-lg focus:outline-none"
              />
            </div>
          </div>
          <div>
            <label className="text-[11px] text-zinc-400 font-semibold block mb-1">Value / Fact Content</label>
            <textarea
              rows={2}
              placeholder="e.g. Single espresso double-shot between 07:00 and 08:30 before deep work."
              value={newValue}
              onChange={(e) => setNewValue(e.target.value)}
              className="w-full px-3 py-1.5 bg-zinc-950 border border-zinc-700 text-zinc-200 text-xs rounded-lg focus:outline-none"
            />
          </div>
          <div className="flex items-center justify-end gap-2">
            <button
              type="button"
              onClick={() => setIsCreating(false)}
              className="px-3 py-1.5 bg-zinc-800 text-zinc-400 text-xs rounded-lg hover:bg-zinc-700"
            >
              Cancel
            </button>
            <button
              type="submit"
              className="px-4 py-1.5 bg-indigo-600 hover:bg-indigo-500 text-white text-xs font-semibold rounded-lg"
            >
              Save to Graph
            </button>
          </div>
        </form>
      )}

      {/* 3. Category Filter & Search Bar */}
      <div className="space-y-3">
        <div className="flex items-center gap-2 overflow-x-auto pb-2 scrollbar-none">
          <button
            onClick={() => setSelectedCategory("all")}
            className={`px-3 py-1 rounded-full text-xs font-medium whitespace-nowrap transition-colors cursor-pointer ${
              selectedCategory === "all"
                ? "bg-indigo-600 text-white"
                : "bg-zinc-900 text-zinc-400 hover:bg-zinc-800 border border-zinc-800"
            }`}
          >
            All Categories ({items.length})
          </button>
          {DETERMINISTIC_CATEGORIES.map((cat) => {
            const count = items.filter((i) => i.category === cat.id).length;
            return (
              <button
                key={cat.id}
                onClick={() => setSelectedCategory(cat.id)}
                className={`px-3 py-1 rounded-full text-xs font-medium whitespace-nowrap transition-colors cursor-pointer ${
                  selectedCategory === cat.id
                    ? "bg-indigo-600 text-white"
                    : "bg-zinc-900 text-zinc-400 hover:bg-zinc-800 border border-zinc-800"
                }`}
              >
                {cat.label} ({count})
              </button>
            );
          })}
        </div>

        <div className="relative">
          <Search className="w-4 h-4 text-zinc-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            placeholder="Search knowledge graph keys, values, or immutable citation links..."
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            className="w-full pl-10 pr-4 py-2 bg-zinc-900/90 border border-zinc-800 text-zinc-100 text-xs rounded-xl focus:outline-none focus:border-zinc-600"
          />
        </div>
      </div>

      {/* 4. Categorical Items Grid */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        {filteredItems.length === 0 ? (
          <div className="col-span-full py-12 text-center text-zinc-500 bg-zinc-900/40 border border-zinc-800/80 rounded-xl">
            No knowledge entries found in category &quot;{selectedCategory}&quot;.
          </div>
        ) : (
          filteredItems.map((item) => (
            <div
              key={item.id}
              className="bg-zinc-900/90 border border-zinc-800 rounded-xl p-4 shadow-sm flex flex-col justify-between space-y-3 hover:border-zinc-700 transition-colors"
            >
              <div>
                <div className="flex items-center justify-between mb-1.5">
                  <div className="flex items-center gap-2">
                    <span className="text-[10px] font-bold px-2 py-0.5 bg-indigo-950/80 text-indigo-300 border border-indigo-800/60 rounded uppercase tracking-wider">
                      {item.category}
                    </span>
                    {item.humanOverride && (
                      <span className="text-[10px] font-bold px-1.5 py-0.5 bg-amber-950/80 text-amber-300 border border-amber-800/60 rounded uppercase">
                        Operator Override
                      </span>
                    )}
                  </div>

                  <div className="flex items-center gap-1.5">
                    <button
                      onClick={() => handleCopyCitation(item.citationLink)}
                      title="Copy immutable citation link"
                      className="p-1 text-zinc-500 hover:text-zinc-200 rounded transition-colors cursor-pointer"
                    >
                      {copiedCitation === item.citationLink ? (
                        <Check className="w-3.5 h-3.5 text-emerald-400" />
                      ) : (
                        <Copy className="w-3.5 h-3.5" />
                      )}
                    </button>
                    <button
                      onClick={() => handleStartEdit(item)}
                      title="Edit / Override"
                      className="p-1 text-zinc-500 hover:text-zinc-200 rounded transition-colors cursor-pointer"
                    >
                      <Edit3 className="w-3.5 h-3.5" />
                    </button>
                    <button
                      onClick={() => onSoftDeleteItem(item.id)}
                      title="Soft delete"
                      className="p-1 text-zinc-500 hover:text-red-400 rounded transition-colors cursor-pointer"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>

                <h4 className="text-sm font-bold text-zinc-100">{item.key}</h4>

                {editingId === item.id ? (
                  <div className="mt-2 space-y-2">
                    <textarea
                      rows={3}
                      value={editValue}
                      onChange={(e) => setEditValue(e.target.value)}
                      className="w-full px-2.5 py-1.5 bg-zinc-950 border border-indigo-500 text-zinc-200 text-xs rounded-md focus:outline-none"
                    />
                    <div className="flex items-center justify-end gap-2">
                      <button
                        onClick={() => setEditingId(null)}
                        className="px-2.5 py-1 bg-zinc-800 text-zinc-400 text-xs rounded"
                      >
                        Cancel
                      </button>
                      <button
                        onClick={() => handleSaveEdit(item.id)}
                        className="px-3 py-1 bg-indigo-600 text-white text-xs font-medium rounded"
                      >
                        Save Override
                      </button>
                    </div>
                  </div>
                ) : (
                  <p className="text-xs text-zinc-300 mt-1.5 leading-relaxed">{item.value}</p>
                )}
              </div>

              <div className="pt-2 border-t border-zinc-800/80 flex items-center justify-between text-[10px] text-zinc-500 font-mono">
                <span className="text-indigo-400 font-semibold">{item.citationLink}</span>
                <span className="flex items-center gap-1">
                  Confidence: <strong className="text-zinc-300">{(item.confidence * 100).toFixed(0)}%</strong>
                </span>
              </div>
            </div>
          ))
        )}
      </div>
    </div>
  );
}
