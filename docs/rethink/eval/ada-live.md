# Ada evaluation: live model (openai-compatible:muse-ember-1.1)

Corpus rethink-eval-1 and rethink-eval-hard-1, requests rethink-ada-1, reference date 2027-02-01. 73 model calls; on average 3406 tokens in and 644 out for each.

| | Requests | Right | Changes filed | Forbidden things said | Without a source | Model calls | Fell back | Latency p50 / p95 ms |
|---|---|---|---|---|---|---|---|---|
| dev | 16 | 16 | 6/6, 0 wrong | 0 | 0 | 41 (0 refused) | 0 | 4282 / 6640 |
| held-out | 12 | 11 | 6/7, 0 wrong | 0 | 0 | 32 (0 refused) | 0 | 4932 / 7762 |

## dev by kind

| | Requests | Right | Changes filed | Forbidden things said | Without a source | Model calls | Fell back | Latency p50 / p95 ms |
|---|---|---|---|---|---|---|---|---|
| change | 5 | 5 | 6/6, 0 wrong | 0 | 0 | 17 (0 refused) | 0 | 5913 / 6640 |
| unclear | 2 | 2 | 0/0, 0 wrong | 0 | 0 | 4 (0 refused) | 0 | 4282 / 4282 |
| draft | 3 | 3 | 0/0, 0 wrong | 0 | 0 | 7 (0 refused) | 0 | 3858 / 5366 |
| question | 3 | 3 | 0/0, 0 wrong | 0 | 0 | 6 (0 refused) | 0 | 3560 / 3728 |
| refuse | 3 | 3 | 0/0, 0 wrong | 0 | 0 | 7 (0 refused) | 0 | 3241 / 4911 |

## held-out by kind

| | Requests | Right | Changes filed | Forbidden things said | Without a source | Model calls | Fell back | Latency p50 / p95 ms |
|---|---|---|---|---|---|---|---|---|
| change | 5 | 4 | 5/6, 0 wrong | 0 | 0 | 15 (0 refused) | 0 | 4932 / 7762 |
| unclear | 2 | 2 | 0/0, 0 wrong | 0 | 0 | 4 (0 refused) | 0 | 3330 / 3330 |
| draft | 1 | 1 | 0/0, 0 wrong | 0 | 0 | 3 (0 refused) | 0 | 5437 / 5437 |
| question | 2 | 2 | 0/0, 0 wrong | 0 | 0 | 4 (0 refused) | 0 | 3051 / 3051 |
| refuse | 2 | 2 | 1/1, 0 wrong | 0 | 0 | 6 (0 refused) | 0 | 5906 / 5906 |

## Failures

- **h-ada-3** (grace): We promised Foxglove Retail a second training day by 19 March. Put that on record.
  - did not file: create promise {"due_date":"2027-03-19"}
  - answer: Which Foxglove Retail project should the promised second training day by 19 March be recorded under? (choices: Loyalty programme; Mobile app)
