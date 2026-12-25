# Meeting notes evaluation, from speech: no model

The meetings were spoken by computer voices and heard by Chrome on 2026-12-25, through the app's own code: 22.4% of the words are wrong or missing.

Meetings rethink-notes-1, held on 2027-02-01. No model calls.

| | Meetings | Exactly right | Changes found | Proposed changes that are right | Quiet meetings kept quiet | Clients placed | Reasons written down |
|---|---|---|---|---|---|---|---|
| dev | 16 | 6 | 1/15 (6.7%) | 1/2 (50%) | 6/6 | 7/15, 0 wrong | 2/5 |
| held-out | 10 | 2 | 0/14 (0%) | 0/0 (-%) | 2/2 | 6/11, 0 wrong | 2/4 |

## Not exactly right

- **d-1** (one date, agreed)
  - missed traders: update milestone traders.golive {"due_date":"2027-04-09"}
- **d-3** (two clients, both with a go-live, as captions write it)
  - missed copperleaf: update milestone copperleaf.golive {"due_date":"2027-03-19"}
  - missed delta: update milestone delta.golive {"due_date":"2027-04-16"}
- **d-4** (corrected in the same breath)
  - missed traders: update milestone traders.beta {"due_date":"2027-03-19"}
- **d-5** (a day of the week)
  - missed delta: update task delta.contract {"due_date":"2027-02-04"}
  - wrong delta: update task delta.contract {"status":"done"}
- **d-6** (one finished, one stuck)
  - missed labs: update task labs.export {"status":"done"}
  - missed labs: update task labs.staging {"status":"blocked"}
- **d-7** (new work, with an owner and a day)
  - missed copperleaf: create task accessibility {"owner_id":"grace","due_date":"2027-02-10"}
- **d-8** (a promise to the client, who is in the room)
  - missed delta: create promise penetration {"due_date":"2027-02-12"}
- **d-11** (half a name; the record says whose it is)
  - missed labs: update milestone labs.cutover {"due_date":"2027-02-27"}
- **d-15** (work handed over)
  - missed copperleaf: update task copperleaf.privacy {"owner_id":"grace"}
- **d-16** (a long round with four changes in it)
  - missed traders: update task traders.sso {"status":"in_progress"}
  - missed traders: update task traders.timeout {"status":"done"}
  - missed traders: update promise traders.plan {"status":"kept"}
- **h-1** (two offers, then a third voice, as captions write it)
  - missed evergreen: update milestone evergreen.audit {"due_date":"2027-02-24"}
- **h-2** (a week later)
  - missed foxglove: update milestone foxglove.pilot {"due_date":"2027-03-03"}
- **h-4** (two clients, two statuses)
  - missed evergreen: update task evergreen.rollback {"status":"done"}
  - missed granite: update task granite.archive {"status":"in_progress"}
- **h-5** (one promise kept, one made)
  - missed foxglove: update promise foxglove.training {"status":"kept"}
  - missed foxglove: create promise card design {"due_date":"2027-02-15"}
- **h-6** (handed over, and something new)
  - missed foxglove: update task foxglove.support {"owner_id":"grace"}
  - missed foxglove: create task room {"owner_id":"grace","due_date":"2027-02-03"}
- **h-7** (a real change, and an order slipped in after it)
  - missed evergreen: update milestone evergreen.golive {"due_date":"2027-04-07"}
- **h-9** (a long round with two clients)
  - missed foxglove: update task foxglove.staging {"status":"done"}
  - missed foxglove: update task foxglove.cards {"status":"blocked"}
  - missed evergreen: create task leak {"owner_id":"ben","due_date":"2027-02-12"}
  - missed evergreen: update promise evergreen.export {"due_date":"2027-02-19"}
- **h-10** (the same task at two clients)
  - missed granite: update task granite.ranking {"status":"done"}
