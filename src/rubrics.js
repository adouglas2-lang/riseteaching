// Evaluation rubric for each module (from the "Video Rubrics" document).
// req: every item must be ticked.  opt + optMin: at least optMin of these must be ticked.
const COMMON = [
  { id: 'chunks', t: 'Lesson is broken into chunks of 10-15 minutes, where students switch modes of learning' },
  { id: 'nocopy', t: 'Students are not copying word-for-word what the teacher says or writes' },
  { id: 'think', t: 'Students are actively thinking in class more than the teacher is' },
];
const I = {
  review: { id: 'review', t: 'Teacher explicitly reviews content from a previous class' },
  hint: { id: 'hint', t: 'Teacher gives at least one helpful hint for remembering something learned that day' },
  hands: { id: 'hands', t: 'Lesson includes a hands-on activity' },
  curio: { id: 'curio', t: 'Teacher starts class with a question or problem designed to spark curiosity' },
  objective: { id: 'objective', t: 'Lesson has a clear learning objective that is communicated to the class' },
  assess: { id: 'assess', t: 'Teacher finds a way to assess knowledge, throughout the lesson or with an exit ticket' },
  cold: { id: 'cold', t: 'Teacher cold calls on students for part of the lesson' },
  follow: { id: 'follow', t: 'Teacher asks follow-up questions to some student answers' },
  active: { id: 'active', t: 'Lesson includes some active review (a review game, group test, or other formative assessment)' },
  write: { id: 'write', t: 'Teacher does an activity where students write independently (not during lecture)' },
  peer: { id: 'peer', t: 'Students get a chance to explain their thoughts or answers to a peer' },
  categ: { id: 'categ', t: 'Students engage in a categorization activity' },
  tech: { id: 'tech', t: 'Teacher incorporates technology that enhances student learning' },
  out: { id: 'out', t: 'At least one activity gets students out of their chairs' },
  group: { id: 'group', t: 'Group work is incorporated into the lesson' },
  redirect: { id: 'redirect', t: 'Group work is structured so off-task students are quickly redirected' },
};
const OPT6 = [I.hint, I.write, I.peer, I.categ, I.curio, I.tech];

export const RUBRICS = {
  1: { req: [...COMMON, I.out, I.group, I.redirect], opt: [], optMin: 0 },
  2: { req: [...COMMON, I.hands, I.review, I.hint], opt: [], optMin: 0 },
  3: { req: [...COMMON, I.review, I.curio], opt: [I.hint, I.write, I.peer, I.categ], optMin: 2 },
  4: { req: [...COMMON, I.review, I.objective, I.assess], opt: OPT6, optMin: 2 },
  5: { req: [...COMMON, I.review, I.assess], opt: OPT6, optMin: 2 },
  6: { req: [...COMMON, I.review, I.assess, I.cold, I.follow], opt: OPT6, optMin: 2 },
  7: { req: [...COMMON, I.review, I.assess, I.cold, I.follow, I.active], opt: [], optMin: 0 },
};

// Which rubric items the evaluator ticked -> pass/fail and what is still missing.
export function judge(n, checks) {
  const r = RUBRICS[n];
  const c = checks || {};
  const missingReq = r.req.filter((x) => !c[x.id]);
  const optDone = r.opt.filter((x) => c[x.id]);
  const optShort = Math.max(0, r.optMin - optDone.length);
  return {
    pass: missingReq.length === 0 && optShort === 0,
    missingReq,
    optDone,
    optTodo: r.opt.filter((x) => !c[x.id]),
    optShort,
  };
}
