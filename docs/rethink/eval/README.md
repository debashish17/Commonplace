# How well the AI does

243 cases on a made-up office: 120 questions, 69 harder ones, 28 errands for Ada and 26 meetings. Live results
(`*live*`) are from `muse-ember-1.1` on commit `c7de666`; offline results (`*fixture*`, simple rules, no model)
from `6bc9344`. Run with `npx tsx src/eval/run.ts --llm live --set all` in `apps/server`.

| Live model | Development | Held-out |
|---|---|---|
| Meeting notes exactly right | 16/16 | 10/10 |
| Questions | 78/80 | 39/40 |
| Harder questions (the past, lists, similar names, planted orders) | 41/42 | 25/27 |
| Ada's errands | 16/16 | 11/12 |

Every citation was valid and no private fact was shown. Half of the questions were answered within 1.7 s, 95% within
3.4 s. Offline, the same held-out sets gave 2/10, 15/40, 12/27 and 4/12.

**Read these with care.** The same author wrote the cases and the code, so held-out is not blind. Fixes were made
on the development half, except one: complete lists of open and past promises, after a held-out miss. The scores
are from before that fix. The office is invented, and small.
