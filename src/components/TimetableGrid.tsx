"use client";

import { CLASS_GROUPS, SLOTS } from "@/lib/data";
import { SolutionOption, TimetableClass } from "@/lib/types";

interface TimetableGridProps {
  timetable: TimetableClass[];
  affectedClassIds: string[];
  unfixableIds: string[];
  previewOption: SolutionOption | null;
}

export function TimetableGrid({
  timetable,
  affectedClassIds,
  unfixableIds,
  previewOption,
}: TimetableGridProps) {
  const affectedSet = new Set(affectedClassIds);
  const unfixableSet = new Set(unfixableIds);
  const previewChangeById = new Map(
    (previewOption?.changes ?? []).map((c) => [c.classId, c])
  );
  const previewUnfixableSet = new Set(
    (previewOption?.unfixable ?? []).map((u) => u.classId)
  );

  // Build map: slot|classGroup -> TimetableClass
  const cellMap = new Map<string, TimetableClass>();
  for (const cls of timetable) {
    cellMap.set(`${cls.slot}|${cls.classGroup}`, cls);
  }

  // Also show incoming preview move ghost in target slot
  const incomingPreviewByCell = new Map<
    string,
    { className: string; teacher: string; room: string; fromSlot: string; isLab: boolean }
  >();
  if (previewOption) {
    for (const ch of previewOption.changes) {
      if (ch.toSlot !== ch.fromSlot) {
        incomingPreviewByCell.set(`${ch.toSlot}|${ch.classGroup}`, {
          className: ch.className,
          teacher: ch.toTeacher,
          room: ch.toRoom,
          fromSlot: ch.fromSlot,
          isLab: ch.isLab,
        });
      }
    }
  }

  return (
    <div className="rounded-2xl border border-slate-700/80 bg-slate-900/80 p-4 shadow-xl sm:p-5">
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <span className="inline-block h-2.5 w-2.5 rounded-full bg-emerald-400" />
          <h2 className="text-base font-semibold tracking-wide text-white sm:text-lg">
            Today&apos;s Timetable (24-Hour)
          </h2>
        </div>
        <div className="flex flex-wrap items-center gap-2 text-[11px] font-medium text-slate-300">
          <span className="inline-flex items-center gap-1 rounded-full bg-slate-800 px-2 py-0.5">
            <span className="h-2 w-2 rounded-full bg-sky-400" />
            Lecture
          </span>
          <span className="inline-flex items-center gap-1 rounded-full bg-slate-800 px-2 py-0.5">
            <span className="h-2 w-2 rounded-full bg-violet-400" />
            Lab
          </span>
          <span className="inline-flex items-center gap-1 rounded-full bg-emerald-950/70 px-2 py-0.5 text-emerald-300">
            <span className="h-2 w-2 rounded-full bg-emerald-400" />
            Fixed
          </span>
          <span className="inline-flex items-center gap-1 rounded-full bg-red-950/70 px-2 py-0.5 text-red-300">
            <span className="h-2 w-2 rounded-full bg-red-500" />
            Affected / Unfixable
          </span>
        </div>
      </div>

      {/* Desktop/Tablet Grid */}
      <div className="overflow-x-auto">
        <table className="w-full min-w-[460px] border-separate border-spacing-2">
          <thead>
            <tr>
              <th className="w-24 rounded-lg bg-slate-800/70 px-3 py-2 text-left text-xs font-semibold uppercase tracking-wider text-slate-400">
                Slot
              </th>
              {CLASS_GROUPS.map((group) => (
                <th
                  key={group}
                  className="rounded-lg bg-slate-800/70 px-3 py-2 text-left text-sm font-bold tracking-wide text-slate-100"
                >
                  {group}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {SLOTS.map((slot) => (
              <tr key={slot.id}>
                <td className="align-top">
                  <div className="flex h-full min-h-[112px] flex-col items-center justify-center rounded-xl border border-slate-800 bg-slate-950/60 px-2 py-3 font-mono text-sm font-bold text-slate-200">
                    <span>{slot.start}:00</span>
                    <span className="text-[10px] font-normal text-slate-500">to</span>
                    <span>{slot.end}:00</span>
                  </div>
                </td>
                {CLASS_GROUPS.map((group) => {
                  const cls = cellMap.get(`${slot.id}|${group}`);
                  const incoming = incomingPreviewByCell.get(`${slot.id}|${group}`);

                  if (!cls) {
                    return (
                      <td key={group} className="align-top">
                        {incoming ? (
                          <div className="flex min-h-[112px] flex-col justify-between rounded-xl border-2 border-dashed border-emerald-400/80 bg-emerald-950/35 p-3">
                            <div className="flex items-center justify-between gap-2">
                              <span className="text-sm font-bold text-emerald-200">
                                {incoming.className}
                              </span>
                              <span className="rounded bg-emerald-500/20 px-1.5 py-0.5 text-[10px] font-bold uppercase text-emerald-300">
                                Proposed Move
                              </span>
                            </div>
                            <div className="mt-2 space-y-1 text-xs text-emerald-100/90">
                              <div>
                                Teacher: <strong className="text-white">{incoming.teacher}</strong>
                              </div>
                              <div>
                                Room: <strong className="text-white">{incoming.room}</strong>
                              </div>
                              <div className="text-[11px] text-emerald-300/90">
                                Moving from {incoming.fromSlot} → {slot.id}
                              </div>
                            </div>
                          </div>
                        ) : (
                          <div className="flex min-h-[112px] items-center justify-center rounded-xl border border-dashed border-slate-800 bg-slate-950/30 text-xs font-medium text-slate-600">
                            No class scheduled
                          </div>
                        )}
                      </td>
                    );
                  }

                  const isPersistedUnfixable = unfixableSet.has(cls.id);
                  const isPreviewUnfixable = previewUnfixableSet.has(cls.id);
                  const isAffectedNow = affectedSet.has(cls.id);
                  const previewChange = previewChangeById.get(cls.id);

                  const isChanged =
                    cls.wasFixed ||
                    cls.teacher !== cls.originalTeacher ||
                    cls.room !== cls.originalRoom ||
                    cls.slot !== cls.originalSlot;

                  let cardStyle = cls.isLab
                    ? "border-violet-500/40 bg-violet-950/25"
                    : "border-sky-500/35 bg-sky-950/20";

                  let statusBadge: { label: string; cls: string } | null = null;

                  if (isPersistedUnfixable || isPreviewUnfixable) {
                    cardStyle =
                      "border-2 border-red-500 bg-red-950/55 shadow-lg shadow-red-950/40";
                    statusBadge = {
                      label: "UNFIXABLE",
                      cls: "bg-red-500 text-white",
                    };
                  } else if (isAffectedNow) {
                    cardStyle =
                      "border-2 border-red-400 bg-red-950/45 animate-pulse-affected";
                    statusBadge = {
                      label: previewChange ? "AFFECTED · FIX READY" : "AFFECTED",
                      cls: "bg-red-500/90 text-white",
                    };
                  } else if (isChanged) {
                    cardStyle =
                      "border-2 border-emerald-500/75 bg-emerald-950/35 shadow-md shadow-emerald-950/30";
                    statusBadge = {
                      label: "FIXED",
                      cls: "bg-emerald-500/90 text-slate-950",
                    };
                  }

                  return (
                    <td key={group} className="align-top">
                      <div
                        className={`flex min-h-[112px] flex-col justify-between rounded-xl border p-3 transition-all ${cardStyle}`}
                      >
                        <div className="flex items-start justify-between gap-2">
                          <div>
                            <div className="flex items-center gap-1.5">
                              <span className="text-sm font-bold text-white sm:text-base">
                                {cls.subject}
                              </span>
                              {cls.isLab && (
                                <span className="rounded bg-violet-500/30 px-1.5 py-0.5 text-[10px] font-bold uppercase text-violet-200">
                                  LAB
                                </span>
                              )}
                            </div>
                          </div>
                          {statusBadge && (
                            <span
                              className={`shrink-0 rounded px-1.5 py-0.5 text-[10px] font-extrabold tracking-wide ${statusBadge.cls}`}
                            >
                              {statusBadge.label}
                            </span>
                          )}
                        </div>

                        <div className="mt-2.5 space-y-1 text-xs sm:text-sm">
                          <div className="flex flex-wrap items-center gap-x-1.5 text-slate-200">
                            <span className="text-slate-400">Teacher:</span>
                            {cls.teacher !== cls.originalTeacher && (
                              <span className="text-red-300/90 line-through">
                                {cls.originalTeacher}
                              </span>
                            )}
                            <span
                              className={`font-semibold ${
                                cls.teacher !== cls.originalTeacher
                                  ? "text-emerald-300"
                                  : "text-white"
                              }`}
                            >
                              {cls.teacher}
                            </span>
                          </div>

                          <div className="flex flex-wrap items-center gap-x-1.5 text-slate-200">
                            <span className="text-slate-400">Room:</span>
                            {cls.room !== cls.originalRoom && (
                              <span className="text-red-300/90 line-through">
                                {cls.originalRoom}
                              </span>
                            )}
                            <span
                              className={`font-semibold ${
                                cls.room !== cls.originalRoom
                                  ? "text-emerald-300"
                                  : "text-white"
                              }`}
                            >
                              {cls.room}
                            </span>
                          </div>

                          {cls.slot !== cls.originalSlot && (
                            <div className="text-[11px] font-medium text-emerald-300">
                              Moved from{" "}
                              <span className="line-through text-red-300/90">
                                {cls.originalSlot}
                              </span>{" "}
                              → {cls.slot}
                            </div>
                          )}

                          {previewChange && !isPreviewUnfixable && (
                            <div className="mt-1.5 rounded-md border border-emerald-500/40 bg-emerald-950/70 px-2 py-1 text-[11px] font-medium text-emerald-200">
                              Proposed:{" "}
                              {previewChange.toSlot !== previewChange.fromSlot
                                ? `move to ${previewChange.toSlot}, `
                                : ""}
                              {previewChange.toTeacher}, {previewChange.toRoom}
                            </div>
                          )}
                        </div>
                      </div>
                    </td>
                  );
                })}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

