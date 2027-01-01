# RISE Teacher Certification: riseteaching.org

A Cloudflare Worker + D1 database. Teachers sign in with an emailed code, answer the reflection
questions on the site (answers autosave), and submit each module's capstone video. The reviewer gets
one email with the teacher's details, the video link, and every reflection answer, with any pasted
answers flagged. Reviewers are assigned in rotation; a resubmission goes to the same reviewer.

## One-time setup (about 30 minutes)

You need Node.js (nodejs.org, the "LTS" download). Then, in Terminal, from this folder:

1. `npm install`
2. `npx wrangler login`  (a browser opens; sign in as adouglas2@gmail.com)
3. `npx wrangler d1 create riseteaching`
   Copy the `database_id` it prints into `wrangler.toml` (replace REPLACE_WITH_DATABASE_ID).
4. `npm run db:remote`   (creates the tables)
5. Mail relay (this is how the site sends email from adouglas2@gmail.com):
   open `apps-script/Code.gs` and follow the instructions at the top. You will end up with a web-app
   URL and a secret string. Then run:
   - `npx wrangler secret put MAIL_RELAY_URL`   (paste the URL)
   - `npx wrangler secret put MAIL_SECRET`      (paste the secret)
6. Open `src/config.js` and set `active: false` for the two people who are no longer reviewers.
7. `npm run deploy`
   It prints an address like https://riseteaching.<something>.workers.dev. Open it and try it.

## Put it on riseteaching.org

1. Buy the domain: Cloudflare dashboard > Domain Registration > Register Domains > riseteaching.org.
   Click the verification link the registrar emails you.
2. In `wrangler.toml`, remove the `#` signs in front of the `routes = [ ... ]` lines.
3. `npm run deploy` again. Cloudflare connects the domain and sets up HTTPS by itself.

## Testing before real teachers use it

Temporarily set every reviewer except Alex to `active: false`, deploy, sign up with your own email, answer
a module, submit, and check the email arrives. Then restore the reviewers and deploy again.
`scripts/smoke-test.mjs` runs an automatic check of the whole flow against a local copy
(`npm run dev` in one Terminal window, `node scripts/smoke-test.mjs` in another).

## Day to day

- Admin page: sign in as adouglas2@gmail.com and open https://riseteaching.org/#/admin to see every
  submission, who the reviewer is, how many answers had pasted text, and whether the email went out
  (with a Resend button). Emails that fail are retried automatically every 15 minutes.
- Change reviewers/campuses: edit `src/config.js`, then `npm run deploy`.
- Change reflection questions: edit `content/questions.json`, run `npm run build:content`, deploy.
  (Lesson text lives in `public/content.json`, generated from the old Wix site by the same script.)
- Look at the data: `npx wrangler d1 execute riseteaching --remote --command "SELECT * FROM users"`.

## Digital checklists: mentors, principals, observations

Each module's checklist now runs on the site.

- **Teachers** enter their mentor teacher's email once (My certification checklist, or Profile). The mentor gets an invite email. A "Remind my mentor" button sends one reminder per 24 hours.
- **Mentor teachers** sign in with an emailed code like everyone else. If they have no account yet, they only need to give their name. They sign off each practice task for their mentees; every sign-off stores the mentor's name and a timestamp and cannot be unticked by the teacher. Lessons 1.5 and 7.1 have no practice task.
- **Principals** are added by an admin under Admin > Principals (name, email, campus). Each campus has exactly one principal and each principal oversees exactly one campus. They cannot sign up on their own. A principal sees a grid of the teachers on their campus, logs an observation per teacher per module (date, notes, photos of handwritten notes) and signs it off. Teachers see only the date and sign-off, never the notes or photos.
- **The capstone stays closed until the mentor has signed off every practice task in that module.** The principal's observation and final review happen afterwards and are not required to submit. The reviewer email shows the sign-offs.

Photos are shrunk in the browser and stored in D1. If you later enable R2, add an R2 binding named `PHOTOS` in wrangler.toml and new photos will go there instead.

**Before deploying a fresh copy**, apply `migrations/004-mentor-principal.sql` to the live database (`wrangler d1 execute riseteaching --remote --file=migrations/004-mentor-principal.sql`; skip any ALTER that reports a duplicate column). Cloudflare's automatic build deploys code but does not run migrations.

Test the new flows locally with `npm run dev` in one terminal and `npm run test:checklist` in another.

## Things to know

- Gmail limit: a regular Gmail account can send only about 100 emails a day through Apps Script.
  Every sign-in code and every reviewer email counts. Sign-ins last 60 days, so this mostly matters on
  launch day. A Google Workspace (lovett.org) account allows far more, but emails would then come from
  that address. If you hit the limit, tell me and I will switch the mail method.
- Pasting is allowed but logged quietly (how many times, how many characters, the first 200 characters).
  Teachers are not told; reviewers see it in the email.
- Lesson 4.4 is only required for teachers whose highest standard is 4 or above, and 6.5 for 6 or above.

## Evaluator page, result emails and languages

- Each submission email links to `/api/review/<token>`: the evaluator page (embedded video, module rubric checklist, comments, Passed / Did not pass / AI buttons). Rubrics live in `src/rubrics.js`; the three teacher emails are in `src/outcome.js`.
- Result emails are cc'd to the evaluator and the campus staff in `CAMPUS_CC`, with replies going to the evaluator. This needs the updated `apps-script/Code.gs` (redeploy it: Deploy > Manage deployments > edit > New version). Mail is sent from alex.douglas@riseteaching.org (a Gmail "Send mail as" alias), falling back to the script owner if Gmail refuses. Override with a Script Property `FROM`.
- Teachers choose their language at sign-up. Reviewers have a language list (Admin > Reviewers > Languages). Hindi goes to Hindi speakers; English goes to the least-loaded English speaker over the last 60 days; other languages go to whoever is next.
- Migration `006-language-evaluation.sql` must be applied to the live D1 before deploying.
- Migration `008-aliases-viewers.sql` must be applied before deploying. It adds `email_aliases` (one account, several sign-in addresses). View-only staff are users with `kind = 'viewer'`: they can open the Admin page (read only), every campus's principal pages, and every submission with its video, rubric result, evaluator comment and reflection answers. The server refuses every write from them.
- Migration `007-profile-confirmed.sql` must be applied before deploying. Teachers imported from the old tracking sheet have `profile_confirmed = 0`; on first sign-in they see a screen asking for their campus, standard and language, and cannot submit a capstone until they save it.
- A teacher cannot submit a capstone until the module's mentor sign-offs are complete AND the principal has saved a dated observation with at least one photo of their handwritten notes (typed notes are no longer accepted) (the principal's final sign-off is not required).
- Principals can open each teacher's capstone video and reflection answers (read only, no paste flags, no evaluation) from the teacher page: GET /api/principal/submission/:id, route #/principal/s/:id.
- A module whose capstone has already passed (including results imported from the old site) needs no principal observation: the grid shows "–" instead of "Observe", the teacher page says "No observation needed", and saving an observation or uploading notes for it returns 409. An observation that already exists stays editable.

## Passwords (optional)
The first sign-in always uses an emailed 6-digit code, which confirms the address. After that a teacher can create a password (offered right after sign-in, or on the account page) and sign in with it, with no email. "Email me a code instead" is the way back in after a forgotten password. Five wrong passwords lock password sign-in for 15 minutes (codes still work). Changing a password needs the current one, or a code sign-in within the last 15 minutes. Migration: `migrations/009-passwords.sql`. Test: `node scripts/smoke-test-password.mjs`.
