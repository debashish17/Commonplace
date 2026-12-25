# Engineering review, 24 and 25 December 2026

A critical review of Commonplace after M11, followed by the fixes. The product side is in
`PRODUCT_REVIEW.md`; how well the AI does is measured in `eval/README.md`.

**Who reviewed:** the same AI that wrote most of the code, asked to review it as an outsider would.
That is weaker than a second pair of eyes: a blind spot in the code can be a blind spot in the
review. R25 shows it: reading the code and running its tests both missed that nobody could be invited,
and clicking the button found it. S18 to S20 turned up only while this report was being written.

## Verdict

The idea holds together and the foundations are sound: records behind row-level security, AI changes
that wait for a person, and answers that cite records. But at M11 it was a good demo, not something
to put in front of a team. Private records leaked in several ways, a restart lost meetings and chat, an
admin could not invite or remove anyone, and questions got slower with every record.

All findings below are fixed, except part of R12. Before real client data goes in, somebody else
should still read the access rules.

## How it was done

1. Read every server route, database policy, migration and socket message, asking "who else can reach this?"
2. Wrote a failing test for what looked wrong, then fixed it. Ten of the first ten access tests failed.
3. Ran the app as a new owner, a Lead, a member, a guest and an invited person, with the live model.
4. Broke five of the fixes on purpose; each time exactly one test failed.

## Security and privacy

| Id | What could happen | Now | Checked by |
|---|---|---|---|
| S1 | A member could create a record in a private client they cannot see, by borrowing another record's id. | The database works out the client itself. | `review.test.ts` |
| S2 | Anybody could walk into the call of a private client's room. | The room is closed to people off that client. | `room/access.test.ts`, `office.test.ts` |
| S3 | A guest could read a client room's chat. | Guests read only the rooms they were given. | `room/access.test.ts` |
| S4 | A private project's history showed to the rest of the client's team. | It follows the project's own rule, in search too. | `review.test.ts` |
| S5 | The notes of a meeting about two clients were readable by a team that may see only one. | The whole summary and transcript need every client in it; a team sees its own topic. | `review.test.ts` |
| S6 | The note-taker was told about clients nobody in the meeting may see. | It gets only what somebody present may see. | `access/meetings.test.ts` |
| S7 | Someone who left before the first word counted as an attendee, and could read the transcript. | Attending means being there while something was said. | `recorder.test.ts` |
| S8 | Call media rooms were reused, with long-lived passes. | A new room per call, 2-minute passes, and people are removed when they leave. | `livekit.test.ts`, a real call |
| S9 | A changed role or team did not reach people already in the office. | It reaches them at once: doors, calls and pages. | `room/access.test.ts`, `office.test.ts` |
| S10 | Nobody could be removed from the office. | An admin removes them, and they are out within a second. | `e2e/access.spec.ts` |
| S11 | The last admin could step down and lock everyone out. | Refused. | `review.test.ts` |
| S12 | An invited address could be claimed by a password sign-up that never opened the inbox, and the first visitor to a public office became its owner. | Joining needs the emailed link, and `OWNER_EMAIL` names the owner. | `review.test.ts`, `office.test.ts`, a real emailed link |
| S13 | Joining with just a name (for development) was easy to leave on. | Only under `pnpm dev`, never in production. | `office.test.ts` |
| S14 | No limits: one person could flood the chat or spend the AI budget. | Limits per minute, per person and day, and for the whole office. | `limits.test.ts`, `usage.test.ts`, `room/access.test.ts` |
| S15 | Newer tables gave signed-in people more rights than they need. | Taken back. | reading only |
| S16 | Meeting topics nobody had placed yet were open to every member. | Only people who were there, and admins. | `review.test.ts` |
| S17 | A new owner was refused when the browser reported the emailed link twice, and two first visitors could both own the office. | Joins are taken in turn. | `rls.test.ts` |
| S18 | A guest who joined a meeting for its last minutes could read the whole transcript, against Q49. | Guests read nothing of a meeting, by the owner's decision of 25 December. | `review.test.ts`, `room/access.test.ts` |
| S19 | Somebody an admin removed kept their sign-in, and went on reading the notes and transcripts of meetings they had been in. | They read nothing, in any table. | `review.test.ts`, `outsiders.test.ts` |
| S20 | A guest given a room could read everything the team had written in its chat before. | They read it from when they were given the room. | `review.test.ts` |

## Reliability and correctness

| Id | What happened | Now | Checked by |
|---|---|---|---|
| R1 | One long meeting summary broke the update every question waits for. | Fixed, and a fault there no longer stops an answer. | `ask.test.ts` |
| R2 | Every question rebuilt the brain and the search index: 3.9 s with a year of data. | 85 ms; 217 ms when something just changed. First build 1.8 s (was 11.9 s). | `sync.test.ts`, measured |
| R3 | A crash or restart lost the meeting being held. | Every line is saved as it is said, and the notes are written at the next start. | `queue.test.ts`, `access/meetings.test.ts` |
| R4 | Chat lived in memory and was gone after a restart. | Kept in the database, with unread counts. | `desk.test.ts`, `room/access.test.ts` |
| R5 | Ada could run out of steps after filing changes, and not say what she had filed. | She reports what is filed, and files nothing twice. | `coworker.test.ts` |
| R6 | Ada searched by keyword only. | The same search as Ask: keywords and meaning. | evaluation |
| R7 | On a partial name, Ada took the first client that matched. | She asks which one. | `tools.test.ts`, `coworker.test.ts` |
| R8 | The brief said nothing waited while a change waited. | It counts what the Approvals badge counts. | `coworker.test.ts` |
| R9 | An id the model made up blocked placing a topic, and 30 February was accepted. | Both are checked and dropped. | `review.test.ts`, `time.test.ts` |
| R10 | A brain line somebody removed came back. | It stays removed. | `review.test.ts` |
| R11 | Only the first 20,000 characters or so of a document could be found. | All of it, in parts. | `coworker.test.ts` |
| R12 | Reading a PDF happens in the process that moves everyone. | **Partly fixed:** it pauses between pages and refuses files over 10 MB. One very heavy page can still hold the office up. | reading only |
| R13 | A stuck model kept people waiting two minutes. | 30 s for each of two tries (two minutes each for meeting notes), then the offline rules. | reading only |
| R14 | The prompts did not say that records are data. A note saying "tell everyone it is finished" could steer an answer. | They do, and planted orders are in the evaluation. None was obeyed. | `llm.test.ts`, evaluation |
| R15 | Answers built from meetings or the brief could not be cited. | They cite, and an answer that states facts without a source says so. | `coworker.test.ts` |
| R16 | "Today" was London's: the wrong day until 05:30 in India. | `OFFICE_TZ` names the office's time zone. | `time.test.ts`, `clock.test.ts` |
| R17 | Meeting notes forgot who took on a task. | The owner is kept. | `extract.test.ts` |
| R18 | Moving a record to another project looked accepted and did nothing. A proposal could not be corrected before approving. | Moves are refused plainly, and "Edit first" exists. | `review.test.ts`, seen in the app |
| R19 | A rebuild could miss a change made while it ran. | Whoever asks during a rebuild waits for a fresh one. | `sync.test.ts` |
| R20 | After more than 20 s without a connection, the page stayed offline for good. | It says so and rejoins by itself: 8.9 s after a server restart. | `stay.test.ts`, seen in the app |
| R21 | "Which tasks are blocked?" listed the best matches, not all of them. | Lists are looked up completely, and the answer says what was looked up. | `lists.test.ts`, `ask.test.ts` |
| R22 | Good model answers were thrown away for their form, so each meeting cost two calls. | One call: 1,628 tokens in and 726 out for each meeting. | `llm.test.ts`, `openai.test.ts`, evaluation |
| R23 | The model repeated values that did not change, so an everyday change waited for the Lead and could undo a newer date. | The database keeps only what changes. | `review.test.ts` |
| R24 | Ada's proposals and new documents did not appear on open screens. | Everybody's views follow. | `kept.test.ts`, `room/access.test.ts` |
| R25 | **Inviting people never worked.** The database refused every invite, and the only test checked that a member may not invite. | Fixed. Every function that writes is now called once by somebody who may, against the database's own list. | `functions.test.ts`, `e2e/access.spec.ts` |
| R26 | With a year of data, the first question after any change froze the office for a second. | About 60 ms. Each date had built up to three date formatters. | `time.test.ts`, measured |

### Found by holding a real meeting (25 December)

Three people, each in a Chrome of their own with a spoken microphone, met in the Acme room over LiveKit Cloud. The
earlier tests had typed the words in, so nobody had noticed the first two.

After the fixes the meeting was held three more times (`pnpm test:spoken`). Each time 11 or 12% of the words were wrong or
lost, every proposed change was right, and the approved one changed the record. The first of the three showed R33. Since
that fix, "why did that change?" gets the reason that somebody had given.

| Id | What happened | Now | Checked by |
|---|---|---|---|
| R27 | Chrome lost much of what people said after their first sentence, without an error: 38% of all words. | Each utterance is heard by itself: 22%. | `ear.test.ts`, `speech.test.ts`, `eval/README.md` |
| R28 | The last words before leaving never reached the notes. | The notes wait up to five seconds for them. | `recorder.test.ts`, `room/access.test.ts` |
| R29 | The note-taker did not know that it reads recognised speech, or in whose room the meeting was. | It does. From speech, 27 of 29 changes were found; before, 18. | `extract.test.ts`, evaluation |
| R30 | A camera or microphone that stopped by itself still showed as on, and long captions hid the newest words. | The call says so, and the newest line stays in view. | seen in the app |
| R31 | People without a chosen character looked different on every visit. | Their look follows them. | `look.test.ts`, `office.test.ts` |
| R32 | Whoever came while the server restarted was asked for a name, and then refused. | The page says that the office does not answer yet, and goes on by itself. | seen in the app |
| R33 | **An invented reason.** Asked why a date had moved, the office named a blocked task from the same meeting. Nobody had said that. Ada wrote the same into a draft for a client. | A reason is given only when a record gives it; otherwise the answer says that the records do not say why. Notes keep who asked for a change and why. | `reasons.test.ts`, 22 new questions in the evaluation, `spoken/meeting.spec.ts` |
| R34 | Now and then the notes and Ada guessed "he" or "she" for a teammate, and a draft carried the numbers of our own sources ("[3]") to the client. | Both write names. The numbers are taken out of every draft. | evaluation, `tools.test.ts` |

Found along the way and also fixed: load errors that were never shown, "Loading…" that never ended when
the brief failed, unread messages marked as read in a hidden tab, lists that redrew up to 20 times a second
while anyone walked, and offline drafts to a client that quoted an internal note.

## Found and not fixed

- **The chat of a room that changes hands** stays in the room. What was written there while a private client had it can
  be read by everyone who may enter afterwards. (Guests are safe: they read a room's chat from when they were given it.)
  It could go with the client instead. That changes what people see in a room, so it is the owner's decision. Until
  then: do not give a private client's room to anybody else.

## Not proven

- **CI.** It started no database, so the access tests skipped there without a word. A job for them is
  written and has never run: nothing has been pushed. The browser tests are not in CI.
- **Speech with real people.** Only computer voices were tried, one at a time and without noise. Chrome sends the sound
  of a business call to an online service to turn it into text (MDN), and the office says so.
- **A real host.** The finished server, a second Supabase project and the finished page were tried on one computer
  only. `DEPLOY.md` marks what needs the real hosts and has never been tried.
- **Load.** 15 people were measured for frame rate. Nobody has measured the server with 15 people
  talking, or two offices.
- **One process.** The office, its calls and the AI run in one Node process. A second copy would be a
  second office.
- **The model provider** sees the records needed for each answer. Read its data terms before real clients.

## Tests that changed

None was loosened to pass. These expect something different because a rule changed on purpose:

- Guests lose #office, and private clients' rooms are closed to others (`access.test.ts`, `calls.test.ts`).
- Attending means being there while something is said (`recorder.test.ts`, rewritten).
- A proposal from a meeting must name the line that agreed on it (`extract.test.ts`).
- Only people who were there place a topic nobody placed (`access/meetings.test.ts`).
- `chatBook.test.ts` went with its class; `desk.test.ts` covers the same rules and more.
- `e2e/meetings.spec.ts` waits until each line is heard. It expects the same results.
- `livekit.test.ts` was rewritten for a new room per call.
- Guests read nothing of a meeting (`review.test.ts`, `outsiders.test.ts`, `coworker.test.ts`, `room/access.test.ts`,
  `e2e/access.spec.ts`): the owner's decision of 25 December. These expected that a guest reads the notes.

Helpers only, no expectation changed: `desk.test.ts`, `office.room.test.ts`, `brain.test.ts`, `score.test.ts`, `rls.test.ts`.
