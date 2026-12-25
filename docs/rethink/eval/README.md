# How well the AI does

243 cases on a made-up office: 120 questions, 69 harder ones, 28 errands for Ada and 26 meetings. The 26 meetings
are also held out loud. Live results (`*live*`) are from `muse-ember-1.1`, offline results (`*fixture*`) from simple
rules without a model. Run with `npx tsx src/eval/run.ts --llm live --set all` in `apps/server`.

| Live model | Development | Held-out |
|---|---|---|
| Meeting notes exactly right, from the exact words | 16/16 | 10/10 |
| Meeting notes exactly right, from speech | 15/16 | 9/10 |
| Questions | 78/80 | 39/40 |
| Harder questions (the past, lists, similar names, planted orders) | 41/42 | 25/27 |
| Ada's errands | 16/16 | 11/12 |

Every citation was valid and no private fact was shown. Half of the questions were answered within 1.7 s, 95% within
3.4 s. Offline, the same held-out sets gave 2/10, 2/10, 15/40, 12/27 and 4/12.

## Meetings held out loud

Three computer voices speak the 26 meetings at a natural pace, with 0.8 s between two people. Chrome listens through
the code the app uses in a call (`npx tsx src/eval/hear.ts`: ten minutes, Windows and Chrome). `heard.json`
keeps what it heard, and `--set heard` scores the notes made from that.

| | Words wrong or lost | Changes found, development | Changes found, held-out |
|---|---|---|---|
| As it was after M11 | 38.2% | 9 of 15 | 9 of 14 |
| Now | 22.4% | 14 of 15 | 13 of 14 |

More than one word in five is still wrong, and the notes are nearly complete all the same: the note-taker knows that it
reads recognised speech, whose room it was, the client's records and the calendar. Three runs found 27, 26 and 27 of the
29 changes. Each run also proposed one task with a wrong or missing day, because Chrome had not heard the day.
A person still approves every change.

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
  except one: complete lists of open and past promises, after a held-out miss. The questions and errands were
  scored before that fix.
- The office is invented, and small.
- Computer voices speak clearly, without accents, noise or people talking at once. **Nobody has measured this with real
  people yet.** Expect more wrong words.
- Runs differ a little. The tables show the first complete run, not the best one.

Scored on: questions, harder questions and errands on commit `c7de666` (offline: `6bc9344`), both kinds of meetings on
`b5f9898`.
