"use client";

import { useState } from "react";
import { RescueResult, SolutionOption } from "@/lib/types";

interface ResultPanelProps {
  result: RescueResult;
  parserUsed: "gemini" | "fallback" | null;
  selectedRank: number;
  onSelectRank: (rank: number) => void;
  onApplyFix: (option: SolutionOption) => void;
  onDismiss: () => void;
}

export function ResultPanel({
  result,
  parserUsed,
  selectedRank,
  onSelectRank,
  onApplyFix,
  onDismiss,
}: ResultPanelProps) {
  const [copied, setCopied] = useState(false);
  const [showWhyMap, setShowWhyMap] = useState<Record<string, boolean>>({});

  const activeOption: SolutionOption | null =
    result.options.find((o) => o.rank === selectedRank) ?? result.options[0] ?? null;

  const handleCopy = async (text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    } catch {
      const ta = document.createElement("textarea");
      ta.value = text;
      document.body.appendChild(ta);
      ta.select();
      document.execCommand("copy");
      document.body.removeChild(ta);
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    }
  };

  const handleWhatsApp = (text: string) => {
    const url = `https://wa.me/?text=${encodeURIComponent(text)}`;
    window.open(url, "_blank", "noopener,noreferrer");
  };

  if (result.status === "clarification") {
    return (
      <div className="rounded-2xl border-2 border-amber-500/60 bg-amber-950/35 p-4 shadow-lg">
        <div className="flex items-start justify-between gap-2">
          <div className="flex items-center gap-2">
            <span className="rounded-md bg-amber-500 px-2 py-0.5 text-xs font-bold text-slate-950">
              NEEDS CLARIFICATION
            </span>
            {parserUsed && (
              <span className="rounded bg-slate-800 px-1.5 py-0.5 text-[10px] font-medium uppercase text-slate-300">
                {parserUsed === "gemini" ? "Gemini" : "Rule parser"}
              </span>
            )}
          </div>
          <button
            onClick={onDismiss}
            className="text-xs text-slate-400 hover:text-white"
          >
            Clear
          </button>
        </div>
        <p className="mt-3 text-sm font-medium text-amber-100 sm:text-base">
          {result.clarification}
        </p>
        <p className="mt-2 text-xs text-amber-300/80">
          No changes were made. ClassRescue never guesses unknown names or unclear times.
        </p>
      </div>
    );
  }

  if (result.status === "no-impact") {
    return (
      <div className="rounded-2xl border border-slate-700 bg-slate-900/90 p-4">
        <div className="flex items-center justify-between gap-2">
          <span className="rounded-md bg-sky-500/20 px-2 py-0.5 text-xs font-bold text-sky-300">
            NO IMPACT
          </span>
          <button
            onClick={onDismiss}
            className="text-xs text-slate-400 hover:text-white"
          >
            Clear
          </button>
        </div>
        <p className="mt-2 text-sm text-slate-200">{result.message}</p>
        <p className="mt-1 text-xs text-slate-400">
          Parsed:{" "}
          {result.unavailable
            .map((u) => `${u.name} (${u.from}-${u.to})`)
            .join(", ")}
        </p>
      </div>
    );
  }

  const headerBadge =
    result.status === "fixed"
      ? { label: "VERIFIED FIX READY", cls: "bg-emerald-500 text-slate-950" }
      : result.status === "partial"
      ? { label: "PARTIAL FIX", cls: "bg-amber-500 text-slate-950" }
      : { label: "UNFIXABLE", cls: "bg-red-500 text-white" };

  return (
    <div className="space-y-4 rounded-2xl border border-slate-700/80 bg-slate-900/90 p-4 shadow-xl">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2">
          <span className={`rounded-md px-2 py-0.5 text-xs font-extrabold ${headerBadge.cls}`}>
            {headerBadge.label}
          </span>
          {parserUsed && (
            <span className="rounded bg-slate-800 px-1.5 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-slate-300">
              Parsed by {parserUsed === "gemini" ? "Gemini" : "Fallback rules"}
            </span>
          )}
        </div>
        <button
          onClick={onDismiss}
          className="text-xs font-medium text-slate-400 hover:text-white"
        >
          Dismiss
        </button>
      </div>

      {/* Parsed outage pills */}
      <div className="flex flex-wrap gap-1.5 text-xs">
        {result.unavailable.map((u, idx) => (
          <span
            key={idx}
            className="rounded-full border border-red-500/40 bg-red-950/40 px-2.5 py-0.5 font-medium text-red-200"
          >
            {u.type === "teacher" ? "Teacher" : "Room"}: <strong>{u.name}</strong>{" "}
            ({u.from}-{u.to})
          </span>
        ))}
      </div>

      {/* Broken previous fix alert */}
      {result.brokenFixes.length > 0 && (
        <div className="rounded-xl border-2 border-orange-500/70 bg-orange-950/45 p-3">
          <div className="text-xs font-extrabold uppercase tracking-wide text-orange-300">
            Previous Fix Broken — Auto-Repaired
          </div>
          {result.brokenFixes.map((bf) => (
            <p key={bf.classId} className="mt-1 text-xs text-orange-100 sm:text-sm">
              <strong>{bf.className}</strong> ({bf.slot}): {bf.reason}.
            </p>
          ))}
        </div>
      )}

      {/* Standout Feature #3: Choose your fix */}
      {result.options.length > 0 && activeOption && activeOption.changes.length > 0 && (
        <div className="space-y-2">
          <div className="flex items-center justify-between gap-2">
            <h3 className="text-xs font-bold uppercase tracking-wider text-slate-400">
              Choose Your Fix ({result.options.length} option
              {result.options.length === 1 ? "" : "s"})
            </h3>
            {result.singleOptionNote && (
              <span className="text-[11px] font-medium text-amber-300">
                {result.singleOptionNote}
              </span>
            )}
          </div>
          <div className="grid gap-2">
            {result.options.map((opt) => {
              const isSelected = opt.rank === activeOption.rank;
              return (
                <button
                  key={opt.rank}
                  type="button"
                  onClick={() => onSelectRank(opt.rank)}
                  className={`w-full rounded-xl border p-2.5 text-left transition ${
                    isSelected
                      ? "border-emerald-400 bg-emerald-950/40 ring-1 ring-emerald-400/50"
                      : "border-slate-700 bg-slate-800/50 hover:border-slate-500"
                  }`}
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="text-xs font-bold text-white sm:text-sm">
                      Option {opt.rank}: {opt.label}
                    </span>
                    {opt.recommended && (
                      <span className="rounded-full bg-emerald-500 px-2 py-0.5 text-[10px] font-extrabold uppercase text-slate-950">
                        Recommended
                      </span>
                    )}
                  </div>
                  <div className="mt-1 flex flex-wrap gap-x-3 gap-y-0.5 text-[11px] text-slate-300">
                    <span>Moved: {opt.metrics.classesMoved}</span>
                    <span>Changes: {opt.metrics.resourcesChanged}</span>
                    <span>Backup slots free: {opt.metrics.backupSlotsLeft}</span>
                  </div>
                </button>
              );
            })}
          </div>
        </div>
      )}

      {/* Proposed Fix Details */}
      {activeOption && activeOption.changes.length > 0 && (
        <div className="space-y-2.5">
          <h3 className="text-xs font-bold uppercase tracking-wider text-slate-400">
            Proposed Fix &amp; Reasons
          </h3>
          {activeOption.changes.map((ch) => {
            const why = activeOption.whyNotOthers.find((w) => w.classId === ch.classId);
            const showWhy = Boolean(showWhyMap[ch.classId]);
            return (
              <div
                key={ch.classId}
                className="rounded-xl border border-emerald-500/40 bg-emerald-950/25 p-3"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="text-sm font-bold text-white">
                    {ch.className}
                    {ch.wasBrokenFix && (
                      <span className="ml-2 rounded bg-orange-500/30 px-1.5 py-0.5 text-[10px] font-bold text-orange-200">
                        REPAIRED
                      </span>
                    )}
                  </div>
                  <span className="rounded bg-slate-800 px-1.5 py-0.5 font-mono text-[11px] text-emerald-300">
                    {ch.fromSlot === ch.toSlot
                      ? ch.toSlot
                      : `${ch.fromSlot} → ${ch.toSlot}`}
                  </span>
                </div>

                <div className="mt-1.5 flex flex-wrap gap-x-4 gap-y-1 text-xs text-slate-200">
                  <span>
                    Teacher:{" "}
                    {ch.fromTeacher !== ch.toTeacher ? (
                      <>
                        <span className="text-red-300 line-through">{ch.fromTeacher}</span>{" "}
                        → <strong className="text-emerald-300">{ch.toTeacher}</strong>
                      </>
                    ) : (
                      <strong>{ch.toTeacher}</strong>
                    )}
                  </span>
                  <span>
                    Room:{" "}
                    {ch.fromRoom !== ch.toRoom ? (
                      <>
                        <span className="text-red-300 line-through">{ch.fromRoom}</span>{" "}
                        → <strong className="text-emerald-300">{ch.toRoom}</strong>
                      </>
                    ) : (
                      <strong>{ch.toRoom}</strong>
                    )}
                  </span>
                </div>

                <ul className="mt-2 space-y-0.5 text-xs text-emerald-200/90">
                  {ch.reasons.map((r, i) => (
                    <li key={i}>• {r}</li>
                  ))}
                </ul>

                {/* Standout Feature #1: Why not others? */}
                {why && (
                  <div className="mt-2.5 border-t border-emerald-500/20 pt-2">
                    <button
                      type="button"
                      onClick={() =>
                        setShowWhyMap((prev) => ({
                          ...prev,
                          [ch.classId]: !prev[ch.classId],
                        }))
                      }
                      className="text-xs font-semibold text-sky-300 hover:text-sky-200"
                    >
                      {showWhy ? "▾ Hide" : "▸ Why not others?"} (checked all teachers &amp; rooms at {why.targetSlot})
                    </button>
                    {showWhy && (
                      <div className="mt-2 grid gap-2 sm:grid-cols-2">
                        <div className="rounded-lg bg-slate-950/70 p-2">
                          <div className="mb-1 text-[10px] font-bold uppercase text-slate-400">
                            Teachers ({why.targetSlot})
                          </div>
                          <ul className="space-y-1 text-[11px]">
                            {why.teachers.map((t) => (
                              <li key={t.name} className="flex flex-col">
                                <span
                                  className={
                                    t.status === "chosen" || t.status === "kept-original"
                                      ? "font-bold text-emerald-300"
                                      : t.status === "valid-alternative"
                                      ? "font-semibold text-sky-300"
                                      : "text-red-300"
                                  }
                                >
                                  {t.name}:{" "}
                                  <span className="font-normal text-slate-300">
                                    {t.reason}
                                  </span>
                                </span>
                              </li>
                            ))}
                          </ul>
                        </div>
                        <div className="rounded-lg bg-slate-950/70 p-2">
                          <div className="mb-1 text-[10px] font-bold uppercase text-slate-400">
                            Rooms ({why.targetSlot})
                          </div>
                          <ul className="space-y-1 text-[11px]">
                            {why.rooms.map((r) => (
                              <li key={r.name} className="flex flex-col">
                                <span
                                  className={
                                    r.status === "chosen" || r.status === "kept-original"
                                      ? "font-bold text-emerald-300"
                                      : r.status === "valid-alternative"
                                      ? "font-semibold text-sky-300"
                                      : "text-red-300"
                                  }
                                >
                                  {r.name}:{" "}
                                  <span className="font-normal text-slate-300">
                                    {r.reason}
                                  </span>
                                </span>
                              </li>
                            ))}
                          </ul>
                        </div>
                      </div>
                    )}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}

      {/* Unfixable Classes */}
      {activeOption && activeOption.unfixable.length > 0 && (
        <div className="space-y-2.5">
          <h3 className="text-xs font-bold uppercase tracking-wider text-red-400">
            Unfixable Classes ({activeOption.unfixable.length})
          </h3>
          {activeOption.unfixable.map((u) => {
            const showWhy = Boolean(showWhyMap[u.classId]);
            return (
              <div
                key={u.classId}
                className="rounded-xl border-2 border-red-500/80 bg-red-950/50 p-3"
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="text-sm font-bold text-red-100">
                    {u.className} ({u.slot})
                  </span>
                  <span className="rounded bg-red-500 px-1.5 py-0.5 text-[10px] font-extrabold text-white">
                    NO BACKUP
                  </span>
                </div>
                <ul className="mt-1.5 space-y-0.5 text-xs text-red-200/95">
                  {u.reasons.map((r, i) => (
                    <li key={i}>• {r}</li>
                  ))}
                </ul>
                <div className="mt-2 border-t border-red-500/30 pt-2">
                  <button
                    type="button"
                    onClick={() =>
                      setShowWhyMap((prev) => ({
                        ...prev,
                        [u.classId]: !prev[u.classId],
                      }))
                    }
                    className="text-xs font-semibold text-red-200 hover:text-white"
                  >
                    {showWhy ? "▾ Hide" : "▸ Why not others?"} (at {u.slot})
                  </button>
                  {showWhy && (
                    <div className="mt-2 grid gap-2 sm:grid-cols-2">
                      <div className="rounded-lg bg-slate-950/80 p-2">
                        <div className="mb-1 text-[10px] font-bold uppercase text-slate-400">
                          Teachers
                        </div>
                        <ul className="space-y-1 text-[11px]">
                          {u.whyNotOthers.teachers.map((t) => (
                            <li key={t.name} className="text-red-200">
                              <strong>{t.name}:</strong>{" "}
                              <span className="text-slate-300">{t.reason}</span>
                            </li>
                          ))}
                        </ul>
                      </div>
                      <div className="rounded-lg bg-slate-950/80 p-2">
                        <div className="mb-1 text-[10px] font-bold uppercase text-slate-400">
                          Rooms
                        </div>
                        <ul className="space-y-1 text-[11px]">
                          {u.whyNotOthers.rooms.map((r) => (
                            <li key={r.name} className="text-red-200">
                              <strong>{r.name}:</strong>{" "}
                              <span className="text-slate-300">{r.reason}</span>
                            </li>
                          ))}
                        </ul>
                      </div>
                    </div>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* Clash Check List */}
      {activeOption && (
        <div className="rounded-xl border border-slate-700/80 bg-slate-950/60 p-3">
          <div className="mb-2 flex items-center justify-between">
            <h3 className="text-xs font-bold uppercase tracking-wider text-slate-300">
              {activeOption.validation.valid
                ? "✓ Clash Check Passed"
                : "✗ Clash Check Failed"}
            </h3>
            <span className="text-[10px] font-semibold text-slate-400">
              validate() · pure TypeScript
            </span>
          </div>
          <ul className="grid gap-1 sm:grid-cols-2">
            {activeOption.validation.checks.map((c) => (
              <li
                key={c.key}
                className={`flex items-center gap-1.5 text-xs ${
                  c.passed ? "text-emerald-300" : "text-red-300"
                }`}
                title={c.detail}
              >
                <span>{c.passed ? "✓" : "✗"}</span>
                <span>{c.label}</span>
              </li>
            ))}
          </ul>
        </div>
      )}

      {/* Apply Fix Button */}
      {activeOption && activeOption.validation.valid && (
        <button
          type="button"
          onClick={() => onApplyFix(activeOption)}
          className={`w-full rounded-xl px-4 py-3 text-sm font-extrabold tracking-wide shadow-lg transition active:scale-[0.99] sm:text-base ${
            activeOption.changes.length > 0
              ? "bg-emerald-500 text-slate-950 hover:bg-emerald-400"
              : "bg-red-500 text-white hover:bg-red-400"
          }`}
        >
          {activeOption.changes.length > 0
            ? activeOption.unfixable.length > 0
              ? `Apply partial fix & flag ${activeOption.unfixable.length} unfixable`
              : "Apply fix to timetable"
            : `Record disruption & mark ${activeOption.unfixable.length} unfixable`}
        </button>
      )}

      {/* Student Notice */}
      {activeOption && (
        <div className="rounded-xl border border-slate-700 bg-slate-950/70 p-3">
          <div className="mb-2 flex items-center justify-between gap-2">
            <h3 className="text-xs font-bold uppercase tracking-wider text-slate-300">
              Student Notice (Template)
            </h3>
            <div className="flex gap-1.5">
              <button
                type="button"
                onClick={() => handleCopy(activeOption.noticeText)}
                className="rounded-lg border border-slate-600 bg-slate-800 px-2.5 py-1 text-xs font-semibold text-white hover:bg-slate-700"
              >
                {copied ? "Copied!" : "Copy"}
              </button>
              <button
                type="button"
                onClick={() => handleWhatsApp(activeOption.noticeText)}
                className="rounded-lg bg-green-600 px-2.5 py-1 text-xs font-semibold text-white hover:bg-green-500"
              >
                WhatsApp
              </button>
            </div>
          </div>
          <pre className="whitespace-pre-wrap rounded-lg bg-slate-900 p-2.5 font-sans text-xs leading-relaxed text-slate-200">
            {activeOption.noticeText}
          </pre>
        </div>
      )}
    </div>
  );
}

