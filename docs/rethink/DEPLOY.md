# Commonplace on the internet

Online since 25 December 2026. Anybody may try the demo; the team's own office is by invitation.

| | |
|---|---|
| The page | https://commonplace-office.vercel.app |
| Its server | https://commonplace-office.fly.dev, which says at `/health` how it is |
| Its database | The project `commonplace-office` at Supabase |

## A new version

```
pnpm hosted deploy
```
It checks the values, adds new tables to the database, puts up the server, builds the page, puts that up, and looks
whether both are there. `deploy server` and `deploy page` do one of the two. Nothing goes online by itself: a push to
GitHub only runs the tests. (On 25 December these steps were done one by one; on 26 December the one command put up a new version.)

After a changed value in `.env.hosted.local`, run `pnpm hosted secrets` first. Without pnpm on the PATH,
`node apps/server/scripts/hosted.mjs` does the same as `pnpm hosted`.

## Where each part goes

| Part | Where | Why there |
|---|---|---|
| Database, sign-in, uploads | Supabase, a project of its own in Singapore | The server asks it many times for one page, so both belong in one place. The region of a project cannot be changed later. From India, Singapore answers in 82 ms and Frankfurt in 176; Fly has no place in Mumbai |
| The server: one Node process with the rooms, the API and the AI's work | Fly.io in Singapore | Always on, takes WebSockets, and builds from this folder: nothing has to be pushed to a repository first |
| The page: 41 MB of files | Vercel | Takes a finished folder. The people are not in git, so a host that builds from git would ship an office of simple figures |
| Sound and video of calls | The LiveKit Cloud project in `.env.local` | Without it, calls connect in silence |
| AI | The endpoint in `.env.local` | Without it, simple offline rules take the notes and answer, much worse |
| Email | Any SMTP service, connected to Supabase | Needed to invite others. Supabase's own mail writes only to your project's team, twice an hour, which is enough for the owner |

**Never two servers.** Each would be an office of its own, with its own rooms and people. `fly.toml` stops the old
one before it starts the new one, and the first deploy needs `--ha=false`, or Fly makes two.

Render has a server in Singapore too ($7 a month), but takes its code from a repository or an image registry, not from
a folder.

## From nothing

For another office, or if this one is lost. **One command**, in a terminal window of its own, because the sign-ins ask
for things there:
```
pnpm hosted setup
```
1. It opens the browser for Supabase, Fly and Vercel, each only if it does not know this computer yet. Supabase shows a
   code there, which goes into the terminal.
2. It makes the project at Supabase, next to the server, with a password made up on this computer, waits until it is
   awake, and writes its address, key and database into `.env.hosted.local`. What stood there before stays as a comment.
   Emailed links may then lead to the page and nowhere else.
3. It checks all of it, makes the app at Fly, and hands it the settings.

Stopped halfway, it goes on from there the next time. After it, `pnpm hosted deploy`. What it needs first:

- **The tools:** `powershell -Command "iwr https://fly.io/install.ps1 -useb | iex"` and `npm i -g vercel`.
- **A card at Fly:** without one it stops a server after five minutes.
- **Room at Supabase:** a free account has two projects.
- **A name nobody has:** in `fly.toml`, and in `SERVER_URL` and `PAGE_URL`.
- **The values**, in `.env.hosted.local` beside `.env.local`. Git ignores it. The settings for calls and the AI are
  taken from `.env.local`, unless a line here says otherwise.

| Name | What it is |
|---|---|
| `OWNER_EMAIL` | Your own address. Whoever opens the sign-in link sent there owns the office |
| `SERVER_URL` | `https://<app>.fly.dev`, with the name of the app in `fly.toml` |
| `PAGE_URL` | `https://<project>.vercel.app` |
| `DEMO_PASSWORD` | 16 random characters or more open the demo to visitors. Left out: no demo |
| `SUPABASE_URL` | Filled in by the command. By hand: Supabase → Connect. `https://<letters>.supabase.co` |
| `SUPABASE_ANON_KEY` | Filled in. By hand: Settings → API Keys, the publishable key, `sb_publishable_…`. Not the secret one: the office does not need it, and it opens everything |
| `DATABASE_URL` | Filled in. By hand: Connect → Session pooler, port 5432, with the password where it says `[YOUR-PASSWORD]`. Not the transaction pooler (6543): the server listens there for changed rights |
| `DATABASE_PASSWORD` | Made up by the command. Nobody else has it, and Supabase never shows it again, only resets it |

Now open the page and sign in with the `OWNER_EMAIL` address. "Set up your office", under Workspace → Home, leads
through the first client, the first invitation and the first room. The text of an invitation is copied and sent by hand.

`pnpm hosted` alone says what is missing or wrong, by name and never by value.

## The demo

- Each visitor gets an office of their own, with Maya, Theo, Priya and Sam. Nobody can see into the team's office or
  into another copy. A copy lasts an hour at most, and is deleted with its accounts.
- At most 30 are open at once, and one address can start five in ten minutes.
- **What it uses:** a whole run, with the meeting and three questions, took 9,500 AI tokens. All demos together stop at
  500,000 a day (about 50 runs) and one copy at 80,000; after that the offline rules answer. In the meeting a visitor
  counts as one person on LiveKit, for a minute or two.
- To close it: `fly secrets unset DEMO_PASSWORD`. The front page then offers only the sign-in.

There is no "create your own office" for strangers: they would spend your AI and LiveKit allowance.

## An office for another team

Teams ask on `/contact` ("Request access for my team"); what they send is in the table `visitor_notes`. For a team
you say yes to:

```
pnpm office:new "Studio North" ann@studio.test --hosted
```

It makes the office, empty, and invites that address as its owner. Ann signs in at the page's `/login` with that
address and lands in it as its admin, with "Set up your office"; she invites her team from Admin. The email that tells
her is yours to send. Without `--hosted` it is the local database. It says no when the address is already in an office
or already owns one, or when an office has that name. Each office has its own AI allowance (`AI_TOKENS_PER_DAY`).

The same is on the page's `/operator`, for the owner of the first office only (nothing links to it): every request and
note with **Create office**, **Write back** and **Mark done**; every team office with its people, AI used and last
activity, and **Delete** (type the name; never the first office; one with uploaded files names the Storage folders to
delete first); and how the site is used, counted per day and page in `site_counts` with nothing about who.

## Settings of the server

`pnpm hosted secrets` sends all of these but the last three.

| Name | Needed | Without it |
|---|---|---|
| `SUPABASE_URL`, `SUPABASE_ANON_KEY`, `DATABASE_URL` | yes | The server does not start |
| `ALLOWED_ORIGINS`: made from `PAGE_URL` | yes | Browsers keep the page from the server: "The office does not answer yet" |
| `OWNER_EMAIL` | until there is an owner | The server does not start: the first visitor would own the office |
| `LIVEKIT_URL`, `LIVEKIT_API_KEY`, `LIVEKIT_API_SECRET` | for sound | Calls connect in silence |
| `LLM_BASE_URL`, `LLM_MODEL`, `LLM_API_KEY` | for good AI | The offline rules |
| `AI_TOKENS_PER_DAY`, `AI_REQUESTS_PER_PERSON` | no | 1,000,000 tokens a day for the office, 200 requests for each person |
| `DEMO_PASSWORD`, `AI_DEMO_TOKENS_PER_DAY`, `AI_DEMO_TOKENS_PER_COPY` | for the demo | No demo; 500,000 and 80,000 tokens |
| `LLM_PRICE_INPUT`, `LLM_PRICE_OUTPUT` | no | The usage page shows tokens, not dollars |
| `EMBED_*` | no | Search finds words, not meanings |
| `OFFICE_TZ`: in `fly.toml` | yes | "Today" and "overdue" follow the host's clock, usually UTC. In India that is the wrong day until 05:30 |
| `TRUST_PROXY`: in `fly.toml` | yes | How many addresses the host adds behind the visitor's: Fly two, most hosts one. Too low, and all visitors share one visitor's limits; too high, and a visitor can invent addresses |
| `PUBLIC_SERVER_URL`: in `fly.toml` | for connectors | Claude and ChatGPT are told the address each request came in by; behind Fly's proxy that may be `http://` |
| `NODE_ENV`, `PORT`: in the image | yes | Development shortcuts would be open, such as signing in as one of the demo people |

The secrets among them are `DATABASE_URL`, `LIVEKIT_API_SECRET`, `LLM_API_KEY` and `DEMO_PASSWORD`: never in git, and never
in a `VITE_` name. The server does not use the Supabase service role key; do not give it one. It speaks to a database on
another machine only encrypted.

**On other hosts.** The server: any that keeps one container running (`apps/server/Dockerfile`), or Node 22 with
`pnpm --filter @office/server build` and `node dist/index.js`. The page: `apps/web/dist`, over HTTPS, or browsers give no
microphone. Every unknown address shows `index.html`; what a browser may keep is in `ROUTES` in
`apps/server/scripts/hosted.mjs`.

## Connectors (M12)

`pnpm hosted addresses` (also part of `setup`) turns on the hosted Supabase's OAuth server, with dynamic client
registration and the consent page `/oauth/consent`, and lets a sign-in link sent from that page come back to it.
`PUBLIC_SERVER_URL` in `fly.toml` is the address Claude and ChatGPT are given. To use it: in the office, an admin turns
connectors on under Admin → Office settings; in Claude, add a custom connector with the address `<server>/mcp`.

## When it breaks

- **`/health`** answers as long as the server runs, and says whether the database does (`database: ok` or `down`). Fly asks
  it. It stays 200 without a database on purpose: a server that fails it gets no visitors, and there is only one.
- **`/ready`** is 503 when the database does not answer.
- **GitHub asks** for `/ready` and the page every half hour (`.github/workflows/watch.yml`). A failed run sends the owner an
  email, if GitHub's settings allow it: Settings, Notifications, Actions. GitHub stops the schedule after 60 days
  without a commit; it can be turned on again under Actions.
- **`/operator`** lists what broke in the page and the server, per kind and page. Nothing about who.

## Check after every deploy

1. `/health` says ok, for the database too, and `pnpm hosted` finds nothing wrong.
2. In a private window: "Try the demo", hold the meeting, approve a change, ask why it was made.
3. Two people in two Chromes see each other walk.
4. They hold a short business call in a client's room: they hear each other, captions appear, and after both leave
   the notes are in Meetings. Do this one with your own voices: only computer voices have been tried.
5. Restart the server during a call: both pages come back by themselves, and the notes of what was said are saved.

## What to tell the people who use it

- In a business call Chrome sends each person's voice to an online service that turns it into text. The
  office says so when the call starts. It keeps the text, not the sound.
- The AI provider receives the records and transcripts needed for each answer. Read its data terms before
  real client data goes in.
- Personal calls are never written down.

## Not in the build

- `assets/catalogue` and `assets/trial`: the furniture review sheet and the character trial, 49 MB.
- The people are stock characters. They may be part of the running office, but may not be handed out as files, so they are
  not in the repository. Only a computer that has `apps/web/public/assets/people` can put up the page.

## What it may cost each month

Prices found on 25 December 2026; check them before you sign up. This assumes one small office and a few demo visitors.

| Part | Free | Paid |
|---|---|---|
| Supabase | Two projects, which pause after a week without use. While the demo is on, the server asks the database every minute | $25, never pauses |
| Fly.io | $5 of use a month for a personal account with a card | $3.69 for 512 MB in the cheapest region. Singapore costs more, about a quarter by the page's own example, so it should fit into the free $5 |
| Vercel | Uploads of up to 100 MB | |
| LiveKit Cloud | 5,000 minutes, counted per person: about 27 hours of three people talking | by use |

Sources: [Supabase pricing](https://supabase.com/pricing), [regions](https://supabase.com/docs/guides/platform/regions),
[connections](https://supabase.com/docs/guides/database/connecting-to-postgres), [keys](https://supabase.com/docs/guides/getting-started/api-keys),
[signing keys](https://supabase.com/docs/guides/auth/jwts) and [email](https://supabase.com/docs/guides/auth/auth-smtp);
Fly's [pricing](https://docs.fly.io/about/pricing), [free plan](https://docs.fly.io/about/free-plan.md),
[visitors' addresses](https://docs.fly.io/networking/request-headers), [deploys](https://docs.fly.io/flyctl/deploy) and
[installation](https://docs.fly.io/flyctl/install); Vercel's [tool](https://vercel.com/docs/cli),
[finished folders](https://vercel.com/docs/build-output-api/configuration) and [limits](https://vercel.com/docs/limits);
[LiveKit quotas](https://docs.livekit.io/deploy/admin/quotas-and-limits/);
Render's [pricing](https://render.com/pricing) and [sources of code](https://render.com/docs/web-services).
