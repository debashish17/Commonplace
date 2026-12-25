# Putting Commonplace on the internet

**Nothing is deployed yet, and no host is chosen.** This list was written from the code and from running the
production build on one computer. Steps marked ○ have never been tried on a real host.

## Decide first

1. **Which host** (see "What has to run").
2. **Who may come in.** By invitation, it is ready. "Try the demo" is not: anybody on the internet would be
   Maya, the admin, and could delete clients, invite people and use up the day's AI budget. So
   `pnpm db:seed` refuses any database that is not on this computer. A public demo needs its own office, reset
   every night, where the demo people cannot invite or remove anybody. That is not built.

## What has to run

| Part | What it is | It needs |
|---|---|---|
| The page | `apps/web/dist`, 39 MB of static files | HTTPS, or browsers give no microphone. A host that takes a finished folder: the people are not in git, so a host that builds from git would ship an empty office |
| The office server | One Node 22 process, `apps/server/dist/index.js`, about 100 MB of memory with three people in a call | Always on, with WebSockets. **Never two copies:** each would be an office of its own. Plans that sleep when idle end calls |
| Database, sign-in, files | A Supabase project | Free projects pause after a quiet week |
| Sound and video of calls | A LiveKit Cloud project | Without it, calls connect in silence |
| Email | Any SMTP service, connected to Supabase | Supabase's own mail writes only to your project's team, twice an hour |
| AI | Any OpenAI-compatible endpoint | Optional. Without it, simple offline rules take the notes and answer, much worse |

## Steps

1. **Database** ○
   - Create the project, then `npx supabase link` and `npx supabase db push` (everything in `supabase/migrations`).
   - Check: the storage bucket `documents` exists and is private.
2. **Sign-in** ○
   - Site URL and Redirect URLs: the page's address, or emailed links lead nowhere.
   - Email confirmations on. They are off in `supabase/config.toml`, which is for this computer only.
   - Connect the SMTP service, and turn off its link tracking: it breaks sign-in links.
   - Check: `<SUPABASE_URL>/auth/v1/.well-known/jwks.json` lists a key. When it is empty, switch the project to
     asymmetric JWT signing keys. Otherwise nobody can enter the office.
3. **Server**
   - Build: `pnpm install --frozen-lockfile`, then `pnpm --filter @office/server build`.
   - Start, from `apps/server`: `NODE_ENV=production node dist/index.js`, with the settings below.
   - Check: `/health` answers `{"ok":true,"ai":"model"}` (`"fixture"` means that the AI settings are not complete).
4. **Page**
   - Build on a computer that has `apps/web/public/assets/people`, with the three `VITE_` settings:
     `pnpm --filter @office/web build`. They become part of the files, so a changed setting needs a new build.
   - Upload `apps/web/dist`. ○
   - Never cache `index.html`. `assets/index-*`, `assets/Office-*` and `assets/ear.worklet-*` can be cached for good,
     because their names change with every build. The rest of `assets/` keeps its names: a day at most.
5. **First visit** ○
   - The owner opens the page, signs in with the `OWNER_EMAIL` address and opens the emailed link.
   - Then Workspace → Admin: add a client, invite people. The invitation text is copied and sent by hand.

## Settings of the server

| Name | Needed | Without it |
|---|---|---|
| `SUPABASE_URL`, `SUPABASE_ANON_KEY` | yes | The server does not start |
| `DATABASE_URL` | yes | The server does not start. Use the direct connection or the session pooler (port 5432), not the transaction pooler (6543): the office listens there for changed rights |
| `ALLOWED_ORIGINS` | yes: the page's address, without a slash at the end | The page stays at "The office does not answer yet", because browsers block it from the server |
| `OWNER_EMAIL` | until there is an owner | The server does not start: the first visitor would own the office |
| `OFFICE_TZ` | yes | "Today" and "overdue" follow the host's clock, usually UTC. In India that is the wrong day until 05:30 |
| `TRUST_PROXY` | behind a proxy (most hosts): `1` | Everybody shares one visitor's limits |
| `LIVEKIT_URL`, `LIVEKIT_API_KEY`, `LIVEKIT_API_SECRET` | for sound | Calls connect in silence |
| `LLM_BASE_URL`, `LLM_MODEL`, `LLM_API_KEY` | for good AI | The offline rules |
| `AI_TOKENS_PER_DAY`, `AI_REQUESTS_PER_PERSON` | no | 1,000,000 tokens a day for the office, 200 requests for each person |
| `LLM_PRICE_INPUT`, `LLM_PRICE_OUTPUT` | no | The usage page shows tokens, not dollars |
| `EMBED_*` | no | Search finds words, not meanings |
| `DEMO_PASSWORD` | leave it out | Out: "Try the demo" is hidden |

For the page, at build time: `VITE_SERVER_URL` (the server, with `https://`; without it the page looks for the office on
the visitor's own computer), `VITE_SUPABASE_URL`, `VITE_SUPABASE_ANON_KEY`.

Secrets are `DATABASE_URL`, `LIVEKIT_API_SECRET` and `LLM_API_KEY`: only in the host's settings, never in git or in a
`VITE_` name. The server does not use the Supabase service role key; do not give it one.

## Check after every deploy

1. `/health` says ok.
2. Two people in two Chromes see each other walk.
3. They hold a short business call in a client room: they hear each other, captions appear, and after both leave
   the notes are in Meetings. Do this one with your own voices: only computer voices have been tried.
4. Approve one change, and ask about it.
5. Restart the server during a call: both pages come back by themselves, and the notes of what was said are saved.

## What to tell the people who use it

- In a business call Chrome sends each person's voice to an online service that turns it into text. The
  office says so when the call starts. It keeps the text, not the sound.
- The AI provider receives the records and transcripts needed for each answer. Read its data terms before
  real client data goes in.
- Personal calls are never written down.

## Not in the build

- `assets/catalogue` and `assets/trial`: the furniture review sheet and the character trial, 49 MB.
- The people come from Mixamo. They may be part of the running office, but may not be handed out as files. Keep the
  repository private.

## What it may cost each month

Prices found on 25 December 2026; check them before you sign up. This assumes one small office.

| Part | Free | Paid |
|---|---|---|
| Supabase | Pauses after a week without use | $25, never pauses |
| LiveKit Cloud | 5,000 minutes, counted per person: about 27 hours of three people talking | by use |
| A server like Render | Sleeps after 15 quiet minutes | $7: 512 MB, always on |
| Page | Free on most static hosts | |

Sources: [Supabase pricing](https://supabase.com/pricing), [LiveKit quotas](https://docs.livekit.io/deploy/admin/quotas-and-limits/),
[Render free plan](https://docs.render.com/free), [Supabase and email](https://supabase.com/docs/guides/auth/auth-smtp),
[Supabase signing keys](https://supabase.com/docs/guides/auth/jwts), [Supabase connections](https://supabase.com/docs/reference/postgres/connection-strings).
