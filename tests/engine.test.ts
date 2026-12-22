import assert from "node:assert/strict";
import { INITIAL_TIMETABLE, cloneTimetable } from "../src/lib/data";
import {
  computeFragility,
  mergeDisruptions,
  runStressTest,
  solveRescue,
} from "../src/lib/engine";
import { parseMessageFallback, validateParsedOutput } from "../src/lib/parser";
import { validate } from "../src/lib/validate";

let passed = 0;

function test(name: string, fn: () => void) {
  try {
    fn();
    passed += 1;
    console.log(`PASS  ${name}`);
  } catch (err) {
    console.error(`FAIL  ${name}`);
    console.error(err);
    process.exitCode = 1;
  }
}

// A. "Patil sir is on leave after 11" -> only SY-B DSA 11-12 affected; Deshmukh or Joshi.
test('A. "Patil sir is on leave after 11"', () => {
  const parsed = parseMessageFallback("Patil sir is on leave after 11");
  assert.equal(parsed.clarification, null);
  assert.deepEqual(parsed.unavailable, [
    { type: "teacher", name: "Patil", from: 11, to: 13 },
  ]);

  const res = solveRescue(cloneTimetable(INITIAL_TIMETABLE), [], parsed.unavailable);
  assert.equal(res.status, "fixed");
  assert.deepEqual(res.affectedClassIds, ["syb-dsa"]);
  const best = res.options[0];
  assert.ok(best, "Expected at least one option");
  assert.equal(best.validation.valid, true);
  assert.equal(best.changes.length, 1);
  assert.equal(best.changes[0].classId, "syb-dsa");
  assert.equal(best.changes[0].toSlot, "11-12");
  assert.equal(best.changes[0].toRoom, "302");
  assert.ok(
    ["Deshmukh", "Joshi"].includes(best.changes[0].toTeacher),
    `Expected Deshmukh or Joshi, got ${best.changes[0].toTeacher}`
  );
  // Both Deshmukh and Joshi should be offered as ranked options
  const offeredTeachers = res.options.map((o) => o.changes[0]?.toTeacher);
  assert.ok(offeredTeachers.includes("Deshmukh"));
  assert.ok(offeredTeachers.includes("Joshi"));
});

// B. "Patil sir won't be there post 11" -> same result as A.
test('B. "Patil sir won\'t be there post 11" === A', () => {
  const parsedA = parseMessageFallback("Patil sir is on leave after 11");
  const parsedB = parseMessageFallback("Patil sir won't be there post 11");
  assert.deepEqual(parsedB.unavailable, parsedA.unavailable);

  const resA = solveRescue(cloneTimetable(INITIAL_TIMETABLE), [], parsedA.unavailable);
  const resB = solveRescue(cloneTimetable(INITIAL_TIMETABLE), [], parsedB.unavailable);

  assert.equal(resB.status, resA.status);
  assert.deepEqual(resB.affectedClassIds, resA.affectedClassIds);
  assert.equal(resB.options[0].changes[0].toTeacher, resA.options[0].changes[0].toTeacher);
  assert.equal(resB.options[0].changes[0].toRoom, resA.options[0].changes[0].toRoom);
  assert.equal(resB.options[0].changes[0].toSlot, resA.options[0].changes[0].toSlot);
});

// C. After A, "Lab 2 PCs are down today" -> DBMS Lab moves to 12-13 in Lab 1 with Kulkarni; A's fix stays.
test('C. After A, "Lab 2 PCs are down today"', () => {
  const pA = parseMessageFallback("Patil sir is on leave after 11");
  const resA = solveRescue(cloneTimetable(INITIAL_TIMETABLE), [], pA.unavailable);
  const afterA = resA.options[0].nextTimetable;
  const teacherFromA = afterA.find((c) => c.id === "syb-dsa")!.teacher;

  const pC = parseMessageFallback("Lab 2 PCs are down today");
  assert.equal(pC.clarification, null);
  assert.deepEqual(pC.unavailable, [
    { type: "room", name: "Lab 2", from: 10, to: 13 },
  ]);

  const resC = solveRescue(afterA, pA.unavailable, pC.unavailable);
  assert.equal(resC.status, "fixed");
  assert.deepEqual(resC.affectedClassIds, ["sya-dbms-lab"]);
  const best = resC.options[0];
  assert.equal(best.validation.valid, true);

  const dbms = best.nextTimetable.find((c) => c.id === "sya-dbms-lab")!;
  assert.equal(dbms.slot, "12-13");
  assert.equal(dbms.room, "Lab 1");
  assert.equal(dbms.teacher, "Kulkarni");

  const sybDsa = best.nextTimetable.find((c) => c.id === "syb-dsa")!;
  assert.equal(sybDsa.slot, "11-12");
  assert.equal(sybDsa.room, "302");
  assert.equal(sybDsa.teacher, teacherFromA);
});

// D. After A, the replacement teacher goes on leave -> report broken fix and repair with the other one.
test("D. After A, replacement teacher goes on leave -> broken fix reported & repaired", () => {
  const pA = parseMessageFallback("Patil sir is on leave after 11");
  const resA = solveRescue(cloneTimetable(INITIAL_TIMETABLE), [], pA.unavailable);
  const afterA = resA.options[0].nextTimetable;
  const firstReplacement = afterA.find((c) => c.id === "syb-dsa")!.teacher;
  const expectedSecond = firstReplacement === "Deshmukh" ? "Joshi" : "Deshmukh";

  const pD = parseMessageFallback(`${firstReplacement} sir is on leave today`);
  const resD = solveRescue(afterA, pA.unavailable, pD.unavailable);

  assert.equal(resD.status, "fixed");
  assert.equal(resD.brokenFixes.length, 1);
  assert.equal(resD.brokenFixes[0].classId, "syb-dsa");
  assert.ok(resD.brokenFixes[0].reason.includes(firstReplacement));

  const best = resD.options[0];
  assert.equal(best.validation.valid, true);
  assert.equal(best.changes[0].wasBrokenFix, true);
  assert.equal(best.changes[0].toTeacher, expectedSecond);
  assert.equal(best.changes[0].toRoom, "302");
  assert.equal(best.changes[0].toSlot, "11-12");
});

// E. "Joshi, Deshmukh and Kulkarni are on leave today" -> DBMS Lab and Maths reported unfixable.
test('E. "Joshi, Deshmukh and Kulkarni are on leave today"', () => {
  const pE = parseMessageFallback("Joshi, Deshmukh and Kulkarni are on leave today");
  assert.equal(pE.clarification, null);
  assert.equal(pE.unavailable.length, 3);

  const resE = solveRescue(cloneTimetable(INITIAL_TIMETABLE), [], pE.unavailable);
  assert.equal(resE.status, "unfixable");
  const best = resE.options[0];
  assert.ok(best);
  assert.equal(best.validation.valid, true); // remaining unaffected classes have zero clashes
  const unfixableIds = best.unfixable.map((u) => u.classId).sort();
  assert.deepEqual(unfixableIds, ["sya-dbms-lab", "syb-maths"]);
});

// F. "Sir is not coming" -> asks which teacher.
test('F. "Sir is not coming" asks clarification', () => {
  const pF = parseMessageFallback("Sir is not coming");
  assert.equal(pF.unavailable.length, 0);
  assert.ok(pF.clarification && pF.clarification.toLowerCase().includes("which teacher"));
});

// Extra checks: strict validation, unknown names, Hinglish/Marathi, stress test, fragility
test("Parser rejects unknown teacher/room and missing time without guessing", () => {
  const unknownT = parseMessageFallback("Sharma sir is on leave today");
  assert.equal(unknownT.unavailable.length, 0);
  assert.ok(unknownT.clarification?.includes("Unknown teacher"));

  const unknownR = parseMessageFallback("Room 305 is closed today");
  assert.equal(unknownR.unavailable.length, 0);
  assert.ok(unknownR.clarification?.includes("Unknown room"));

  const missingTime = parseMessageFallback("Patil sir is on leave");
  assert.equal(missingTime.unavailable.length, 0);
  assert.ok(missingTime.clarification);

  const marathi = parseMessageFallback("Patil sir 11 nantar nahi yenar");
  assert.equal(marathi.clarification, null);
  assert.deepEqual(marathi.unavailable, [
    { type: "teacher", name: "Patil", from: 11, to: 13 },
  ]);

  const badLLM = validateParsedOutput(
    { unavailable: [{ type: "teacher", name: "Ghost", from: 10, to: 13 }], clarification: null },
    "gemini"
  );
  assert.equal(badLLM.unavailable.length, 0);
  assert.ok(badLLM.clarification?.includes("Unknown teacher"));
});

test("validate() catches clashes, unavailable usage, lab violations, and unverified free periods", () => {
  const badLab = cloneTimetable(INITIAL_TIMETABLE);
  badLab.find((c) => c.id === "sya-dbms-lab")!.room = "303";
  assert.equal(validate(badLab, []).valid, false);

  const badUnverified = cloneTimetable(INITIAL_TIMETABLE);
  // Patil is NOT declared free at 12-13
  badUnverified.find((c) => c.id === "syb-maths")!.teacher = "Patil";
  assert.equal(validate(badUnverified, []).valid, false);

  const badClash = cloneTimetable(INITIAL_TIMETABLE);
  badClash.find((c) => c.id === "syb-dsa")!.room = "301";
  badClash.find((c) => c.id === "syb-dsa")!.slot = "10-11";
  assert.equal(validate(badClash, []).valid, false);
});

test("Why not others? gives exact rejection reasons", () => {
  const pA = parseMessageFallback("Patil sir is on leave after 11");
  const resA = solveRescue(cloneTimetable(INITIAL_TIMETABLE), [], pA.unavailable);
  const why = resA.options[0].whyNotOthers[0];
  assert.ok(why);
  const kulkarni = why.teachers.find((t) => t.name === "Kulkarni")!;
  assert.equal(kulkarni.status, "rejected");
  assert.ok(kulkarni.reason.includes("SY-A DBMS Lab"));
  const lab1 = why.rooms.find((r) => r.name === "Lab 1")!;
  assert.equal(lab1.status, "rejected");
  assert.ok(lab1.reason.includes("Not free 11-12"));
});

test("Stress test creates ZERO clashes across all single and pair scenarios", () => {
  const report = runStressTest(cloneTimetable(INITIAL_TIMETABLE));
  assert.ok(report.scenariosTested > 100);
  assert.equal(report.clashesCreated, 0);
  console.log(
    `      StressTest: ${report.scenariosTested} scenarios | fixed=${report.fullyFixed} | noImpact=${report.noImpact} | unfixable=${report.reportedUnfixable} | clashes=${report.clashesCreated}`
  );
});

test("Fragility warning updates dynamically after disruptions", () => {
  const baseFrag = computeFragility(cloneTimetable(INITIAL_TIMETABLE), []);
  assert.equal(baseFrag.totalChecked, 9);

  // After Lab 2 fails, Lab 1 becomes critical? Wait: DBMS Lab is in Lab 1 at 12-13, so Lab 1 outage leaves DBMS Lab unfixable!
  const lab2Down = [{ type: "room" as const, name: "Lab 2", from: 10, to: 13 }];
  const res = solveRescue(cloneTimetable(INITIAL_TIMETABLE), [], lab2Down);
  const fragAfter = computeFragility(res.options[0].nextTimetable, mergeDisruptions([], lab2Down));
  assert.ok(
    fragAfter.singlePointsOfFailure.some((s) => s.name === "Lab 1"),
    "Expected Lab 1 to be flagged as a single point of failure after Lab 2 goes down"
  );
});

console.log(`\nTotal passed: ${passed}`);

