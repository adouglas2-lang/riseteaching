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

## Things to know

- Gmail limit: a regular Gmail account can send only about 100 emails a day through Apps Script.
  Every sign-in code and every reviewer email counts. Sign-ins last 60 days, so this mostly matters on
  launch day. A Google Workspace (lovett.org) account allows far more, but emails would then come from
  that address. If you hit the limit, tell me and I will switch the mail method.
- Pasting is allowed but logged quietly (how many times, how many characters, the first 200 characters).
  Teachers are not told; reviewers see it in the email.
- Lesson 4.4 is only required for teachers whose highest standard is 4 or above, and 6.5 for 6 or above.

## Evaluations written on the site (added Dec 2026)

Reviewers now get a short "you have a new evaluation to complete" email linking to `#/review/<token>`.
That page shows the video, the module's rubric (`content/rubrics.json`), the teacher's three answers and
reflection answers, and a box to write the evaluation. Pressing Send makes the site email the teacher
From admin@riseteaching.org, Reply-To the reviewer, Cc the campus contacts (`CAMPUS_CC`) and the reviewer.

To deploy:
1. `npx wrangler d1 execute riseteaching --remote --file=migrations/003-evaluations.sql` and then `--file=migrations/004-reminders.sql`
2. In Gmail (adouglas2@gmail.com) add `admin@riseteaching.org` under Settings > Accounts > Send mail as
   (smtp.gmail.com, port 587, an app password), and in Cloudflare Email Routing forward admin@ to adouglas2@gmail.com.
3. Paste the new `apps-script/Code.gs` into the Apps Script project, then Deploy > Manage deployments > edit > New version.
   Approve the new Gmail permission when asked.
4. `npm run deploy`

Reminders: the 15-minute cron emails the reviewer on day 7 and day 12 after submission if the evaluation has not been sent (deadline is day 14). Submissions made before this feature are never reminded.
