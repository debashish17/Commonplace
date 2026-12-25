# Product review, 25 December 2026

Commonplace judged as a product, the way a product manager would. It rests on walking through the running
app as a new owner, a Lead, a member, a guest and an invited person. **No real users were asked.**

## Verdict

The loop works from end to end, and it is the reason to use this: people talk, the notes propose changes,
somebody approves them, the record is right, and anyone can ask and get an answer with its sources. The 3D
office makes people look. The loop is why they would stay.

Before this review no team could have used it: nobody could be invited, and no client could be added. Now
a small team could try it. The biggest gap left is that most talks with clients happen somewhere else.

**For:** agencies, consultancies and onboarding teams of 2 to 15, whose client work gets lost between calls.

## What was in the way

| Id | Problem | Now |
|---|---|---|
| P1 | No way to invite anyone (REVIEW.md R25) or to add a client | Both work, with first steps for a new office |
| P2 | Your name became the start of your email address | You are asked for it |
| P3 | Nothing said what to do first | A first-steps card. A walking hint was built and removed at the owner's request |
| P4 | Approvals did not show what would change | Before and after, the quote, and "Edit first" |
| P5 | No search or filter for clients | Search, All, Mine, At risk |
| P6 | Ask failed on waiting changes, the past, lists and similar names | Answered, or asks which one is meant |
| P7 | Mistakes could not be corrected | Rename and remove clients, edit promises and notes |
| P8 | Calls were silent | They ring, and the tab says who is calling |
| P9 | What Ada drafted was lost on a reload | Kept in My day, with tasks to tick off and what to do first |
| P10 | Even the sign-in screen waited for one 3 MB script | It shows after 0.4 s on a 20 Mbit/s line (was 0.9 s), and the office 5.3 s after you choose who to be (was 7.0 s) |
| P11 | Guests saw six sections, and five said "not for you" | They see Home: rooms, calls and chat. Notes, records, the brain and Ada are the team's |

## Still in the way, most important first

1. **There is no link to open.** For a portfolio piece this matters more than any feature. The front page, a demo
   without an account and the way onto the internet are ready (`DEPLOY.md`); it waits for the owner's yes.
2. **Client calls happen elsewhere.** Clients never sign in, so what is promised on Zoom or Meet never arrives.
   Next feature to build: paste a transcript from another tool into the same notes and approvals.
3. **Notes hang on Chrome's free speech recognition.** It gets more than one word in five wrong (`eval/README.md`).
   The notes cope with that, but the transcript reads badly. Anybody in another browser is not captured, and only
   they are told. A paid speech service would fix both.
4. **Invitations are not sent.** The admin copies the text and sends it. Sending needs a mail service.
5. **Search by meaning is a stand-in** until there is an `EMBED_*` key.
6. A new client has no Lead until somebody sets one, one deployment is one team (and the copies of its demo), and only
   the front page, the sign-in and the demo's door work on a phone.

## Where it differs from the approved design (Q53)

- The client page is one long page, not seven tabs. It lists no meetings or files, and has no "Go to room".
- Meetings are newest first, without Live now, Today and Earlier, a client filter, or personal calls.
- The right panel shows Members only, without Details and Ada.
- The office bar asks. It does not search or take you to a room. The bell has no mentions.
- Approvals do not show side effects. The brain has no search box or local graph of its own.
- My day shows recent meetings, because there is no calendar.

## What to measure once people use it (none of this is measured today)

- An owner adds a client, invites somebody and holds a first business call on day one.
- Proposed changes decided within a day, and how many needed an edit.
- Questions answered with a source, against "I don't have a record of that".

## Decided by the owner on 25 December

- Guests see only the sections that are for them.
- Guests read nothing of a meeting. The meeting's page says so and offers Ada's draft of a follow-up to send them.
