# ClassRescue

> **AI understands, code verifies.**

ClassRescue is a college timetable disruption rescue control room built for live demos. It handles sudden teacher absences and room/lab outages with **zero hallucinations and zero double-bookings**.

## Core Principle: AI Understands, Code Verifies

1. **Language parsing only (Gemini server route + rule-based fallback):**
   - `/api/parse` turns English, Hinglish, or Marathi messages into strict JSON:
     ```json
     {
       "unavailable": [{ "type": "teacher" | "room", "name": "string", "from": 10, "to": 13 }],
       "clarification": null
     }
     ```
   - Every parsed name and time range is validated against known teachers (`Patil`, `Kulkarni`, `Joshi`, `Deshmukh`) and rooms (`301`, `302`, `303`, `Lab 1`, `Lab 2`).
   - Unknown names, ambiguous messages (`"Sir is not coming"`), or unclear times trigger a clarifying question and change **nothing**.
   - If `GEMINI_API_KEY` is missing or the API fails, a pure TypeScript rule-based fallback parser takes over seamlessly.

2. **100% deterministic TypeScript scheduling engine (`src/lib/engine.ts`):**
   - Reads the **current** timetable (disruptions accumulate and prior fixes are rechecked; broken fixes are flagged and repaired).
   - Never assumes anyone or any room is free outside the declared free periods (`Joshi 10-12`, `Deshmukh 11-13`, `Kulkarni 12-13`, `303 10-13`, `Lab 1 12-13`).
   - Fixes in strict priority order: (a) same time, replace only the unavailable resource; (b) move to another slot where class, teacher, and room are free.
   - Enforces the lab rule (labs require a lab room).
   - Uses backtracking to solve all affected classes together while minimizing changes.
   - Runs one authoritative `validate()` (`src/lib/validate.ts`) on every result — rejecting anything with clashes, unavailable resources, lab violations, or unverified free slots.

## Standout Features

1. **Why not others?** Lists every other teacher and room considered with its exact rejection reason.
2. **Stress Test:** Runs every single teacher/room outage and every pair from 10:00, 11:00, and 12:00 on a copy of the data (`0 clashes created`).
3. **Choose your fix:** Shows up to 3 ranked valid options marked with `Recommended` (or explains if only 1 exists).
4. **Fragility warning:** Highlights single points of failure and dangerous pair outages before anything goes wrong.
5. **Voice input:** Uses Web Speech API (`en-IN` for English/Hinglish/Marathi) with an editable transcript; auto-hidden when unsupported.

## Environment Variables

```bash
GEMINI_API_KEY=your_gemini_api_key
GEMINI_MODEL=gemini-2.0-flash
```

Both are read **only** on the server inside `src/app/api/parse/route.ts`.

## Run & Test

```bash
npm install
npx tsx tests/engine.test.ts
npm run dev
```
