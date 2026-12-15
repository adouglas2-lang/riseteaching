// ---- Edit this file to change reviewers, campuses, or the admin. ----

// Reviewers take turns in this order. Set active:false to take someone out of the
// rotation (teachers already assigned to them keep that reviewer for resubmissions
// only while they are active).
export const REVIEWERS = [
  { name: 'Alex',        email: 'adouglas2@gmail.com',          active: true },
  { name: 'David',       email: 'jdsmailes@gmail.com',          active: true },
  { name: 'Nancy',       email: 'nancysorensen33@gmail.com',    active: true },
  { name: 'Olivia',      email: 'olivia.rocamora@lovett.org',   active: false },
  { name: 'Mary Claire', email: 'maryclaire.modak@lovett.org',  active: false },
  { name: 'Bobby',       email: 'bobby.tuttle@lovett.org',      active: true },
  { name: 'Kavita',      email: 'Kevitachaudhary@gmail.com',    active: true },
  { name: 'Wade',        email: 'morriswh@gmail.com',           active: true },
];

export const CAMPUSES = ['Tamil Nadu', 'Bihar', 'Other'];

// People copied on the evaluation, by campus (shown to the reviewer as a reminder).
export const CAMPUS_CC = {
  'Tamil Nadu': ['peeryheadmistress@risingstaroutreach.org'],
  'Bihar': [
    'headmaster.andruscampus@risingstaroutreach.org',
    'principal.rsoi.bihar@risingstaroutreach.org',
  ],
};

// Who can open the admin page (#/admin) on the site.
export const ADMIN_EMAILS = ['adouglas2@gmail.com'];

// Links used in the reviewer email (taken from your existing Apps Script).
export const LINKS = {
  rubrics: 'https://docs.google.com/document/d/17GWot5odwMP6UoI0b3qKFwcCS2Ebs6I4/edit?usp=sharing&ouid=116719477642001160061&rtpof=true&sd=true',
  tracker: 'https://docs.google.com/spreadsheets/d/1zdId9JpHbORfRxk96LAs0tlMrc6yqy0bUfnVbzv-Sms/edit?resourcekey=&gid=1166633494#gid=1166633494',
  expectations: 'https://docs.google.com/document/d/12lJ6Us68nL9cy5prJfiao4qxWF-nrXn5aNx5BU4lRD0/edit?usp=sharing',
};

export const SENDER_SIGNATURE = 'Alex';
