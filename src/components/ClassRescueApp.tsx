"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import {
  DECLARED_FREE_ROOMS,
  DECLARED_FREE_TEACHERS,
  EXAMPLE_MESSAGES,
  INITIAL_TIMETABLE,
  cloneTimetable,
  formatRanges,
} from "@/lib/data";
import {
  computeFragility,
  mergeDisruptions,
  runStressTest,
  solveRescue,
} from "@/lib/engine";
import { parseMessageFallback } from "@/lib/parser";
import {
  DisruptionRecord,
  ParsedMessage,
  RescueResult,
  SolutionOption,
  StressTestReport,
  TimetableClass,
  Unavailability,
} from "@/lib/types";
import { ResultPanel } from "./ResultPanel";
import { StressTestModal } from "./StressTestModal";
import { TimetableGrid } from "./TimetableGrid";

const STORAGE_KEY = "classrescue_state_v1";

interface PersistedState {
  timetable: TimetableClass[];
  disruptions: Unavailability[];
  history: DisruptionRecord[];
  unfixableIds: string[];
}

interface SpeechRecognitionAlternativeLike {
  transcript: string;
}

interface SpeechRecognitionResultLike {
  0: SpeechRecognitionAlternativeLike;
  isFinal: boolean;
}

interface SpeechRecognitionEventLike {
  results: ArrayLike<SpeechRecognitionResultLike>;
}

interface SpeechRecognitionLike {
  lang: string;
  interimResults: boolean;
  continuous: boolean;
  onresult: ((ev: SpeechRecognitionEventLike) => void) | null;
  onerror: (() => void) | null;
  onend: (() => void) | null;
  start: () => void;
  stop: () => void;
}

type SpeechRecognitionCtor = new () => SpeechRecognitionLike;

function getSpeechCtor(): SpeechRecognitionCtor | null {
  if (typeof window === "undefined") return null;
  const w = window as unknown as {
    SpeechRecognition?: SpeechRecognitionCtor;
    webkitSpeechRecognition?: SpeechRecognitionCtor;
  };
  return w.SpeechRecognition ?? w.webkitSpeechRecognition ?? null;
}

export function ClassRescueApp() {
  const [timetable, setTimetable] = useState<TimetableClass[]>(() =>
    cloneTimetable(INITIAL_TIMETABLE)
  );
  const [disruptions, setDisruptions] = useState<Unavailability[]>([]);
  const [history, setHistory] = useState<DisruptionRecord[]>([]);
  const [unfixableIds, setUnfixableIds] = useState<string[]>([]);
  const [hydrated, setHydrated] = useState(false);

  const [message, setMessage] = useState("");
  const [loading, setLoading] = useState(false);
  const [currentResult, setCurrentResult] = useState<RescueResult | null>(null);
  const [parserUsed, setParserUsed] = useState<"gemini" | "fallback" | null>(null);
  const [selectedRank, setSelectedRank] = useState<number>(1);
  const [lastMessageSubmitted, setLastMessageSubmitted] = useState<string>("");

  // Standout Feature #2: Stress test modal
  const [stressReport, setStressReport] = useState<StressTestReport | null>(null);

  // Standout Feature #4: Expandable pair risk details
  const [showFragilityDetails, setShowFragilityDetails] = useState(false);

  // Standout Feature #5: Voice input
  const [voiceSupported, setVoiceSupported] = useState(false);
  const [listening, setListening] = useState(false);
  const [voiceNotice, setVoiceNotice] = useState<string | null>(null);
  const recognitionRef = useRef<SpeechRecognitionLike | null>(null);

  // Load state from localStorage on client mount
  useEffect(() => {
    const id = window.setTimeout(() => {
      try {
        const saved = window.localStorage.getItem(STORAGE_KEY);
        if (saved) {
          const parsed = JSON.parse(saved) as Partial<PersistedState>;
          if (Array.isArray(parsed.timetable) && parsed.timetable.length > 0) {
            setTimetable(parsed.timetable);
          }
          if (Array.isArray(parsed.disruptions)) {
            setDisruptions(parsed.disruptions);
          }
          if (Array.isArray(parsed.history)) {
            setHistory(parsed.history);
          }
          if (Array.isArray(parsed.unfixableIds)) {
            setUnfixableIds(parsed.unfixableIds);
          }
        }
      } catch {
        // Ignore corrupt localStorage
      } finally {
        setHydrated(true);
      }

      // Check browser SpeechRecognition support
      setVoiceSupported(getSpeechCtor() !== null);
    }, 0);
    return () => window.clearTimeout(id);
  }, []);

  // Persist to localStorage
  useEffect(() => {
    if (!hydrated) return;
    try {
      const state: PersistedState = {
        timetable,
        disruptions,
        history,
        unfixableIds,
      };
      window.localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
    } catch {
      // Ignore storage quota errors
    }
  }, [timetable, disruptions, history, unfixableIds, hydrated]);

  // Standout Feature #4: Dynamic fragility analysis on current timetable
  const fragility = useMemo(
    () => computeFragility(timetable, disruptions),
    [timetable, disruptions]
  );

  const previewOption = useMemo(() => {
    if (!currentResult || currentResult.options.length === 0) return null;
    return (
      currentResult.options.find((o) => o.rank === selectedRank) ??
      currentResult.options[0]
    );
  }, [currentResult, selectedRank]);

  const handleSubmit = async (inputText?: string) => {
    const text = (inputText ?? message).trim();
    if (!text) return;

    if (inputText !== undefined) {
      setMessage(text);
    }
    setVoiceNotice(null);
    setLoading(true);
    setLastMessageSubmitted(text);

    let parsed: ParsedMessage;
    try {
      const res = await fetch("/api/parse", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ message: text }),
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      parsed = (await res.json()) as ParsedMessage;
    } catch {
      parsed = parseMessageFallback(text);
    } finally {
      setLoading(false);
    }

    setParserUsed(parsed.parser ?? "fallback");

    if (parsed.clarification || parsed.unavailable.length === 0) {
      setCurrentResult({
        status: "clarification",
        message: "Clarification required",
        clarification:
          parsed.clarification ??
          "Please clarify which teacher or room is unavailable and when.",
        unavailable: [],
        affectedClassIds: [],
        brokenFixes: [],
        options: [],
        singleOptionNote: null,
      });
      setSelectedRank(1);
      return;
    }

    const rescue = solveRescue(timetable, disruptions, parsed.unavailable, {
      maxOptions: 3,
    });
    setCurrentResult(rescue);
    setSelectedRank(1);
  };

  const handleApplyFix = (option: SolutionOption) => {
    if (!currentResult || !option.validation.valid) return;

    const record: DisruptionRecord = {
      id: `${Date.now()}`,
      timestamp: new Date().toLocaleTimeString([], {
        hour: "2-digit",
        minute: "2-digit",
      }),
      message: lastMessageSubmitted,
      parser: parserUsed ?? "fallback",
      unavailable: currentResult.unavailable,
      summary: currentResult.message,
      chosenOptionRank: option.rank,
      changesCount: option.changes.length,
      unfixableCount: option.unfixable.length,
      brokenFixesCount: currentResult.brokenFixes.length,
      previousTimetable: cloneTimetable(timetable),
      previousDisruptions: disruptions.map((d) => ({ ...d })),
      previousUnfixableIds: [...unfixableIds],
    };

    const nextDisruptions = mergeDisruptions(
      disruptions,
      currentResult.unavailable
    );
    const nextUnfixableIds = Array.from(
      new Set([
        ...unfixableIds.filter(
          (id) => !option.changes.some((ch) => ch.classId === id)
        ),
        ...option.unfixable.map((u) => u.classId),
      ])
    );

    setTimetable(cloneTimetable(option.nextTimetable));
    setDisruptions(nextDisruptions);
    setUnfixableIds(nextUnfixableIds);
    setHistory((prev) => [record, ...prev]);
    setCurrentResult(null);
    setMessage("");
  };

  const handleUndo = () => {
    if (history.length === 0) return;
    const [latest, ...rest] = history;
    setTimetable(cloneTimetable(latest.previousTimetable));
    setDisruptions(latest.previousDisruptions.map((d) => ({ ...d })));
    setUnfixableIds([...latest.previousUnfixableIds]);
    setHistory(rest);
    setCurrentResult(null);
  };

  const handleReset = () => {
    setTimetable(cloneTimetable(INITIAL_TIMETABLE));
    setDisruptions([]);
    setHistory([]);
    setUnfixableIds([]);
    setCurrentResult(null);
    setMessage("");
    setVoiceNotice(null);
    setParserUsed(null);
    if (typeof window !== "undefined") {
      window.localStorage.removeItem(STORAGE_KEY);
    }
  };

  const handleStressTest = () => {
    const report = runStressTest(cloneTimetable(INITIAL_TIMETABLE), []);
    setStressReport(report);
  };

  const handleToggleVoice = () => {
    if (listening && recognitionRef.current) {
      recognitionRef.current.stop();
      setListening(false);
      return;
    }

    const Ctor = getSpeechCtor();
    if (!Ctor) return;

    const recognition = new Ctor();
    recognition.lang = "en-IN";
    recognition.interimResults = true;
    recognition.continuous = false;

    recognition.onresult = (event) => {
      let transcript = "";
      for (let i = 0; i < event.results.length; i++) {
        transcript += event.results[i][0].transcript;
      }
      setMessage(transcript.trim());
      setVoiceNotice("Review or edit transcript before submitting.");
    };

    recognition.onerror = () => {
      setListening(false);
      setVoiceNotice("Could not capture audio. You can type the message instead.");
    };

    recognition.onend = () => {
      setListening(false);
    };

    recognitionRef.current = recognition;
    setVoiceNotice("Listening… speak English, Hinglish, or Marathi.");
    setListening(true);
    try {
      recognition.start();
    } catch {
      setListening(false);
    }
  };

  const fixedCount = timetable.filter((c) => c.wasFixed).length;

  return (
    <div className="min-h-screen bg-[#0B1120] text-slate-100">
      {/* Top Control-Room Header */}
      <header className="sticky top-0 z-30 border-b border-slate-800 bg-[#0B1120]/95 backdrop-blur">
        <div className="mx-auto flex max-w-7xl flex-wrap items-center justify-between gap-3 px-4 py-3 sm:px-6">
          <div className="flex items-center gap-3">
            <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-emerald-500 text-lg font-black text-slate-950 shadow-lg shadow-emerald-500/20">
              CR
            </div>
            <div>
              <h1 className="text-lg font-extrabold tracking-tight text-white sm:text-xl">
                ClassRescue
              </h1>
              <p className="text-xs font-medium text-emerald-400">
                AI understands, code verifies
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <span className="hidden rounded-full border border-slate-700 bg-slate-900 px-3 py-1 text-xs font-semibold text-slate-300 sm:inline-flex">
              Fixed: <strong className="ml-1 text-emerald-400">{fixedCount}</strong>
            </span>
            <span className="hidden rounded-full border border-slate-700 bg-slate-900 px-3 py-1 text-xs font-semibold text-slate-300 sm:inline-flex">
              Outages:{" "}
              <strong className="ml-1 text-amber-300">{disruptions.length}</strong>
            </span>

            <button
              type="button"
              onClick={handleStressTest}
              className="rounded-lg border border-sky-500/50 bg-sky-950/60 px-3 py-1.5 text-xs font-bold text-sky-200 transition hover:bg-sky-900/70"
            >
              Stress Test
            </button>
            <button
              type="button"
              onClick={handleUndo}
              disabled={history.length === 0}
              className="rounded-lg border border-slate-700 bg-slate-800 px-3 py-1.5 text-xs font-semibold text-slate-200 transition hover:bg-slate-700 disabled:cursor-not-allowed disabled:opacity-40"
            >
              Undo
            </button>
            <button
              type="button"
              onClick={handleReset}
              className="rounded-lg border border-red-500/40 bg-red-950/40 px-3 py-1.5 text-xs font-semibold text-red-200 transition hover:bg-red-900/50"
            >
              Reset
            </button>
          </div>
        </div>
      </header>

      <main className="mx-auto max-w-7xl space-y-4 px-4 py-4 sm:px-6 sm:py-5">
        {/* Standout Feature #4: Fragility Warning Banner */}
        <section
          className={`rounded-2xl border px-4 py-2.5 text-xs sm:text-sm ${
            fragility.singlePointsOfFailure.length > 0
              ? "border-red-500/60 bg-red-950/35 text-red-100"
              : "border-amber-500/40 bg-amber-950/25 text-amber-100"
          }`}
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-2">
              <span
                className={`rounded px-2 py-0.5 text-[10px] font-extrabold uppercase tracking-wide ${
                  fragility.singlePointsOfFailure.length > 0
                    ? "bg-red-500 text-white"
                    : "bg-amber-500 text-slate-950"
                }`}
              >
                Fragility Check
              </span>
              {fragility.singlePointsOfFailure.length > 0 ? (
                <span>
                  Single point(s) of failure:{" "}
                  <strong>
                    {fragility.singlePointsOfFailure
                      .map((s) => `${s.name} (breaks ${s.unfixableClasses.join(", ")})`)
                      .join(" · ")}
                  </strong>
                </span>
              ) : (
                <span>
                  No single teacher or room outage breaks today&apos;s timetable.{" "}
                  {fragility.pairRisks.length > 0 && (
                    <span className="text-amber-200/90">
                      Pair outage risks exist (e.g.{" "}
                      <strong>{fragility.pairRisks[0].pairLabel}</strong>).
                    </span>
                  )}
                </span>
              )}
            </div>
            {(fragility.pairRisks.length > 0 ||
              fragility.singlePointsOfFailure.length > 0) && (
              <button
                type="button"
                onClick={() => setShowFragilityDetails((v) => !v)}
                className="text-xs font-semibold underline decoration-dotted underline-offset-2 opacity-90 hover:opacity-100"
              >
                {showFragilityDetails ? "Hide details" : "Inspect risks"}
              </button>
            )}
          </div>

          {showFragilityDetails && (
            <div className="mt-2.5 grid gap-2 border-t border-white/10 pt-2.5 text-xs sm:grid-cols-2">
              <div>
                <div className="mb-1 font-bold uppercase tracking-wide text-slate-300">
                  Single-Outage Risks
                </div>
                {fragility.singlePointsOfFailure.length === 0 ? (
                  <p className="text-emerald-300">
                    All {fragility.totalChecked} teachers &amp; rooms survive solo outages.
                  </p>
                ) : (
                  <ul className="space-y-1">
                    {fragility.singlePointsOfFailure.map((s) => (
                      <li key={s.name} className="text-red-200">
                        <strong>{s.name}:</strong> leaves{" "}
                        {s.unfixableClasses.join(", ")} unfixable
                      </li>
                    ))}
                  </ul>
                )}
              </div>
              <div>
                <div className="mb-1 font-bold uppercase tracking-wide text-slate-300">
                  Dangerous Pair Outages
                </div>
                {fragility.pairRisks.length === 0 ? (
                  <p className="text-emerald-300">No pair outage risks detected.</p>
                ) : (
                  <ul className="space-y-1">
                    {fragility.pairRisks.map((p) => (
                      <li key={p.pairLabel} className="text-amber-200">
                        <strong>{p.pairLabel}:</strong> breaks{" "}
                        {p.unfixableClasses.join(", ")}
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            </div>
          )}
        </section>

        {/* Main 2-Column Control Room Layout */}
        <div className="grid gap-5 lg:grid-cols-12">
          {/* LEFT: Timetable + Declared Free Slots + History */}
          <div className="space-y-4 lg:col-span-7">
            <TimetableGrid
              timetable={timetable}
              affectedClassIds={currentResult?.affectedClassIds ?? []}
              unfixableIds={unfixableIds}
              previewOption={previewOption}
            />

            {/* Declared Free Periods Reference */}
            <div className="rounded-2xl border border-slate-800 bg-slate-900/60 p-3.5">
              <div className="mb-2 flex items-center justify-between gap-2">
                <h3 className="text-xs font-bold uppercase tracking-wider text-slate-400">
                  Strict Declared Free Periods (Only Allowed Backups)
                </h3>
                <span className="text-[10px] font-medium text-slate-500">
                  Never assumes unverified free slots
                </span>
              </div>
              <div className="flex flex-wrap gap-1.5 text-xs">
                {Object.entries(DECLARED_FREE_TEACHERS).map(([t, r]) => (
                  <span
                    key={t}
                    className="rounded-full border border-sky-500/30 bg-sky-950/40 px-2.5 py-0.5 text-sky-200"
                  >
                    {t}: <strong>{formatRanges(r)}</strong>
                  </span>
                ))}
                {Object.entries(DECLARED_FREE_ROOMS).map(([room, r]) => (
                  <span
                    key={room}
                    className="rounded-full border border-violet-500/30 bg-violet-950/40 px-2.5 py-0.5 text-violet-200"
                  >
                    {room}: <strong>{formatRanges(r)}</strong>
                  </span>
                ))}
              </div>
            </div>

            {/* Disruption History */}
            <div className="rounded-2xl border border-slate-800 bg-slate-900/60 p-4">
              <div className="mb-2.5 flex items-center justify-between">
                <h3 className="text-xs font-bold uppercase tracking-wider text-slate-300">
                  Disruption History ({history.length})
                </h3>
                {disruptions.length > 0 && (
                  <div className="flex flex-wrap gap-1">
                    {disruptions.map((d, i) => (
                      <span
                        key={i}
                        className="rounded bg-red-950/60 px-1.5 py-0.5 text-[10px] font-semibold text-red-300"
                      >
                        {d.name} {d.from}-{d.to}
                      </span>
                    ))}
                  </div>
                )}
              </div>

              {history.length === 0 ? (
                <p className="text-xs text-slate-500">
                  No disruptions applied yet. Enter a message or click an example to test
                  the engine.
                </p>
              ) : (
                <ul className="space-y-2">
                  {history.map((h) => (
                    <li
                      key={h.id}
                      className="rounded-xl border border-slate-800 bg-slate-950/60 p-3 text-xs"
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="font-semibold text-white">
                          &ldquo;{h.message}&rdquo;
                        </span>
                        <div className="flex items-center gap-1.5">
                          {h.brokenFixesCount > 0 && (
                            <span className="rounded bg-orange-500/30 px-1.5 py-0.5 text-[10px] font-bold text-orange-200">
                              Repaired broken fix
                            </span>
                          )}
                          <span className="rounded bg-slate-800 px-1.5 py-0.5 text-[10px] uppercase text-slate-300">
                            {h.parser === "gemini" ? "Gemini" : "Rules"}
                          </span>
                          <span className="text-slate-500">{h.timestamp}</span>
                        </div>
                      </div>
                      <p className="mt-1 text-slate-400">{h.summary}</p>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          </div>

          {/* RIGHT: Message Box + Examples + Result Panel */}
          <div className="space-y-4 lg:col-span-5">
            <div className="rounded-2xl border border-slate-700/80 bg-slate-900/90 p-4 shadow-xl">
              <div className="mb-2 flex items-center justify-between">
                <label
                  htmlFor="disruption-input"
                  className="text-sm font-bold text-white"
                >
                  Report a Disruption
                </label>
                <span className="text-[11px] text-slate-400">
                  English · Hinglish · Marathi
                </span>
              </div>

              <div className="flex gap-2">
                <textarea
                  id="disruption-input"
                  rows={2}
                  value={message}
                  onChange={(e) => setMessage(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter" && !e.shiftKey) {
                      e.preventDefault();
                      void handleSubmit();
                    }
                  }}
                  placeholder='e.g. "Patil sir is on leave after 11" or "Lab 2 PCs are down today"'
                  className="w-full resize-none rounded-xl border border-slate-700 bg-slate-950 px-3 py-2.5 text-sm text-white placeholder-slate-500 focus:border-emerald-400 focus:outline-none focus:ring-1 focus:ring-emerald-400"
                />
                {/* Standout Feature #5: Voice Input (hidden if unsupported) */}
                {voiceSupported && (
                  <button
                    type="button"
                    onClick={handleToggleVoice}
                    title={listening ? "Stop listening" : "Speak disruption message"}
                    aria-label={listening ? "Stop listening" : "Voice input"}
                    className={`flex w-12 shrink-0 flex-col items-center justify-center rounded-xl border text-xs font-bold transition ${
                      listening
                        ? "animate-pulse border-red-400 bg-red-600 text-white"
                        : "border-slate-700 bg-slate-800 text-slate-200 hover:border-emerald-400 hover:text-emerald-300"
                    }`}
                  >
                    <span className="text-lg">{listening ? "■" : "🎤"}</span>
                  </button>
                )}
              </div>

              {voiceNotice && (
                <p className="mt-1.5 text-[11px] font-medium text-sky-300">
                  {voiceNotice}
                </p>
              )}

              <button
                type="button"
                onClick={() => void handleSubmit()}
                disabled={loading || !message.trim()}
                className="mt-2.5 w-full rounded-xl bg-sky-500 px-4 py-2.5 text-sm font-extrabold text-slate-950 transition hover:bg-sky-400 disabled:cursor-not-allowed disabled:opacity-50"
              >
                {loading ? "Parsing & checking timetable..." : "Analyze & Find Verified Fix"}
              </button>

              {/* Clickable Example Messages */}
              <div className="mt-3.5">
                <div className="mb-1.5 text-[11px] font-bold uppercase tracking-wider text-slate-400">
                  Try Example Messages
                </div>
                <div className="flex flex-wrap gap-1.5">
                  {EXAMPLE_MESSAGES.map((ex) => (
                    <button
                      key={ex.tag}
                      type="button"
                      onClick={() => void handleSubmit(ex.text)}
                      title={ex.hint}
                      className="rounded-lg border border-slate-700 bg-slate-800/80 px-2.5 py-1.5 text-left text-xs text-slate-200 transition hover:border-sky-400 hover:bg-slate-800"
                    >
                      <span className="mr-1.5 rounded bg-slate-700 px-1 py-0.5 font-mono text-[10px] font-bold text-sky-300">
                        {ex.tag}
                      </span>
                      <span>{ex.text}</span>
                    </button>
                  ))}
                </div>
              </div>
            </div>

            {currentResult ? (
              <ResultPanel
                result={currentResult}
                parserUsed={parserUsed}
                selectedRank={selectedRank}
                onSelectRank={setSelectedRank}
                onApplyFix={handleApplyFix}
                onDismiss={() => setCurrentResult(null)}
              />
            ) : (
              <div className="rounded-2xl border border-dashed border-slate-700 bg-slate-900/40 p-5 text-center text-sm text-slate-400">
                <div className="font-semibold text-slate-200">
                  Ready for live disruptions
                </div>
                <p className="mt-1 text-xs">
                  Click example <strong>A</strong>, then <strong>C</strong> or{" "}
                  <strong>D</strong> to see accumulated repairs, clash verification, and
                  exact reasoning in real time.
                </p>
              </div>
            )}
          </div>
        </div>
      </main>

      {stressReport && (
        <StressTestModal report={stressReport} onClose={() => setStressReport(null)} />
      )}
    </div>
  );
}

