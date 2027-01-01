/* A student's file: their documents sorted into slots, so it is plain what is filed and what is missing.
   A student who has finished 5 semesters should have 5 grade cards. */
import { progOf } from './lookups';

/** Document types kept once per semester. Everything else linked to a student is kept once. */
export const PER_SEMESTER = ['GC', 'MC'];

export const semestersTotal = (student) => {
  const prog = progOf(student.prog);
  return prog ? prog.sems : 8;
};

/** Semesters the student has completed so far, which is the number of grade cards the file should hold. */
export const semestersDue = (student, at = new Date()) =>      // one every six months from the August of admission, as in the server's register.js
  (student.batch ? Math.min(semestersTotal(student), Math.max(0, (at.getFullYear() - student.batch) * 2 + Math.floor((at.getMonth() - 7) / 6))) : 0);

/** Sorts one student's documents: bySem.get(3) -> { GC: doc, MC: doc }, single.PDC -> doc. The newest copy wins. */
export function sortIntoFile(docs) {
  const bySem = new Map();
  const single = {};
  const newer = (a, b) => !a || b.uploaded > a.uploaded;
  docs.forEach((d) => {
    if (PER_SEMESTER.includes(d.type) && d.sem) {
      const slot = bySem.get(d.sem) || {};
      if (newer(slot[d.type], d)) slot[d.type] = d;
      bySem.set(d.sem, slot);
    } else if (newer(single[d.type], d)) single[d.type] = d;
  });
  return { bySem, single };
}

/** How many of the grade cards that are due have been filed. */
export function gradeCardsFiled(student, docs) {
  const due = semestersDue(student);
  const have = new Set(docs.filter((d) => d.type === 'GC' && d.sem && d.sem <= due).map((d) => d.sem));
  return { filed: have.size, due };
}
