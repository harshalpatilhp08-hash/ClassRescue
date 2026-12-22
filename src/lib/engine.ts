import {
  DECLARED_FREE_ROOMS,
  DECLARED_FREE_TEACHERS,
  ROOMS,
  ROOM_BY_NAME,
  SLOTS,
  TEACHERS,
  cloneTimetable,
  formatClassName,
  formatRanges,
} from "./data";
import {
  BrokenFix,
  FixChange,
  FixStrategy,
  FragilityItem,
  FragilityReport,
  RejectionReason,
  RescueResult,
  SolutionMetrics,
  SolutionOption,
  StressTestReport,
  StressTestScenarioSummary,
  TimetableClass,
  Unavailability,
  UnfixableClass,
  WhyNotOthers,
} from "./types";
import {
  canRoomHostClassAtSlot,
  canTeacherTakeClassAtSlot,
  isRoomDeclaredFree,
  isTeacherDeclaredFree,
  isUnavailable,
  validate,
} from "./validate";

interface CandidateAssignment {
  slot: string;
  teacher: string;
  room: string;
  strategy: FixStrategy;
  priority: number; // 0 = same slot single change, 1 = same slot both, 2 = moved
  moved: number; // 0 or 1
  resourcesChanged: number; // sum of slot, teacher, room changes
}

interface SearchState {
  fixedCount: number;
  classesMoved: number;
  resourcesChanged: number;
  backupSlotsLeft: number;
  assignments: Map<string, CandidateAssignment>; // classId -> assignment (only fixed classes)
  unfixableIds: Set<string>;
}

/**
 * Merges duplicate unavailability entries deterministically.
 */
export function mergeDisruptions(
  existing: Unavailability[],
  incoming: Unavailability[]
): Unavailability[] {
  const seen = new Set<string>();
  const out: Unavailability[] = [];
  for (const d of [...existing, ...incoming]) {
    const key = `${d.type}|${d.name}|${d.from}|${d.to}`;
    if (!seen.has(key)) {
      seen.add(key);
      out.push({ ...d });
    }
  }
  return out;
}

/**
 * Finds classes from the CURRENT timetable that are affected by the active disruptions.
 */
export function findAffectedClasses(
  currentTimetable: TimetableClass[],
  disruptions: Unavailability[]
): TimetableClass[] {
  return currentTimetable.filter((cls) => {
    const teacherOut = isUnavailable("teacher", cls.teacher, cls.slot, disruptions);
    const roomOut = isUnavailable("room", cls.room, cls.slot, disruptions);
    return teacherOut !== null || roomOut !== null;
  });
}

/**
 * Detects previously fixed classes whose fix just broke under the new disruptions.
 */
function detectBrokenFixes(
  currentTimetable: TimetableClass[],
  allDisruptions: Unavailability[]
): BrokenFix[] {
  const broken: BrokenFix[] = [];
  for (const cls of currentTimetable) {
    if (!cls.wasFixed) continue;
    const teacherOut = isUnavailable("teacher", cls.teacher, cls.slot, allDisruptions);
    const roomOut = isUnavailable("room", cls.room, cls.slot, allDisruptions);
    if (!teacherOut && !roomOut) continue;

    const reasons: string[] = [];
    if (teacherOut) {
      const label =
        cls.teacher !== cls.originalTeacher ? "Replacement teacher" : "Teacher";
      reasons.push(
        `${label} ${cls.teacher} is now unavailable (${teacherOut.from}-${teacherOut.to})`
      );
    }
    if (roomOut) {
      const label = cls.room !== cls.originalRoom ? "Replacement room" : "Room";
      reasons.push(
        `${label} ${cls.room} is now unavailable (${roomOut.from}-${roomOut.to})`
      );
    }

    broken.push({
      classId: cls.id,
      className: formatClassName(cls),
      slot: cls.slot,
      previousTeacher: cls.teacher,
      previousRoom: cls.room,
      previousSlot: cls.slot,
      reason: reasons.join("; "),
    });
  }
  return broken;
}

/**
 * Counts how many declared-free teacher slots and room slots remain available
 * (not unavailable and not used by any active class). Higher = more backup left free.
 */
function countBackupSlotsLeft(
  activeClasses: TimetableClass[],
  disruptions: Unavailability[]
): number {
  const busyTeacherSlot = new Set(activeClasses.map((c) => `${c.slot}|${c.teacher}`));
  const busyRoomSlot = new Set(activeClasses.map((c) => `${c.slot}|${c.room}`));

  let count = 0;
  for (const slot of SLOTS) {
    for (const teacher of TEACHERS) {
      if (
        isTeacherDeclaredFree(teacher, slot.id) &&
        !isUnavailable("teacher", teacher, slot.id, disruptions) &&
        !busyTeacherSlot.has(`${slot.id}|${teacher}`)
      ) {
        count += 1;
      }
    }
    for (const room of ROOMS) {
      if (
        isRoomDeclaredFree(room.name, slot.id) &&
        !isUnavailable("room", room.name, slot.id, disruptions) &&
        !busyRoomSlot.has(`${slot.id}|${room.name}`)
      ) {
        count += 1;
      }
    }
  }
  return count;
}

/**
 * Generates all valid individual candidate assignments for a single affected class,
 * ordered by:
 *   (a) same time, replace only the unavailable teacher or room
 *   (b) same time, replace both (if needed)
 *   (c) move to another slot where class, teacher, and room are free and not unavailable
 */
function generateCandidates(
  cls: TimetableClass,
  disruptions: Unavailability[]
): CandidateAssignment[] {
  const candidates: CandidateAssignment[] = [];
  const seen = new Set<string>();

  const pushCandidate = (
    slot: string,
    teacher: string,
    room: string
  ) => {
    const key = `${slot}|${teacher}|${room}`;
    if (seen.has(key)) return;
    seen.add(key);

    const sameSlot = slot === cls.slot;
    const teacherChanged = teacher !== cls.teacher;
    const roomChanged = room !== cls.room;
    const moved = sameSlot ? 0 : 1;
    const resourcesChanged = moved + (teacherChanged ? 1 : 0) + (roomChanged ? 1 : 0);

    let strategy: FixStrategy;
    let priority: number;
    if (sameSlot && teacherChanged && !roomChanged) {
      strategy = "same-slot-teacher";
      priority = 0;
    } else if (sameSlot && !teacherChanged && roomChanged) {
      strategy = "same-slot-room";
      priority = 0;
    } else if (sameSlot) {
      strategy = "same-slot-both";
      priority = 1;
    } else {
      strategy = "moved";
      priority = 2;
    }

    candidates.push({
      slot,
      teacher,
      room,
      strategy,
      priority,
      moved,
      resourcesChanged,
    });
  };

  // (a) & (b) Same slot first
  for (const teacher of TEACHERS) {
    if (!canTeacherTakeClassAtSlot(teacher, cls.slot, cls, disruptions)) continue;
    for (const room of ROOMS) {
      if (!canRoomHostClassAtSlot(room.name, cls.slot, cls, disruptions)) continue;
      // Must actually fix the conflict (different from unavailable combo)
      if (isUnavailable("teacher", teacher, cls.slot, disruptions)) continue;
      if (isUnavailable("room", room.name, cls.slot, disruptions)) continue;
      pushCandidate(cls.slot, teacher, room.name);
    }
  }

  // (c) Move to another slot
  for (const slot of SLOTS) {
    if (slot.id === cls.slot) continue;
    for (const teacher of TEACHERS) {
      if (!canTeacherTakeClassAtSlot(teacher, slot.id, cls, disruptions)) continue;
      for (const room of ROOMS) {
        if (!canRoomHostClassAtSlot(room.name, slot.id, cls, disruptions)) continue;
        pushCandidate(slot.id, teacher, room.name);
      }
    }
  }

  candidates.sort((a, b) => {
    if (a.priority !== b.priority) return a.priority - b.priority;
    if (a.moved !== b.moved) return a.moved - b.moved;
    if (a.resourcesChanged !== b.resourcesChanged)
      return a.resourcesChanged - b.resourcesChanged;
    if (a.slot !== b.slot) return a.slot.localeCompare(b.slot);
    if (a.teacher !== b.teacher) return a.teacher.localeCompare(b.teacher);
    return a.room.localeCompare(b.room);
  });

  return candidates;
}

function compareStates(a: SearchState, b: SearchState): number {
  // 1. Most affected classes fixed
  if (a.fixedCount !== b.fixedCount) return b.fixedCount - a.fixedCount;
  // 2. Fewest classes moved
  if (a.classesMoved !== b.classesMoved) return a.classesMoved - b.classesMoved;
  // 3. Fewest total resource changes (keeps same teacher/room/time)
  if (a.resourcesChanged !== b.resourcesChanged)
    return a.resourcesChanged - b.resourcesChanged;
  // 4. Most backup slots left free
  if (a.backupSlotsLeft !== b.backupSlotsLeft)
    return b.backupSlotsLeft - a.backupSlotsLeft;
  // 5. Deterministic tie-break by sorted assignment signature
  return signatureOf(a).localeCompare(signatureOf(b));
}

function signatureOf(state: SearchState): string {
  const entries = Array.from(state.assignments.entries()).sort((a, b) =>
    a[0].localeCompare(b[0])
  );
  return entries
    .map(([id, a]) => `${id}:${a.slot}/${a.teacher}/${a.room}`)
    .join(";");
}

function buildHumanReasons(
  cls: TimetableClass,
  assignment: CandidateAssignment,
  disruptions: Unavailability[],
  brokenFix: BrokenFix | undefined
): string[] {
  const reasons: string[] = [];

  if (brokenFix) {
    reasons.push(`Repaired broken previous fix: ${brokenFix.reason}`);
  } else {
    const tOut = isUnavailable("teacher", cls.teacher, cls.slot, disruptions);
    const rOut = isUnavailable("room", cls.room, cls.slot, disruptions);
    if (tOut) {
      reasons.push(`${cls.teacher} is unavailable ${tOut.from}-${tOut.to}`);
    }
    if (rOut) {
      reasons.push(`${cls.room} is unavailable ${rOut.from}-${rOut.to}`);
    }
  }

  if (assignment.slot === cls.slot) {
    if (assignment.teacher !== cls.teacher) {
      const freeRanges = DECLARED_FREE_TEACHERS[assignment.teacher];
      reasons.push(
        `${assignment.teacher} is free ${formatRanges(freeRanges)}`
      );
    } else {
      reasons.push(`${assignment.teacher} unchanged`);
    }

    if (assignment.room !== cls.room) {
      const freeRanges = DECLARED_FREE_ROOMS[assignment.room];
      const labNote = cls.isLab ? " (lab room)" : "";
      reasons.push(
        `${assignment.room} is free ${formatRanges(freeRanges)}${labNote}`
      );
    } else {
      reasons.push(`Room ${assignment.room} unchanged`);
    }
  } else {
    reasons.push(
      `${cls.classGroup} is free at ${assignment.slot} — moved from ${cls.slot}`
    );
    if (assignment.teacher !== cls.teacher) {
      reasons.push(
        `${assignment.teacher} is free ${formatRanges(
          DECLARED_FREE_TEACHERS[assignment.teacher]
        )}`
      );
    } else {
      reasons.push(
        `${assignment.teacher} is free ${formatRanges(
          DECLARED_FREE_TEACHERS[assignment.teacher]
        )} (same teacher)`
      );
    }
    if (assignment.room !== cls.room) {
      const labNote = cls.isLab ? " (lab room)" : "";
      reasons.push(
        `${assignment.room} is free ${formatRanges(
          DECLARED_FREE_ROOMS[assignment.room]
        )}${labNote}`
      );
    } else {
      reasons.push(`Room ${assignment.room} is free at ${assignment.slot}`);
    }
  }

  return reasons;
}

/**
 * Standout Feature #1: "Why not others?"
 * For a given class and target slot, explains why every other teacher and room
 * was not chosen using exact schedule/free-period/availability checks.
 */
function buildWhyNotOthers(
  cls: TimetableClass,
  targetSlot: string,
  chosenTeacher: string | null,
  chosenRoom: string | null,
  activeOtherClasses: TimetableClass[],
  disruptions: Unavailability[]
): WhyNotOthers {
  const teacherReasons: RejectionReason[] = TEACHERS.map((teacher) => {
    const isChosen = teacher === chosenTeacher;
    const isOriginal = teacher === cls.originalTeacher;
    if (isChosen) {
      const isKept = teacher === cls.teacher && targetSlot === cls.slot;
      return {
        name: teacher,
        isChosen: true,
        isOriginal,
        status: isKept ? "kept-original" : "chosen",
        reason: isKept
          ? `Kept (${teacher} available at ${targetSlot})`
          : `Selected (free ${formatRanges(DECLARED_FREE_TEACHERS[teacher])})`,
      };
    }

    const out = isUnavailable("teacher", teacher, targetSlot, disruptions);
    if (out) {
      return {
        name: teacher,
        isChosen: false,
        isOriginal,
        status: "rejected",
        reason: `Unavailable ${out.from}-${out.to}`,
      };
    }

    const conflict = activeOtherClasses.find(
      (c) => c.id !== cls.id && c.slot === targetSlot && c.teacher === teacher
    );
    if (conflict) {
      return {
        name: teacher,
        isChosen: false,
        isOriginal,
        status: "rejected",
        reason: `Teaching ${formatClassName(conflict)} at ${targetSlot}`,
      };
    }

    const isOwnOriginal =
      teacher === cls.originalTeacher && targetSlot === cls.originalSlot;
    const isOwnCurrent = teacher === cls.teacher && targetSlot === cls.slot;
    if (!isOwnOriginal && !isOwnCurrent && !isTeacherDeclaredFree(teacher, targetSlot)) {
      const freeInfo = DECLARED_FREE_TEACHERS[teacher];
      return {
        name: teacher,
        isChosen: false,
        isOriginal,
        status: "rejected",
        reason: freeInfo
          ? `Not free ${targetSlot} (free only ${formatRanges(freeInfo)})`
          : `Not free ${targetSlot} (no declared free period)`,
      };
    }

    return {
      name: teacher,
      isChosen: false,
      isOriginal,
      status: "valid-alternative",
      reason:
        chosenTeacher !== null
          ? `Also free ${targetSlot} — ${
              chosenTeacher === cls.teacher
                ? `kept current teacher ${chosenTeacher}`
                : "ranked alternative"
            }`
          : `Free ${targetSlot} (blocked by room/class constraint)`,
    };
  });

  const roomReasons: RejectionReason[] = ROOMS.map((room) => {
    const isChosen = room.name === chosenRoom;
    const isOriginal = room.name === cls.originalRoom;
    if (isChosen) {
      const isKept = room.name === cls.room && targetSlot === cls.slot;
      return {
        name: room.name,
        isLab: room.isLab,
        isChosen: true,
        isOriginal,
        status: isKept ? "kept-original" : "chosen",
        reason: isKept
          ? `Kept unchanged at ${targetSlot}`
          : `Selected (free ${formatRanges(DECLARED_FREE_ROOMS[room.name])}${
              room.isLab ? ", lab room" : ""
            })`,
      };
    }

    if (cls.isLab && !room.isLab) {
      return {
        name: room.name,
        isLab: room.isLab,
        isChosen: false,
        isOriginal,
        status: "rejected",
        reason: "Not a lab room (labs need a lab)",
      };
    }

    const out = isUnavailable("room", room.name, targetSlot, disruptions);
    if (out) {
      return {
        name: room.name,
        isLab: room.isLab,
        isChosen: false,
        isOriginal,
        status: "rejected",
        reason: `Unavailable ${out.from}-${out.to}`,
      };
    }

    const conflict = activeOtherClasses.find(
      (c) => c.id !== cls.id && c.slot === targetSlot && c.room === room.name
    );
    if (conflict) {
      return {
        name: room.name,
        isLab: room.isLab,
        isChosen: false,
        isOriginal,
        status: "rejected",
        reason: `Occupied by ${formatClassName(conflict)} at ${targetSlot}`,
      };
    }

    const isOwnOriginal =
      room.name === cls.originalRoom && targetSlot === cls.originalSlot;
    const isOwnCurrent = room.name === cls.room && targetSlot === cls.slot;
    if (!isOwnOriginal && !isOwnCurrent && !isRoomDeclaredFree(room.name, targetSlot)) {
      const freeInfo = DECLARED_FREE_ROOMS[room.name];
      return {
        name: room.name,
        isLab: room.isLab,
        isChosen: false,
        isOriginal,
        status: "rejected",
        reason: freeInfo
          ? `Not free ${targetSlot} (free only ${formatRanges(freeInfo)})`
          : `Not free ${targetSlot} (no declared free period)`,
      };
    }

    return {
      name: room.name,
      isLab: room.isLab,
      isChosen: false,
      isOriginal,
      status: "valid-alternative",
      reason:
        chosenRoom !== null
          ? `Also free ${targetSlot} — ${
              chosenRoom === cls.room
                ? `kept current room ${chosenRoom}`
                : "ranked alternative"
            }`
          : `Free ${targetSlot} (blocked by teacher/class constraint)`,
    };
  });

  return {
    classId: cls.id,
    className: formatClassName(cls),
    targetSlot,
    teachers: teacherReasons,
    rooms: roomReasons,
  };
}

function buildUnfixableReasons(
  cls: TimetableClass,
  activeOtherClasses: TimetableClass[],
  disruptions: Unavailability[]
): string[] {
  const reasons: string[] = [];
  const tOut = isUnavailable("teacher", cls.teacher, cls.slot, disruptions);
  const rOut = isUnavailable("room", cls.room, cls.slot, disruptions);
  if (tOut) {
    reasons.push(`${cls.teacher} is unavailable ${tOut.from}-${tOut.to}`);
  }
  if (rOut) {
    reasons.push(`${cls.room} is unavailable ${rOut.from}-${rOut.to}`);
  }

  // Check per slot why it failed
  for (const slot of SLOTS) {
    const groupBusy = activeOtherClasses.find(
      (c) => c.id !== cls.id && c.slot === slot.id && c.classGroup === cls.classGroup
    );
    if (slot.id !== cls.slot && groupBusy) {
      reasons.push(
        `${slot.id}: ${cls.classGroup} already has ${groupBusy.subject}`
      );
      continue;
    }

    const viableTeachers = TEACHERS.filter((t) => {
      if (!canTeacherTakeClassAtSlot(t, slot.id, cls, disruptions)) return false;
      return !activeOtherClasses.some(
        (c) => c.id !== cls.id && c.slot === slot.id && c.teacher === t
      );
    });

    const viableRooms = ROOMS.filter((r) => {
      if (!canRoomHostClassAtSlot(r.name, slot.id, cls, disruptions)) return false;
      return !activeOtherClasses.some(
        (c) => c.id !== cls.id && c.slot === slot.id && c.room === r.name
      );
    });

    if (viableTeachers.length === 0) {
      reasons.push(`${slot.id}: no free, available teacher`);
    } else if (viableRooms.length === 0) {
      reasons.push(
        cls.isLab
          ? `${slot.id}: no free, available lab room`
          : `${slot.id}: no free, available room`
      );
    }
  }

  return reasons;
}

/**
 * Builds a concise, template-driven student notice (ready to Copy or share on WhatsApp).
 * Purely deterministic — zero AI generation.
 */
export function buildStudentNotice(
  changes: FixChange[],
  unfixable: UnfixableClass[]
): string {
  const lines: string[] = ["📢 Timetable Update (ClassRescue)"];

  for (const ch of changes) {
    const parts: string[] = [];
    if (ch.toSlot !== ch.fromSlot) {
      parts.push(`moved from ${ch.fromSlot} to ${ch.toSlot}`);
    } else {
      parts.push(`${ch.toSlot}`);
    }
    if (ch.toTeacher !== ch.fromTeacher) {
      parts.push(`with ${ch.toTeacher} (in place of ${ch.fromTeacher})`);
    } else {
      parts.push(`with ${ch.toTeacher}`);
    }
    if (ch.toRoom !== ch.fromRoom) {
      parts.push(`in Room ${ch.toRoom} (shifted from ${ch.fromRoom})`);
    } else {
      parts.push(`in ${ch.toRoom.startsWith("Lab") ? ch.toRoom : `Room ${ch.toRoom}`}`);
    }
    lines.push(`• ${ch.className}: ${parts.join(", ")}.`);
  }

  for (const u of unfixable) {
    lines.push(
      `• ⚠️ ${u.className} (${u.slot}): currently unscheduled — await department update.`
    );
  }

  if (changes.length === 0 && unfixable.length === 0) {
    lines.push("• No classes are affected. Schedule remains unchanged.");
  }

  lines.push("Please reach on time.");
  return lines.join("\n");
}

function describeOptionLabel(changes: FixChange[], unfixable: UnfixableClass[]): string {
  if (changes.length === 0 && unfixable.length > 0) {
    return "No valid reassignment found";
  }
  if (changes.length === 1) {
    const ch = changes[0];
    if (ch.toSlot !== ch.fromSlot) {
      return `Move ${ch.className} to ${ch.toSlot} (${ch.toRoom}, ${ch.toTeacher})`;
    }
    if (ch.toTeacher !== ch.fromTeacher && ch.toRoom === ch.fromRoom) {
      return `${ch.toTeacher} covers ${ch.className} (${ch.toSlot}, ${ch.toRoom})`;
    }
    if (ch.toRoom !== ch.fromRoom && ch.toTeacher === ch.fromTeacher) {
      return `Shift ${ch.className} to ${ch.toRoom} (${ch.toSlot}, ${ch.toTeacher})`;
    }
    return `${ch.className}: ${ch.toTeacher}, ${ch.toRoom} (${ch.toSlot})`;
  }
  const moved = changes.filter((c) => c.toSlot !== c.fromSlot).length;
  return `${changes.length} class${changes.length === 1 ? "" : "es"} updated (${
    moved === 0 ? "all same time" : `${moved} moved`
  })`;
}

/**
 * Pure backtracking scheduler.
 * Solves ALL affected classes together, minimizes changes, runs validate() on
 * every candidate solution, and returns up to 3 top-ranked distinct options.
 */
export function solveRescue(
  currentTimetable: TimetableClass[],
  existingDisruptions: Unavailability[],
  newDisruptions: Unavailability[],
  options?: { maxOptions?: number }
): RescueResult {
  const maxOptions = options?.maxOptions ?? 3;
  const allDisruptions = mergeDisruptions(existingDisruptions, newDisruptions);
  const brokenFixes = detectBrokenFixes(currentTimetable, allDisruptions);
  const brokenById = new Map(brokenFixes.map((b) => [b.classId, b]));
  const affectedClasses = findAffectedClasses(currentTimetable, allDisruptions);
  const affectedIds = new Set(affectedClasses.map((c) => c.id));

  if (affectedClasses.length === 0) {
    return {
      status: "no-impact",
      message: "No classes in the current timetable are affected by this disruption.",
      clarification: null,
      unavailable: newDisruptions,
      affectedClassIds: [],
      brokenFixes: [],
      options: [],
      singleOptionNote: null,
    };
  }

  const unaffectedClasses = currentTimetable.filter((c) => !affectedIds.has(c.id));

  // Pre-build candidates for each affected class
  const candidatesByClass = new Map<string, CandidateAssignment[]>();
  for (const cls of affectedClasses) {
    candidatesByClass.set(cls.id, generateCandidates(cls, allDisruptions));
  }

  // Order affected classes with fewest candidates first (MRV heuristic)
  const orderedAffected = [...affectedClasses].sort((a, b) => {
    const la = candidatesByClass.get(a.id)?.length ?? 0;
    const lb = candidatesByClass.get(b.id)?.length ?? 0;
    return la - lb;
  });

  // Track occupied slots for unaffected classes to prune early
  const baseTeacherBusy = new Set<string>();
  const baseClassBusy = new Set<string>();
  const baseRoomBusy = new Set<string>();
  for (const c of unaffectedClasses) {
    baseTeacherBusy.add(`${c.slot}|${c.teacher}`);
    baseClassBusy.add(`${c.slot}|${c.classGroup}`);
    baseRoomBusy.add(`${c.slot}|${c.room}`);
  }

  const allSolutions: SearchState[] = [];
  const seenSignatures = new Set<string>();
  let bestFixedCount = -1;

  const workingAssignments = new Map<string, CandidateAssignment>();
  const workingUnfixable = new Set<string>();

  const teacherBusy = new Set(baseTeacherBusy);
  const classBusy = new Set(baseClassBusy);
  const roomBusy = new Set(baseRoomBusy);

  // Cap search exploration safely for pathological inputs
  let nodesVisited = 0;
  const MAX_NODES = 15000;

  function backtrack(
    index: number,
    fixedCount: number,
    classesMoved: number,
    resourcesChanged: number
  ) {
    if (nodesVisited++ > MAX_NODES) return;

    const remaining = orderedAffected.length - index;
    // Prune branches that cannot possibly match bestFixedCount
    if (fixedCount + remaining < bestFixedCount) return;

    if (index === orderedAffected.length) {
      // Build active class list and run authoritative validate()
      const activeClasses: TimetableClass[] = cloneTimetable(unaffectedClasses);
      for (const cls of orderedAffected) {
        const assigned = workingAssignments.get(cls.id);
        if (!assigned) continue;
        activeClasses.push({
          ...cls,
          slot: assigned.slot,
          teacher: assigned.teacher,
          room: assigned.room,
        });
      }

      const check = validate(activeClasses, allDisruptions, currentTimetable);
      if (!check.valid) {
        // Reject any result that fails validate()
        return;
      }

      const backupSlotsLeft = countBackupSlotsLeft(activeClasses, allDisruptions);
      const state: SearchState = {
        fixedCount,
        classesMoved,
        resourcesChanged,
        backupSlotsLeft,
        assignments: new Map(workingAssignments),
        unfixableIds: new Set(workingUnfixable),
      };

      const sig = signatureOf(state);
      if (fixedCount > bestFixedCount) {
        bestFixedCount = fixedCount;
        allSolutions.length = 0;
        seenSignatures.clear();
      }
      if (!seenSignatures.has(sig)) {
        seenSignatures.add(sig);
        allSolutions.push(state);
      }
      return;
    }

    const cls = orderedAffected[index];
    const candidates = candidatesByClass.get(cls.id) ?? [];

    // Try every valid assignment first
    for (const cand of candidates) {
      const tKey = `${cand.slot}|${cand.teacher}`;
      const cKey = `${cand.slot}|${cls.classGroup}`;
      const rKey = `${cand.slot}|${cand.room}`;
      if (teacherBusy.has(tKey) || classBusy.has(cKey) || roomBusy.has(rKey)) {
        continue;
      }

      teacherBusy.add(tKey);
      classBusy.add(cKey);
      roomBusy.add(rKey);
      workingAssignments.set(cls.id, cand);

      backtrack(
        index + 1,
        fixedCount + 1,
        classesMoved + cand.moved,
        resourcesChanged + cand.resourcesChanged
      );

      workingAssignments.delete(cls.id);
      teacherBusy.delete(tKey);
      classBusy.delete(cKey);
      roomBusy.delete(rKey);
    }

    // Only allow leaving this class unfixable if we haven't already found a
    // strictly better fixedCount (maximizes fixed classes).
    if (fixedCount + (remaining - 1) >= bestFixedCount) {
      workingUnfixable.add(cls.id);
      backtrack(index + 1, fixedCount, classesMoved, resourcesChanged);
      workingUnfixable.delete(cls.id);
    }
  }

  backtrack(0, 0, 0, 0);

  // Rank all optimal-coverage solutions
  allSolutions.sort(compareStates);

  // Keep up to `maxOptions` distinct options
  const topStates = allSolutions.slice(0, Math.max(1, maxOptions));

  const builtOptions: SolutionOption[] = topStates.map((state, idx) => {
    const nextTimetable = cloneTimetable(currentTimetable);
    const activeClasses: TimetableClass[] = [];
    const changes: FixChange[] = [];
    const unfixable: UnfixableClass[] = [];

    for (const cls of nextTimetable) {
      const assigned = state.assignments.get(cls.id);
      if (assigned) {
        const prev = currentTimetable.find((c) => c.id === cls.id)!;
        const brokenFix = brokenById.get(cls.id);
        const reasons = buildHumanReasons(prev, assigned, allDisruptions, brokenFix);

        cls.fixHistory = [
          ...cls.fixHistory,
          {
            slot: assigned.slot,
            teacher: assigned.teacher,
            room: assigned.room,
            reason: reasons.join("; "),
          },
        ];
        cls.slot = assigned.slot;
        cls.teacher = assigned.teacher;
        cls.room = assigned.room;
        cls.wasFixed = true;
        cls.fixNote = reasons.join("; ");

        changes.push({
          classId: cls.id,
          className: formatClassName(cls),
          classGroup: cls.classGroup,
          subject: cls.subject,
          isLab: cls.isLab,
          fromSlot: prev.slot,
          toSlot: assigned.slot,
          fromTeacher: prev.teacher,
          toTeacher: assigned.teacher,
          fromRoom: prev.room,
          toRoom: assigned.room,
          strategy: assigned.strategy,
          reasons,
          wasBrokenFix: Boolean(brokenFix),
          previousFixNote: brokenFix?.reason,
        });
        activeClasses.push(cls);
      } else if (!state.unfixableIds.has(cls.id)) {
        activeClasses.push(cls);
      }
    }

    const whyNotOthers: WhyNotOthers[] = [];

    for (const ch of changes) {
      const prev = currentTimetable.find((c) => c.id === ch.classId)!;
      whyNotOthers.push(
        buildWhyNotOthers(
          prev,
          ch.toSlot,
          ch.toTeacher,
          ch.toRoom,
          activeClasses,
          allDisruptions
        )
      );
    }

    for (const cls of affectedClasses) {
      if (!state.unfixableIds.has(cls.id)) continue;
      const why = buildWhyNotOthers(
        cls,
        cls.slot,
        null,
        null,
        activeClasses,
        allDisruptions
      );
      whyNotOthers.push(why);
      unfixable.push({
        classId: cls.id,
        className: formatClassName(cls),
        classGroup: cls.classGroup,
        subject: cls.subject,
        slot: cls.slot,
        teacher: cls.teacher,
        room: cls.room,
        isLab: cls.isLab,
        reasons: buildUnfixableReasons(cls, activeClasses, allDisruptions),
        whyNotOthers: why,
      });
    }

    const validation = validate(activeClasses, allDisruptions, currentTimetable);

    const metrics: SolutionMetrics = {
      fixedCount: state.fixedCount,
      unfixableCount: state.unfixableIds.size,
      classesMoved: state.classesMoved,
      resourcesChanged: state.resourcesChanged,
      backupSlotsLeft: state.backupSlotsLeft,
    };

    return {
      rank: idx + 1,
      label: describeOptionLabel(changes, unfixable),
      recommended: idx === 0,
      changes,
      unfixable,
      nextTimetable,
      validation,
      metrics,
      noticeText: buildStudentNotice(changes, unfixable),
      whyNotOthers,
    };
  });

  const best = builtOptions[0];
  let status: RescueResult["status"];
  let message: string;
  if (!best || best.metrics.unfixableCount === affectedClasses.length) {
    status = "unfixable";
    const names = best?.unfixable.map((u) => u.className).join(", ") ?? "affected classes";
    message = `Cannot fix ${names} with the declared free periods and rooms.`;
  } else if (best.metrics.unfixableCount > 0) {
    status = "partial";
    message = `Fixed ${best.metrics.fixedCount} class(es); ${best.metrics.unfixableCount} cannot be fixed.`;
  } else {
    status = "fixed";
    message =
      brokenFixes.length > 0
        ? `Previous fix broke and was repaired! ${best.metrics.fixedCount} class(es) verified clash-free.`
        : `All ${best.metrics.fixedCount} affected class(es) fixed and verified clash-free.`;
  }

  const singleOptionNote =
    builtOptions.length === 1
      ? best && best.changes.length > 0
        ? "Only 1 valid option exists under the declared free periods and lab rules."
        : "No valid reassignment options exist for the unfixable class(es)."
      : null;

  return {
    status,
    message,
    clarification: null,
    unavailable: newDisruptions,
    affectedClassIds: affectedClasses.map((c) => c.id),
    brokenFixes,
    options: builtOptions,
    singleOptionNote,
  };
}

/**
 * Standout Feature #2: Stress Test
 * Runs every single teacher & room outage, and every pair of outages,
 * from each start time (10, 11, 12 -> end 13) on a copy of the data.
 * Computes real totals: scenarios tested, fully fixed, reported unfixable, clashes created.
 */
export function runStressTest(
  baseTimetable: TimetableClass[],
  baseDisruptions: Unavailability[] = []
): StressTestReport {
  const startMs = typeof performance !== "undefined" ? performance.now() : Date.now();

  const resources: { type: "teacher" | "room"; name: string }[] = [
    ...TEACHERS.map((name) => ({ type: "teacher" as const, name })),
    ...ROOMS.map((r) => ({ type: "room" as const, name: r.name })),
  ];

  const startTimes = [10, 11, 12];
  let singleScenarios = 0;
  let pairScenarios = 0;
  let fullyFixed = 0;
  let noImpact = 0;
  let reportedUnfixable = 0;
  let clashesCreated = 0;
  const sampleUnfixable: StressTestScenarioSummary[] = [];

  const evaluateScenario = (label: string, outages: Unavailability[]) => {
    const copy = cloneTimetable(baseTimetable);
    const res = solveRescue(copy, baseDisruptions, outages, { maxOptions: 1 });
    if (res.status === "no-impact") {
      noImpact += 1;
      return;
    }

    const best = res.options[0];
    if (!best) {
      reportedUnfixable += 1;
      return;
    }

    const clashCount = best.validation.valid ? 0 : best.validation.errors.length;
    clashesCreated += clashCount;

    if (res.status === "fixed") {
      fullyFixed += 1;
    } else {
      reportedUnfixable += 1;
      if (sampleUnfixable.length < 12) {
        sampleUnfixable.push({
          label,
          outages,
          status: res.status,
          fixedCount: best.metrics.fixedCount,
          unfixableCount: best.metrics.unfixableCount,
          unfixableClasses: best.unfixable.map((u) => u.className),
          clashes: clashCount,
        });
      }
    }
  };

  // Single outages from each start time
  for (const r of resources) {
    for (const from of startTimes) {
      singleScenarios += 1;
      const outage: Unavailability = { type: r.type, name: r.name, from, to: 13 };
      evaluateScenario(`${r.name} out ${from}-13`, [outage]);
    }
  }

  // Pair outages from each start time
  for (let i = 0; i < resources.length; i++) {
    for (let j = i + 1; j < resources.length; j++) {
      const r1 = resources[i];
      const r2 = resources[j];
      for (const from of startTimes) {
        pairScenarios += 1;
        const outages: Unavailability[] = [
          { type: r1.type, name: r1.name, from, to: 13 },
          { type: r2.type, name: r2.name, from, to: 13 },
        ];
        evaluateScenario(`${r1.name} + ${r2.name} out ${from}-13`, outages);
      }
    }
  }

  const endMs = typeof performance !== "undefined" ? performance.now() : Date.now();
  return {
    scenariosTested: singleScenarios + pairScenarios,
    singleScenarios,
    pairScenarios,
    fullyFixed,
    noImpact,
    reportedUnfixable,
    clashesCreated,
    durationMs: Math.round(endMs - startMs),
    sampleUnfixable,
  };
}

/**
 * Standout Feature #4: Fragility Warning
 * Before anything goes wrong (or after current disruptions), identifies every
 * single teacher or room whose all-day outage leaves a class unfixable.
 * Also reports critical pairs if single outages are currently survivable.
 */
export function computeFragility(
  timetable: TimetableClass[],
  activeDisruptions: Unavailability[] = []
): FragilityReport {
  const resources: { type: "teacher" | "room"; name: string }[] = [
    ...TEACHERS.map((name) => ({ type: "teacher" as const, name })),
    ...ROOMS.map((r) => ({ type: "room" as const, name: r.name })),
  ];

  const singlePointsOfFailure: FragilityItem[] = [];

  for (const r of resources) {
    // Skip resources already fully unavailable today
    const alreadyDown = activeDisruptions.some(
      (d) => d.type === r.type && d.name === r.name && d.from <= 10 && d.to >= 13
    );
    if (alreadyDown) continue;

    const res = solveRescue(
      cloneTimetable(timetable),
      activeDisruptions,
      [{ type: r.type, name: r.name, from: 10, to: 13 }],
      { maxOptions: 1 }
    );
    const best = res.options[0];
    if (best && best.unfixable.length > 0) {
      singlePointsOfFailure.push({
        type: r.type,
        name: r.name,
        unfixableClasses: best.unfixable.map((u) => `${u.className} (${u.slot})`),
        reasons: best.unfixable.map(
          (u) => u.reasons[0] ?? "No free backup available"
        ),
        severity: "critical",
      });
    }
  }

  // Also detect pair risks (most dangerous combinations)
  const pairRisks: FragilityReport["pairRisks"] = [];
  for (let i = 0; i < resources.length; i++) {
    for (let j = i + 1; j < resources.length; j++) {
      const r1 = resources[i];
      const r2 = resources[j];
      if (
        singlePointsOfFailure.some((s) => s.name === r1.name) ||
        singlePointsOfFailure.some((s) => s.name === r2.name)
      ) {
        continue;
      }
      const res = solveRescue(
        cloneTimetable(timetable),
        activeDisruptions,
        [
          { type: r1.type, name: r1.name, from: 10, to: 13 },
          { type: r2.type, name: r2.name, from: 10, to: 13 },
        ],
        { maxOptions: 1 }
      );
      const best = res.options[0];
      if (best && best.unfixable.length > 0) {
        pairRisks.push({
          pairLabel: `${r1.name} + ${r2.name}`,
          resources: [r1, r2],
          unfixableClasses: best.unfixable.map((u) => u.className),
        });
      }
    }
  }

  return {
    singlePointsOfFailure,
    pairRisks: pairRisks.slice(0, 6),
    totalChecked: resources.length,
  };
}

export function isRoomLab(roomName: string): boolean {
  return Boolean(ROOM_BY_NAME[roomName]?.isLab);
}

