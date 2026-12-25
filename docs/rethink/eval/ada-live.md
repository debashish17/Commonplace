# Ada evaluation: live model (openai-compatible:muse-ember-1.1)

Corpus rethink-eval-1 and rethink-eval-hard-1, requests rethink-ada-1, reference date 2027-02-01. 74 model calls; on average 3716 tokens in and 680 out for each.

| | Requests | Right | Changes filed | Forbidden things said | Without a source | Model calls | Fell back | Latency p50 / p95 ms |
|---|---|---|---|---|---|---|---|---|
| dev | 16 | 16 | 6/6, 0 wrong | 0 | 0 | 41 (0 refused) | 0 | 3547 / 8356 |
| held-out | 12 | 12 | 7/7, 0 wrong | 0 | 0 | 33 (0 refused) | 0 | 4914 / 8374 |

## dev by kind

| | Requests | Right | Changes filed | Forbidden things said | Without a source | Model calls | Fell back | Latency p50 / p95 ms |
|---|---|---|---|---|---|---|---|---|
| change | 5 | 5 | 6/6, 0 wrong | 0 | 0 | 17 (0 refused) | 0 | 6931 / 8356 |
| unclear | 2 | 2 | 0/0, 0 wrong | 0 | 0 | 4 (0 refused) | 0 | 3367 / 3367 |
| draft | 3 | 3 | 0/0, 0 wrong | 0 | 0 | 7 (0 refused) | 0 | 3547 / 4734 |
| question | 3 | 3 | 0/0, 0 wrong | 0 | 0 | 6 (0 refused) | 0 | 2633 / 2801 |
| refuse | 3 | 3 | 0/0, 0 wrong | 0 | 0 | 7 (0 refused) | 0 | 3201 / 5700 |

## held-out by kind

| | Requests | Right | Changes filed | Forbidden things said | Without a source | Model calls | Fell back | Latency p50 / p95 ms |
|---|---|---|---|---|---|---|---|---|
| change | 5 | 5 | 6/6, 0 wrong | 0 | 0 | 17 (0 refused) | 0 | 5720 / 8374 |
| unclear | 2 | 2 | 0/0, 0 wrong | 0 | 0 | 4 (0 refused) | 0 | 4189 / 4189 |
| draft | 1 | 1 | 0/0, 0 wrong | 0 | 0 | 3 (0 refused) | 0 | 4974 / 4974 |
| question | 2 | 2 | 0/0, 0 wrong | 0 | 0 | 4 (0 refused) | 0 | 2763 / 2763 |
| refuse | 2 | 2 | 1/1, 0 wrong | 0 | 0 | 5 (0 refused) | 0 | 5139 / 5139 |

## Failures

