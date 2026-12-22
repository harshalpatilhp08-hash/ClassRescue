import {
  DECLARED_FREE_ROOMS,
  DECLARED_FREE_TEACHERS,
  ROOM_BY_NAME,
  SLOT_BY_ID,
  isRangeCoveringSlot,
  rangesOverlap,
} from "./data";
import {
  ResourceType,
  TimeSlot,
  TimetableClass,
  Unavailability,
  ValidationCheck,
  ValidationResult,
} from "./types";

export function getSlot(slotId: string): TimeSlot {
  const slot = SLOT_BY_ID[slotId];
  if (!slot) {
    throw new Error(`Unknown time slot: ${slotId}`);
  }
  return slot;
}

export function isUnavailable(
  type: ResourceType,
  name: string,
  slotId: string,
  disruptions: Unavailability[]
): Unavailability | null {
  const slot = getSlot(slotId);
  for (const d of disruptions) {
    if (d.type === type && d.name === name && rangesOverlap(d, slot)) {
      return d;
    }
  }
  return null;
}

export function isTeacherDeclaredFree(teacher: string, slotId: string): boolean {
  const slot = getSlot(slotId);
  const ranges = DECLARED_FREE_TEACHERS[teacher];
  if (!ranges) return false;
  return ranges.some((r) => isRangeCoveringSlot(r, slot));
}

export function isRoomDeclaredFree(room: string, slotId: string): boolean {
  const slot = getSlot(slotId);
  const ranges = DECLARED_FREE_ROOMS[room];
  if (!ranges) return false;
  return ranges.some((r) => isRangeCoveringSlot(r, slot));
}

export function canTeacherTakeClassAtSlot(
  teacher: string,
  slotId: string,
  cls: TimetableClass,
  disruptions: Unavailability[]
): boolean {
  if (isUnavailable("teacher", teacher, slotId, disruptions)) return false;
  // Allowed if it's this class's own original assignment at its original slot,
  // or its current assignment at its current slot, or explicitly declared free.
  if (teacher === cls.originalTeacher && slotId === cls.originalSlot) return true;
  if (teacher === cls.teacher && slotId === cls.slot) return true;
  return isTeacherDeclaredFree(teacher, slotId);
}

export function canRoomHostClassAtSlot(
  room: string,
  slotId: string,
  cls: TimetableClass,
  disruptions: Unavailability[]
): boolean {
  const roomDef = ROOM_BY_NAME[room];
  if (!roomDef) return false;
  if (cls.isLab && !roomDef.isLab) return false;
  if (isUnavailable("room", room, slotId, disruptions)) return false;
  if (room === cls.originalRoom && slotId === cls.originalSlot) return true;
  if (room === cls.room && slotId === cls.slot) return true;
  return isRoomDeclaredFree(room, slotId);
}

/**
 * Single authoritative validator run on EVERY scheduling result.
 * Any candidate that fails validate() is rejected.
 *
 * `activeClasses` contains all classes that remain scheduled (unaffected + fixed).
 * Unfixable classes are explicitly excluded and reported separately.
 */
export function validate(
  activeClasses: TimetableClass[],
  disruptions: Unavailability[],
  baselineClasses?: TimetableClass[]
): ValidationResult {
  const errors: string[] = [];
  const teacherBookings = new Map<string, string[]>();
  const classBookings = new Map<string, string[]>();
  const roomBookings = new Map<string, string[]>();

  const unavailableViolations: string[] = [];
  const labViolations: string[] = [];
  const freePeriodViolations: string[] = [];

  const baselineById = baselineClasses
    ? new Map<string, TimetableClass>(baselineClasses.map((c) => [c.id, c]))
    : null;

  for (const cls of activeClasses) {
    const label = `${cls.classGroup} ${cls.subject} (${cls.slot})`;

    // Slot validity
    const slot = SLOT_BY_ID[cls.slot];
    if (!slot) {
      errors.push(`${label}: invalid slot "${cls.slot}"`);
      continue;
    }

    // Teacher double-booking
    const tKey = `${cls.slot}|${cls.teacher}`;
    teacherBookings.set(tKey, [...(teacherBookings.get(tKey) ?? []), label]);

    // Class group double-booking
    const cKey = `${cls.slot}|${cls.classGroup}`;
    classBookings.set(cKey, [...(classBookings.get(cKey) ?? []), label]);

    // Room double-booking
    const rKey = `${cls.slot}|${cls.room}`;
    roomBookings.set(rKey, [...(roomBookings.get(rKey) ?? []), label]);

    // Unavailability check
    const teacherOut = isUnavailable("teacher", cls.teacher, cls.slot, disruptions);
    if (teacherOut) {
      unavailableViolations.push(
        `${label} uses unavailable teacher ${cls.teacher} (${teacherOut.from}-${teacherOut.to})`
      );
    }
    const roomOut = isUnavailable("room", cls.room, cls.slot, disruptions);
    if (roomOut) {
      unavailableViolations.push(
        `${label} uses unavailable room ${cls.room} (${roomOut.from}-${roomOut.to})`
      );
    }

    // Lab rule
    const roomDef = ROOM_BY_NAME[cls.room];
    if (!roomDef) {
      labViolations.push(`${label} uses unknown room "${cls.room}"`);
    } else if (cls.isLab && !roomDef.isLab) {
      labViolations.push(`${label} is a lab assigned to non-lab room ${cls.room}`);
    }

    // Free period integrity check (never assume anyone/room is free otherwise)
    const base = baselineById?.get(cls.id) ?? null;
    const isOwnOriginalTeacher =
      cls.teacher === cls.originalTeacher && cls.slot === cls.originalSlot;
    const isOwnCurrentTeacher =
      base !== null && cls.teacher === base.teacher && cls.slot === base.slot;
    if (
      !isOwnOriginalTeacher &&
      !isOwnCurrentTeacher &&
      !isTeacherDeclaredFree(cls.teacher, cls.slot)
    ) {
      freePeriodViolations.push(
        `${label}: teacher ${cls.teacher} is not declared free at ${cls.slot}`
      );
    }

    const isOwnOriginalRoom =
      cls.room === cls.originalRoom && cls.slot === cls.originalSlot;
    const isOwnCurrentRoom =
      base !== null && cls.room === base.room && cls.slot === base.slot;
    if (
      !isOwnOriginalRoom &&
      !isOwnCurrentRoom &&
      !isRoomDeclaredFree(cls.room, cls.slot)
    ) {
      freePeriodViolations.push(
        `${label}: room ${cls.room} is not declared free at ${cls.slot}`
      );
    }
  }

  const teacherClashes: string[] = [];
  for (const [k, list] of teacherBookings.entries()) {
    if (list.length > 1) {
      const [slot, teacher] = k.split("|");
      teacherClashes.push(`${teacher} double-booked at ${slot}: ${list.join(" & ")}`);
    }
  }

  const classClashes: string[] = [];
  for (const [k, list] of classBookings.entries()) {
    if (list.length > 1) {
      const [slot, cg] = k.split("|");
      classClashes.push(`${cg} double-booked at ${slot}: ${list.join(" & ")}`);
    }
  }

  const roomClashes: string[] = [];
  for (const [k, list] of roomBookings.entries()) {
    if (list.length > 1) {
      const [slot, room] = k.split("|");
      roomClashes.push(`Room ${room} double-booked at ${slot}: ${list.join(" & ")}`);
    }
  }

  errors.push(
    ...teacherClashes,
    ...classClashes,
    ...roomClashes,
    ...unavailableViolations,
    ...labViolations,
    ...freePeriodViolations
  );

  const checks: ValidationCheck[] = [
    {
      key: "no-teacher-clash",
      label: "No teacher double-booked",
      passed: teacherClashes.length === 0,
      detail:
        teacherClashes.length === 0
          ? "Checked across all active slots"
          : teacherClashes.join("; "),
    },
    {
      key: "no-class-clash",
      label: "No class group double-booked",
      passed: classClashes.length === 0,
      detail:
        classClashes.length === 0
          ? "SY-A and SY-B have no overlapping classes"
          : classClashes.join("; "),
    },
    {
      key: "no-room-clash",
      label: "No room double-booked",
      passed: roomClashes.length === 0,
      detail:
        roomClashes.length === 0
          ? "Each room hosts at most one class per slot"
          : roomClashes.join("; "),
    },
    {
      key: "no-unavailable",
      label: "Nothing unavailable used",
      passed: unavailableViolations.length === 0,
      detail:
        unavailableViolations.length === 0
          ? disruptions.length > 0
            ? `Verified against ${disruptions.length} active outage(s)`
            : "No active outages"
          : unavailableViolations.join("; "),
    },
    {
      key: "lab-rule",
      label: "Lab rule respected",
      passed: labViolations.length === 0,
      detail:
        labViolations.length === 0
          ? "Every lab class is in a lab room"
          : labViolations.join("; "),
    },
    {
      key: "declared-free-only",
      label: "Only declared free periods used",
      passed: freePeriodViolations.length === 0,
      detail:
        freePeriodViolations.length === 0
          ? "No unverified free slots assumed"
          : freePeriodViolations.join("; "),
    },
  ];

  return {
    valid: errors.length === 0,
    checks,
    errors,
  };
}
