// ---- Edit this file to change campuses or the admin. ----

// Reviewers are managed on the site: Admin > Reviewers (add, remove, reorder, choose who is next).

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
