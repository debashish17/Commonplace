# Meeting notes evaluation, from speech: live model (openai-compatible:muse-ember-1.1)

The meetings were spoken by computer voices and heard by Chrome on 2026-12-25, through the app's own code: 22.4% of the words are wrong or missing.

Meetings rethink-notes-1, held on 2027-02-01. 26 model calls; on average 1977 tokens in and 868 out for each.

| | Meetings | Exactly right | Changes found | Proposed changes that are right | Quiet meetings kept quiet | Clients placed | Reasons written down |
|---|---|---|---|---|---|---|---|
| dev | 16 | 15 | 14/15 (93.3%) | 14/15 (93.3%) | 6/6 | 13/15, 0 wrong | 4/5 |
| held-out | 10 | 8 | 13/14 (92.9%) | 13/14 (92.9%) | 1/2 | 10/11, 0 wrong | 3/4 |

## Not exactly right

- **d-7** (new work, with an owner and a day)
  - missed copperleaf: create task accessibility {"owner_id":"grace","due_date":"2027-02-10"}
  - wrong copperleaf: create task write the accessibility checklist {"title":"Write the accessibility checklist","status":"todo","owner_id":"grace","project_id":"copperleaf.booking"}
- **h-3** (wondering aloud)
  - wrong granite: update milestone granite.beta {"due_date":"2027-02-24"}
- **h-4** (two clients, two statuses)
  - missed granite: update task granite.archive {"status":"in_progress"}
