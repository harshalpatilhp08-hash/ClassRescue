export type ResourceType = "teacher" | "room";

export interface TimeSlot {
  id: string;
  start: number;
  end: number;
  label: string;
}

export interface RoomDef {
  name: string;
  isLab: boolean;
}

export interface PeriodRange {
  from: number;
  to: number;
}

export interface Unavailability {
  type: ResourceType;
  name: string;
  from: number;
  to: number;
}

export interface ParsedMessage {
  unavailable: Unavailability[];
  clarification: string | null;
  parser?: "gemini" | "fallback";
  raw?: string;
}

export interface FixHistoryEntry {
  slot: string;
  teacher: string;
  room: string;
  reason: string;
  replacedByDisruption?: string;
}

export interface TimetableClass {
  id: string;
  classGroup: string;
  subject: string;
  teacher: string;
  room: string;
  slot: string;
  isLab: boolean;
  originalSlot: string;
  originalTeacher: string;
  originalRoom: string;
  wasFixed: boolean;
  fixNote?: string;
  fixHistory: FixHistoryEntry[];
}

export type FixStrategy =
  | "same-slot-teacher"
  | "same-slot-room"
  | "same-slot-both"
  | "moved";

export interface FixChange {
  classId: string;
  className: string;
  classGroup: string;
  subject: string;
  isLab: boolean;
  fromSlot: string;
  toSlot: string;
  fromTeacher: string;
  toTeacher: string;
  fromRoom: string;
  toRoom: string;
  strategy: FixStrategy;
  reasons: string[];
  wasBrokenFix: boolean;
  previousFixNote?: string;
}

export interface RejectionReason {
  name: string;
  isLab?: boolean;
  reason: string;
  isChosen: boolean;
  isOriginal: boolean;
  status: "chosen" | "rejected" | "valid-alternative" | "kept-original";
}

export interface WhyNotOthers {
  classId: string;
  className: string;
  targetSlot: string;
  teachers: RejectionReason[];
  rooms: RejectionReason[];
}

export interface UnfixableClass {
  classId: string;
  className: string;
  classGroup: string;
  subject: string;
  slot: string;
  teacher: string;
  room: string;
  isLab: boolean;
  reasons: string[];
  whyNotOthers: WhyNotOthers;
}

export interface BrokenFix {
  classId: string;
  className: string;
  slot: string;
  previousTeacher: string;
  previousRoom: string;
  previousSlot: string;
  reason: string;
}

export interface ValidationCheck {
  key: string;
  label: string;
  passed: boolean;
  detail: string;
}

export interface ValidationResult {
  valid: boolean;
  checks: ValidationCheck[];
  errors: string[];
}

export interface SolutionMetrics {
  fixedCount: number;
  unfixableCount: number;
  classesMoved: number;
  resourcesChanged: number;
  backupSlotsLeft: number;
}

export interface SolutionOption {
  rank: number;
  label: string;
  recommended: boolean;
  changes: FixChange[];
  unfixable: UnfixableClass[];
  nextTimetable: TimetableClass[];
  validation: ValidationResult;
  metrics: SolutionMetrics;
  noticeText: string;
  whyNotOthers: WhyNotOthers[];
}

export type RescueStatus =
  | "clarification"
  | "no-impact"
  | "fixed"
  | "partial"
  | "unfixable";

export interface RescueResult {
  status: RescueStatus;
  message: string;
  clarification: string | null;
  unavailable: Unavailability[];
  affectedClassIds: string[];
  brokenFixes: BrokenFix[];
  options: SolutionOption[];
  singleOptionNote: string | null;
}

export interface DisruptionRecord {
  id: string;
  timestamp: string;
  message: string;
  parser: "gemini" | "fallback";
  unavailable: Unavailability[];
  summary: string;
  chosenOptionRank: number;
  changesCount: number;
  unfixableCount: number;
  brokenFixesCount: number;
  previousTimetable: TimetableClass[];
  previousDisruptions: Unavailability[];
  previousUnfixableIds: string[];
}

export interface StressTestScenarioSummary {
  label: string;
  outages: Unavailability[];
  status: RescueStatus;
  fixedCount: number;
  unfixableCount: number;
  unfixableClasses: string[];
  clashes: number;
}

export interface StressTestReport {
  scenariosTested: number;
  singleScenarios: number;
  pairScenarios: number;
  fullyFixed: number;
  noImpact: number;
  reportedUnfixable: number;
  clashesCreated: number;
  durationMs: number;
  sampleUnfixable: StressTestScenarioSummary[];
}

export interface FragilityItem {
  type: ResourceType;
  name: string;
  unfixableClasses: string[];
  reasons: string[];
  severity: "critical" | "warning";
}

export interface FragilityReport {
  singlePointsOfFailure: FragilityItem[];
  pairRisks: {
    pairLabel: string;
    resources: { type: ResourceType; name: string }[];
    unfixableClasses: string[];
  }[];
  totalChecked: number;
}

