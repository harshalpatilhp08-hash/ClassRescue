"use client";

import { StressTestReport } from "@/lib/types";

interface StressTestModalProps {
  report: StressTestReport;
  onClose: () => void;
}

export function StressTestModal({ report, onClose }: StressTestModalProps) {
  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/80 p-4 backdrop-blur-sm"
      role="dialog"
      aria-modal="true"
    >
      <div className="max-h-[90vh] w-full max-w-2xl overflow-y-auto rounded-2xl border border-slate-700 bg-slate-900 p-5 shadow-2xl sm:p-6">
        <div className="flex items-start justify-between gap-3">
          <div>
            <h2 className="text-lg font-extrabold text-white sm:text-xl">
              Exhaustive Stress Test Report
            </h2>
            <p className="mt-0.5 text-xs text-slate-400">
              Tested every single teacher &amp; room outage ({report.singleScenarios}) and
              every pair ({report.pairScenarios}) from 10:00, 11:00, and 12:00 on a copy
              of today&apos;s timetable ({report.durationMs} ms).
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg border border-slate-700 bg-slate-800 px-2.5 py-1 text-xs font-semibold text-slate-200 hover:bg-slate-700"
          >
            Close
          </button>
        </div>

        <div className="mt-4 grid grid-cols-2 gap-3 sm:grid-cols-4">
          <div className="rounded-xl border border-slate-700 bg-slate-950/70 p-3">
            <div className="text-[11px] font-semibold uppercase text-slate-400">
              Scenarios Tested
            </div>
            <div className="mt-1 text-2xl font-extrabold text-white">
              {report.scenariosTested}
            </div>
          </div>
          <div className="rounded-xl border border-emerald-500/40 bg-emerald-950/35 p-3">
            <div className="text-[11px] font-semibold uppercase text-emerald-300">
              Fully Fixed
            </div>
            <div className="mt-1 text-2xl font-extrabold text-emerald-300">
              {report.fullyFixed}
            </div>
          </div>
          <div className="rounded-xl border border-amber-500/40 bg-amber-950/35 p-3">
            <div className="text-[11px] font-semibold uppercase text-amber-300">
              Reported Unfixable
            </div>
            <div className="mt-1 text-2xl font-extrabold text-amber-300">
              {report.reportedUnfixable}
            </div>
          </div>
          <div
            className={`rounded-xl border p-3 ${
              report.clashesCreated === 0
                ? "border-emerald-400 bg-emerald-950/50"
                : "border-red-500 bg-red-950/60"
            }`}
          >
            <div className="text-[11px] font-semibold uppercase text-slate-300">
              Clashes Created
            </div>
            <div
              className={`mt-1 text-2xl font-extrabold ${
                report.clashesCreated === 0 ? "text-emerald-300" : "text-red-300"
              }`}
            >
              {report.clashesCreated}
            </div>
          </div>
        </div>

        <div className="mt-3 text-xs text-slate-400">
          No-impact scenarios (outage didn&apos;t touch any scheduled class):{" "}
          <strong className="text-slate-200">{report.noImpact}</strong>
        </div>

        {report.sampleUnfixable.length > 0 && (
          <div className="mt-4">
            <h3 className="mb-2 text-xs font-bold uppercase tracking-wider text-slate-400">
              Sample Unfixable / Partial Scenarios (correctly flagged, 0 clashes)
            </h3>
            <div className="max-h-56 space-y-1.5 overflow-y-auto rounded-xl border border-slate-800 bg-slate-950/60 p-3">
              {report.sampleUnfixable.map((s, idx) => (
                <div
                  key={idx}
                  className="flex flex-wrap items-center justify-between gap-2 rounded-lg bg-slate-900/90 px-2.5 py-1.5 text-xs"
                >
                  <span className="font-semibold text-slate-200">{s.label}</span>
                  <span className="text-red-300">
                    Unfixable: {s.unfixableClasses.join(", ")}
                  </span>
                </div>
              ))}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}

