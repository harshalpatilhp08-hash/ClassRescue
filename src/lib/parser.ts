import { DAY_END, DAY_START, ROOMS, TEACHERS } from "./data";
import { ParsedMessage, ResourceType, Unavailability } from "./types";

const TEACHER_MAP = new Map<string, string>(
  TEACHERS.map((t) => [t.toLowerCase(), t])
);

const ROOM_MAP = new Map<string, string>(
  ROOMS.map((r) => [r.name.toLowerCase(), r.name])
);

// Also support compact forms like "lab2", "lab1", "room 301", "rm 301"
function normalizeRoomName(raw: string): string | null {
  const cleaned = raw
    .trim()
    .toLowerCase()
    .replace(/\b(room|rm|no\.?|number|class|classroom)\b/g, "")
    .replace(/\s+/g, " ")
    .trim();

  if (ROOM_MAP.has(cleaned)) return ROOM_MAP.get(cleaned)!;

  const compact = cleaned.replace(/\s+/g, "");
  if (compact === "lab1") return "Lab 1";
  if (compact === "lab2") return "Lab 2";

  return null;
}

function normalizeTeacherName(raw: string): string | null {
  const cleaned = raw
    .trim()
    .toLowerCase()
    .replace(/\b(prof\.?|professor|dr\.?|mr\.?|mrs\.?|ms\.?|sir|madam|mam|ma'am|teacher|faculty)\b/g, "")
    .replace(/[.,!?;:]+$/g, "")
    .replace(/\s+/g, " ")
    .trim();

  if (TEACHER_MAP.has(cleaned)) return TEACHER_MAP.get(cleaned)!;
  return null;
}

/**
 * Strictly validates ANY LLM (or parser) JSON output against known names and
 * valid 24-hour college day bounds (10-13).
 * Never guesses unknown or ambiguous names, or unclear times.
 */
export function validateParsedOutput(
  candidate: unknown,
  parser: "gemini" | "fallback",
  raw?: string
): ParsedMessage {
  if (!candidate || typeof candidate !== "object") {
    return {
      unavailable: [],
      clarification:
        "I couldn't understand that message. Please name the teacher or room and the time (for example: \"Patil sir is on leave after 11\").",
      parser,
      raw,
    };
  }

  const obj = candidate as {
    unavailable?: unknown;
    clarification?: unknown;
  };

  if (typeof obj.clarification === "string" && obj.clarification.trim().length > 0) {
    return {
      unavailable: [],
      clarification: obj.clarification.trim(),
      parser,
      raw,
    };
  }

  if (!Array.isArray(obj.unavailable) || obj.unavailable.length === 0) {
    return {
      unavailable: [],
      clarification:
        "Which teacher or room is unavailable, and for which time? Known teachers: " +
        TEACHERS.join(", ") +
        ". Known rooms: " +
        ROOMS.map((r) => r.name).join(", ") +
        ".",
      parser,
      raw,
    };
  }

  const validated: Unavailability[] = [];
  const seen = new Set<string>();

  for (const item of obj.unavailable) {
    if (!item || typeof item !== "object") {
      return {
        unavailable: [],
        clarification: "The message details were unclear. Please state the teacher/room name and time.",
        parser,
        raw,
      };
    }

    const entry = item as {
      type?: unknown;
      name?: unknown;
      from?: unknown;
      to?: unknown;
    };

    const type: ResourceType | null =
      entry.type === "teacher" || entry.type === "room" ? entry.type : null;

    if (!type || typeof entry.name !== "string" || entry.name.trim().length === 0) {
      return {
        unavailable: [],
        clarification:
          "Please specify a valid teacher (" +
          TEACHERS.join(", ") +
          ") or room (" +
          ROOMS.map((r) => r.name).join(", ") +
          ").",
        parser,
        raw,
      };
    }

    const canonicalName =
      type === "teacher"
        ? normalizeTeacherName(entry.name)
        : normalizeRoomName(entry.name);

    if (!canonicalName) {
      if (type === "teacher") {
        return {
          unavailable: [],
          clarification: `Unknown teacher "${entry.name}". Which teacher did you mean: ${TEACHERS.join(", ")}?`,
          parser,
          raw,
        };
      }
      return {
        unavailable: [],
        clarification: `Unknown room "${entry.name}". Which room did you mean: ${ROOMS.map((r) => r.name).join(", ")}?`,
        parser,
        raw,
      };
    }

    const rawFrom = Number(entry.from);
    const rawTo = Number(entry.to);
    if (!Number.isFinite(rawFrom) || !Number.isFinite(rawTo)) {
      return {
        unavailable: [],
        clarification: `For which time is ${canonicalName} unavailable? Please specify a period such as today (10-13), after 11, or 11-12.`,
        parser,
        raw,
      };
    }

    // Clamp only if range overlaps the college day; otherwise report out-of-hours
    const from = Math.max(DAY_START, Math.min(DAY_END, rawFrom));
    const to = Math.max(DAY_START, Math.min(DAY_END, rawTo));

    if (rawFrom >= rawTo || from >= to) {
      return {
        unavailable: [],
        clarification: `The time range (${rawFrom}-${rawTo}) is outside today's slots (${DAY_START}-${DAY_END}). Please specify a time within 10-13.`,
        parser,
        raw,
      };
    }

    const key = `${type}|${canonicalName}|${from}|${to}`;
    if (!seen.has(key)) {
      seen.add(key);
      validated.push({ type, name: canonicalName, from, to });
    }
  }

  return {
    unavailable: validated,
    clarification: null,
    parser,
    raw,
  };
}

function to24Hour(hour: number, mer?: string): number {
  const m = (mer ?? "").toLowerCase();
  if (m === "pm" && hour < 12) return hour + 12;
  if (m === "am" && hour === 12) return 0;
  // College day is 10-13, so bare "1" or "1:00" clearly means 13 (1 pm)
  if (!m && (hour === 1 || hour === 2)) return hour + 12;
  return hour;
}

function extractTimeRange(text: string): { from: number; to: number } | null {
  const lower = text.toLowerCase();

  // Explicit range: "10-11", "11 to 13", "from 10 to 12", "11am-1pm"
  const rangeMatch = lower.match(
    /\b(?:from\s+)?(\d{1,2})(?::00)?\s*(am|pm)?\s*(?:-|to|–|—|pasun|se)\s*(\d{1,2})(?::00)?\s*(am|pm)?(?:\s*(?:paryant|tak))?\b/
  );
  if (rangeMatch) {
    const start = to24Hour(Number(rangeMatch[1]), rangeMatch[2]);
    const end = to24Hour(Number(rangeMatch[3]), rangeMatch[4]);
    if (start < end && start < DAY_END && end > DAY_START) {
      return { from: Math.max(DAY_START, start), to: Math.min(DAY_END, end) };
    }
  }

  // "after 11", "post 11", "11 onwards", "from 11", "11 nantar", "11 ke baad", "11 baje ke baad"
  const afterMatch1 = lower.match(
    /\b(?:after|post|from|onwards\s+from|starting)\s+(\d{1,2})(?::00)?\s*(am|pm)?\b/
  );
  if (afterMatch1) {
    const start = to24Hour(Number(afterMatch1[1]), afterMatch1[2]);
    if (start >= 9 && start < DAY_END) {
      return { from: Math.max(DAY_START, start), to: DAY_END };
    }
  }

  const afterMatch2 = lower.match(
    /\b(\d{1,2})(?::00)?\s*(am|pm)?\s*(?:baje\s*)?(?:onwards|nantar|nanter|ke\s+baad|baad|pasun|se)\b/
  );
  if (afterMatch2) {
    const start = to24Hour(Number(afterMatch2[1]), afterMatch2[2]);
    if (start >= 9 && start < DAY_END) {
      return { from: Math.max(DAY_START, start), to: DAY_END };
    }
  }

  // "before 12", "till 12", "until 12", "up to 12", "12 chya adhi", "12 tak", "12 paryant"
  const beforeMatch1 = lower.match(
    /\b(?:before|till|until|up\s*to|upto)\s+(\d{1,2})(?::00)?\s*(am|pm)?\b/
  );
  if (beforeMatch1) {
    const end = to24Hour(Number(beforeMatch1[1]), beforeMatch1[2]);
    if (end > DAY_START && end <= 14) {
      return { from: DAY_START, to: Math.min(DAY_END, end) };
    }
  }

  const beforeMatch2 = lower.match(
    /\b(\d{1,2})(?::00)?\s*(am|pm)?\s*(?:chya\s+adhi|adhi|paryant|tak|se\s+pehle)\b/
  );
  if (beforeMatch2) {
    const end = to24Hour(Number(beforeMatch2[1]), beforeMatch2[2]);
    if (end > DAY_START && end <= 14) {
      return { from: DAY_START, to: Math.min(DAY_END, end) };
    }
  }

  // "at 11" / "11 slot" / "11 baje"
  const singleSlot = lower.match(
    /\b(?:at|for|in)\s+(\d{1,2})(?::00)?\s*(am|pm)?\b|\b(\d{1,2})(?::00)?\s*(am|pm)?\s*(?:baje|slot|lecture|period|class)\b/
  );
  if (singleSlot) {
    const rawHour = Number(singleSlot[1] ?? singleSlot[3]);
    const mer = singleSlot[2] ?? singleSlot[4];
    const start = to24Hour(rawHour, mer);
    if (start >= DAY_START && start < DAY_END) {
      return { from: start, to: Math.min(DAY_END, start + 1) };
    }
  }

  // "today", "all day", "full day", "whole day", "aaj", "divasbhar", "poora din", "pura din"
  if (
    /\b(today|all\s*day|full\s*day|whole\s*day|entire\s*day|aaj|divasbhar|poora\s*din|pura\s*din|aaj\s*bhar)\b/.test(
      lower
    )
  ) {
    return { from: DAY_START, to: DAY_END };
  }

  return null;
}

/**
 * Rule-based fallback parser (pure TypeScript).
 * Used whenever Gemini API is unavailable, unconfigured, or fails.
 */
export function parseMessageFallback(rawMessage: string): ParsedMessage {
  const message = rawMessage.trim();
  if (!message) {
    return {
      unavailable: [],
      clarification: "Please enter a disruption message describing who or what room is unavailable and when.",
      parser: "fallback",
      raw: rawMessage,
    };
  }

  const lower = message.toLowerCase();

  const foundTeachers: string[] = [];
  for (const teacher of TEACHERS) {
    const re = new RegExp(`\\b${teacher.toLowerCase()}\\b`, "i");
    if (re.test(lower)) {
      foundTeachers.push(teacher);
    }
  }

  const foundRooms: string[] = [];
  // Match Lab 1 / Lab 2 / Lab1 / Lab2
  if (/\blab\s*1\b/i.test(lower)) foundRooms.push("Lab 1");
  if (/\blab\s*2\b/i.test(lower)) foundRooms.push("Lab 2");
  // Match 301, 302, 303
  for (const room of ["301", "302", "303"]) {
    const re = new RegExp(`\\b${room}\\b`, "i");
    if (re.test(lower)) foundRooms.push(room);
  }

  // Detect unknown room number like "room 305" or "lab 3"
  const unknownLabMatch = lower.match(/\blab\s*([3-9]|\d{2,})\b/i);
  if (unknownLabMatch) {
    const bad = `Lab ${unknownLabMatch[1]}`;
    return {
      unavailable: [],
      clarification: `Unknown room "${bad}". Which room did you mean: ${ROOMS.map((r) => r.name).join(", ")}?`,
      parser: "fallback",
      raw: rawMessage,
    };
  }

  const unknownRoomMatch = lower.match(/\broom\s*(\d{2,4})\b/i);
  if (unknownRoomMatch && !["301", "302", "303"].includes(unknownRoomMatch[1])) {
    const bad = unknownRoomMatch[1];
    return {
      unavailable: [],
      clarification: `Unknown room "${bad}". Which room did you mean: ${ROOMS.map((r) => r.name).join(", ")}?`,
      parser: "fallback",
      raw: rawMessage,
    };
  }

  // Check if user mentioned an unknown teacher before "sir" / "madam" / "mam" / "prof"
  if (foundTeachers.length === 0) {
    const namedTeacher = message.match(
      /\b([A-Z][a-z]{2,})\s+(?:sir|madam|mam|ma'am|prof\.?)\b/i
    );
    const ignoreWords = new Set([
      "the",
      "our",
      "my",
      "one",
      "a",
      "this",
      "that",
      "today",
      "tomorrow",
      "aaj",
      "kal",
      "class",
      "dsa",
      "dbms",
      "maths",
      "math",
    ]);
    if (namedTeacher && !ignoreWords.has(namedTeacher[1].toLowerCase())) {
      return {
        unavailable: [],
        clarification: `Unknown teacher "${namedTeacher[1]}". Which teacher did you mean: ${TEACHERS.join(", ")}?`,
        parser: "fallback",
        raw: rawMessage,
      };
    }
  }

  // Ambiguous generic reference ("Sir is not coming", "Lab is down", "Room is closed")
  if (foundTeachers.length === 0 && foundRooms.length === 0) {
    if (/\b(sir|madam|mam|ma'am|teacher|prof|faculty)\b/i.test(lower)) {
      return {
        unavailable: [],
        clarification: `Which teacher is unavailable? Please specify: ${TEACHERS.join(", ")}.`,
        parser: "fallback",
        raw: rawMessage,
      };
    }
    if (/\b(lab|room|classroom|projector|pc|pcs|computer)\b/i.test(lower)) {
      return {
        unavailable: [],
        clarification: `Which room or lab is unavailable? Please specify: ${ROOMS.map((r) => r.name).join(", ")}.`,
        parser: "fallback",
        raw: rawMessage,
      };
    }
    return {
      unavailable: [],
      clarification: `Please specify which teacher (${TEACHERS.join(", ")}) or room (${ROOMS.map((r) => r.name).join(", ")}) is unavailable, and when.`,
      parser: "fallback",
      raw: rawMessage,
    };
  }

  const timeRange = extractTimeRange(message);
  if (!timeRange) {
    const names = [...foundTeachers, ...foundRooms].join(", ");
    return {
      unavailable: [],
      clarification: `For what time is ${names} unavailable? Please say "today" (10-13), "after 11", or a slot like "11-12".`,
      parser: "fallback",
      raw: rawMessage,
    };
  }

  const unavailable: Unavailability[] = [
    ...foundTeachers.map((name) => ({
      type: "teacher" as const,
      name,
      from: timeRange.from,
      to: timeRange.to,
    })),
    ...foundRooms.map((name) => ({
      type: "room" as const,
      name,
      from: timeRange.from,
      to: timeRange.to,
    })),
  ];

  return validateParsedOutput({ unavailable, clarification: null }, "fallback", rawMessage);
}

export const GEMINI_SYSTEM_PROMPT = `You are a strict message parser for ClassRescue, a college timetable disruption tool.
Your ONLY job is to extract structured unavailability data from English, Hinglish, or Marathi messages.
Do NOT make scheduling decisions. Do NOT guess names or times.

Known teachers: ${TEACHERS.join(", ")}
Known rooms: ${ROOMS.map((r) => r.name).join(", ")}
Today's slots (24-hour): 10-11, 11-12, 12-13. The full day is from 10 to 13.

Return ONLY strict JSON matching this exact schema (no markdown, no explanation):
{
  "unavailable": [
    { "type": "teacher" | "room", "name": "string", "from": number, "to": number }
  ],
  "clarification": string | null
}

Rules:
1. "today", "all day", "full day", "aaj", "divasbhar", "poora din" -> from: 10, to: 13.
2. "after 11", "post 11", "11 nantar", "11 ke baad", "11 onwards" -> from: 11, to: 13.
3. "after 12", "post 12", "12 nantar" -> from: 12, to: 13.
4. "before 12", "till 12", "until 12", "12 tak", "12 paryant" -> from: 10, to: 12.
5. "11-12" or "11 to 12" -> from: 11, to: 12. "1 pm" means 13.
6. Multiple teachers/rooms in one sentence -> add one object per person/room in "unavailable".
7. If the teacher/room name is missing, generic (like "sir", "madam", "lab", "room"), unknown, or ambiguous -> return "unavailable": [] and ask a short clear question in "clarification".
8. If the time is missing or unclear -> return "unavailable": [] and ask a short clear question in "clarification".
9. Use exact canonical names from the known lists above. Never invent a name.`;

