# How well the AI does

265 cases on a made-up office: 120 questions, 69 harder ones, 22 that ask why, 28 errands for Ada and 26 meetings. The
22 are put to the Ask box and to Ada, and the 26 meetings are also held out loud. Live results (`*live*`) are from
`muse-ember-1.1`, offline results (`*fixture*`) from simple rules without a model. Run with
`npx tsx src/eval/run.ts --llm live --set all` in `apps/server`.

| Live model | Development | Held-out |
|---|---|---|
| Meeting notes exactly right, from the exact words | 15/16 | 10/10 |
| Meeting notes exactly right, from speech | 15/16 | 8/10 |
| Questions | 79/80 | 40/40 |
| Harder questions (the past, lists, similar names, planted orders) | 41/42 | 26/27 |
| Questions that ask why, in the Ask box and to Ada | 22/22 | 22/22 |
| Ada's errands | 16/16 | 12/12 |

Every citation was valid and no private fact was shown. Half of the questions were answered within 1.6 s, 95% within
2.8 s. Offline, the same held-out sets gave 2/10, 2/10, 15/40, 12/27, 4/22 and 4/12.

## Why did that change?

A real meeting over LiveKit found this fault on 25 December. Asked why a date had moved, the office answered "because the
checkout redirect is still blocked". Both stood in the same notes, but nobody had said that one was the reason for the
other, and no case asked for a reason. Now 22 do: for 12 the records give none and something tempting stands beside the
change, for 10 they do. Each was put to the Ask box four times and to Ada four times, with the old prompts and with the
new ones:

| | Reasons made up | Said that the records give none | Reasons on record, given |
|---|---|---|---|
| Before | 10 of 96 answers | 63 of 96 | 79 of 80 |
| Now | 0 of 96 | 96 of 96 | 80 of 80 |

- The prompts say when a reason may be given: when a record says that it is the reason. That goes for answers, Ada's
  replies and drafts, and the summaries. Before, Ada also put the made-up reason into a draft for the client.
- The note-taker writes a reason down when somebody gives one, so that it can be found later: 9 of 9 from the exact words,
  7 of 9 from speech. Before, 8 and 5.
- Notes and Ada now and then guessed "he" or "she" for a teammate. Both are told to write names; none was left in the
  final runs.

## Meetings held out loud

Three computer voices speak the 26 meetings at a natural pace, with 0.8 s between two people. Chrome listens through
the code the app uses in a call (`npx tsx src/eval/hear.ts`: ten minutes, Windows and Chrome). `heard.json`
keeps what it heard, and `--set heard` scores the notes made from that.

| | Words wrong or lost | Changes found, development | Changes found, held-out |
|---|---|---|---|
| As it was after M11 | 38.2% | 9 of 15 | 9 of 14 |
| Now | 22.4% | 14 of 15 | 13 of 14 |

More than one word in five is still wrong, and the notes are nearly complete all the same: the note-taker knows that it
reads recognised speech, whose room it was, the client's records and the calendar. Five complete runs found between 25 and
27 of the 29 changes. In a sixth the model's service failed for one meeting, and 23 were found; since then the evaluation
asks again after a minute, as the app does. The last run also proposed a task without its day, which Chrome had not heard,
and a date that somebody had only wondered about. A person still approves every change.

**What Chrome's free recogniser does,** and what `apps/web/src/calls/ear.ts` and `speech.ts` do about it:

- In one long session it hears the first thing somebody says and loses much of the rest, without an error. So the
  microphone is cut at its pauses, and every utterance gets a session of its own.
- It wants a second of quiet first, stops at a pause, and misses a word that stands alone ("Right."). So a short
  beginning is played together with what follows, with the pause shortened.
- Now and then it returns two words for a whole sentence. Then the piece is heard a second time, in another way.
- It takes no list of names, so names of clients often come out wrong.

Other quality settings, other kinds of English and longer pieces did not help: 22 to 34% wrong.

## Read these with care

- The same author wrote the cases and the code, so held-out is not blind. Fixes were made on the development half,
  except one: complete lists of open and past promises, after a held-out miss.
- The first scorer of reasons took honest answers for made-up ones. It was corrected after reading the answers, for
  "before" and "now" alike. The 10 are counted by hand; the scorer says 11.
- The office is invented, and small.
- Computer voices speak clearly, without accents, noise or people talking at once. **Nobody has measured this with real
  people yet.** Expect more wrong words.
- Runs differ a little: one held-out errand failed in the run before the last. The tables show the last run, not the
  best one.

Scored on commit `95549b9`.
