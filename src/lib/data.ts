import { PeriodRange, RoomDef, TimeSlot, TimetableClass } from "./types";

export const DAY_START = 10;
export const DAY_END = 13;

export const SLOTS: TimeSlot[] = [
  { id: "10-11", start: 10, end: 11, label: "10-11" },
  { id: "11-12", start: 11, end: 12, label: "11-12" },
  { id: "12-13", start: 12, end: 13, label: "12-13" },
];

export const SLOT_BY_ID: Record<string, TimeSlot> = Object.fromEntries(
  SLOTS.map((s) => [s.id, s])
);

export const TEACHERS: string[] = ["Patil", "Kulkarni", "Joshi", "Deshmukh"];

export const ROOMS: RoomDef[] = [
  { name: "301", isLab: false },
  { name: "302", isLab: false },
  { name: "303", isLab: false },
  { name: "Lab 1", isLab: true },
  { name: "Lab 2", isLab: true },
];

export const ROOM_BY_NAME: Record<string, RoomDef> = Object.fromEntries(
  ROOMS.map((r) => [r.name, r])
);

export const CLASS_GROUPS: string[] = ["SY-A", "SY-B"];

/**
 * STRICT FREE PERIODS:
 * Free ONLY in these periods. Never assume anyone or any room is free
 * outside these ranges, even if it looks empty on the timetable.
 */
export const DECLARED_FREE_TEACHERS: Record<string, PeriodRange[]> = {
  Joshi: [{ from: 10, to: 12 }],
  Deshmukh: [{ from: 11, to: 13 }],
  Kulkarni: [{ from: 12, to: 13 }],
};

export const DECLARED_FREE_ROOMS: Record<string, PeriodRange[]> = {
  "303": [{ from: 10, to: 13 }],
  "Lab 1": [{ from: 12, to: 13 }],
};

export const INITIAL_TIMETABLE: TimetableClass[] = [
  {
    id: "sya-dsa",
    classGroup: "SY-A",
    subject: "DSA",
    teacher: "Patil",
    room: "301",
    slot: "10-11",
    isLab: false,
    originalSlot: "10-11",
    originalTeacher: "Patil",
    originalRoom: "301",
    wasFixed: false,
    fixHistory: [],
  },
  {
    id: "sya-dbms-lab",
    classGroup: "SY-A",
    subject: "DBMS Lab",
    teacher: "Kulkarni",
    room: "Lab 2",
    slot: "11-12",
    isLab: true,
    originalSlot: "11-12",
    originalTeacher: "Kulkarni",
    originalRoom: "Lab 2",
    wasFixed: false,
    fixHistory: [],
  },
  {
    id: "syb-dsa",
    classGroup: "SY-B",
    subject: "DSA",
    teacher: "Patil",
    room: "302",
    slot: "11-12",
    isLab: false,
    originalSlot: "11-12",
    originalTeacher: "Patil",
    originalRoom: "302",
    wasFixed: false,
    fixHistory: [],
  },
  {
    id: "syb-maths",
    classGroup: "SY-B",
    subject: "Maths",
    teacher: "Joshi",
    room: "302",
    slot: "12-13",
    isLab: false,
    originalSlot: "12-13",
    originalTeacher: "Joshi",
    originalRoom: "302",
    wasFixed: false,
    fixHistory: [],
  },
];

export interface ExampleMessage {
  tag: string;
  text: string;
  hint: string;
}

export const EXAMPLE_MESSAGES: ExampleMessage[] = [
  {
    tag: "A",
    text: "Patil sir is on leave after 11",
    hint: "Same-slot substitute",
  },
  {
    tag: "B",
    text: "Patil sir won't be there post 11",
    hint: "Paraphrase check",
  },
  {
    tag: "C",
    text: "Lab 2 PCs are down today",
    hint: "Lab move (try after A)",
  },
  {
    tag: "D",
    text: "Deshmukh sir is on leave today",
    hint: "Breaks A's fix & repairs",
  },
  {
    tag: "E",
    text: "Joshi, Deshmukh and Kulkarni are on leave today",
    hint: "Unfixable detection",
  },
  {
    tag: "F",
    text: "Sir is not coming",
    hint: "Ambiguous — asks back",
  },
  {
    tag: "HI",
    text: "Patil sir 11 nantar nahi yenar",
    hint: "Marathi / Hinglish",
  },
];

export function cloneTimetable(list: TimetableClass[]): TimetableClass[] {
  return list.map((c) => ({
    ...c,
    fixHistory: [...c.fixHistory],
  }));
}

export function formatClassName(c: { classGroup: string; subject: string }): string {
  return `${c.classGroup} ${c.subject}`;
}

export function formatRanges(ranges: PeriodRange[] | undefined): string {
  if (!ranges || ranges.length === 0) return "none declared";
  return ranges.map((r) => `${r.from}-${r.to}`).join(", ");
}

export function isRangeCoveringSlot(
  range: PeriodRange | { from: number; to: number },
  slot: TimeSlot
): boolean {
  return range.from <= slot.start && range.to >= slot.end;
}

export function rangesOverlap(
  a: { from: number; to: number },
  b: { start: number; end: number }
): boolean {
  return a.from < b.end && a.to > b.start;
}

