# Commonplace: product page

Written 2026-12-23 from the decisions in `QUESTIONNAIRE.md` (Q1–Q51). When this
page and the questionnaire disagree, the questionnaire wins; fix this page.

## One line

A 3D office where a small client-services team works together. Walk up to someone and
talk, meet in your client's room, and the office keeps its records and a company brain
up to date, with an AI coworker who helps.

**Discord + a light CRM + a company brain, as a place.**

## Who it's for

Agencies, consultancies and B2B onboarding teams of 2–15 people (Q1, Q4). Their client
work happens in conversations, and that is where tools lose information. It's a portfolio
piece (Q5) with no fixed deadline (Q6): built milestone by milestone.

## The idea: rooms are records

Each important client or project gets a room (assigned by hand, Q14). The room is that
client's channel, record and memory at once:
- Its **wall screen** shows status, next milestone, open tasks and promises, plus a timeline of recent meetings and changes (Q17).
- Its **chat channel** is the client's chat (Q10).
- **Business meetings** held there are transcribed and linked to the client (Q7a).
- Meetings that cover several clients are split by topic after they end, and each part lands in the right room (Q16).

Records: **clients** (status, a contact, promises) → **projects** → **tasks and milestones** (Q13).
Clients are records only; they never log in.

## The four pillars

### 1. Presence and talk
- Walk up to someone and choose **Talk**, or call anyone from the workspace. When a third person joins, the call becomes a **meeting** (Q7, Q12).
- **Personal or business:** business calls are transcribed, personal calls never are. The default comes from the place: client/project rooms are business, the floor and direct calls are personal. A "Transcribing" badge shows while recording, and anyone in the call can switch it to personal (Q7a).
- Cameras are off by default: a video bubble above the avatar on the floor, a video grid in rooms (Q8).
- Each room is open, knock or locked; the default is knock (Q9).
- Chat: a channel per room, DMs and #office (Q10).
- **Availability status decides calls.** Available: it rings. Busy or in a meeting: the call becomes a request. Do not disturb: messages only. Nobody can force a call (Q47).

### 2. Records and approvals
- The AI proposes record changes; a person approves them (Q21).
- Everyday changes (task status, notes, promises, reassigning) can be approved by any Member on that client/project. **Dates and milestones, client status and team, and any deletion** need that client/project's Lead or an Admin (Q45, Q46).

### 3. The AI coworker and the company brain
- **An avatar with a desk** that walks into business meetings, plus the Ask panel for quick access from anywhere (Q20).
- **Jobs:** takes meeting notes, answers questions with sources (or "I don't have a record of that"), proposes updates, and runs errands and briefs: follow-up email drafts, a morning brief, reminders about due promises. Emails are never sent automatically (Q19, Q21).
- **Company brain** (Obsidian-like): linked pages for every client, project, person, decision and topic, with backlinks, a source on every line and a graph you can drag about. A page opens as a Markdown note and downloads as an `.md` file. It's fed by business meetings, approved record changes, client/project room chat and uploaded documents, never by personal calls. The AI writes the pages, people edit them, and the AI never overwrites a person's edit. It lives in a **Library room** with the graph on the wall, and on a Brain page (Q40–Q43).

### 4. Your space and your self
- **Characters:** stylized and soft (Q24), with mid-depth customisation: body, skin, face, hair, outfit, colours and a few accessories (Q26). Their source is chosen by a trial (Q25).
- **What makes them feel alive, in priority order:** realistic interaction with objects (sitting, typing, greeting, no sliding feet, nobody goes through furniture; no cup, owner 2026-12-26), then emotes and varied idles (Q27).
- **Space:** 2–3 layout presets with a theme on top (Q28). Fixed isometric camera (Q30). One floor (Q31).
- **Art direction:** every new asset follows the boards in `/reference` (Q51).

## Roles and access

| | Owner/Admin | Lead (per client/project) | Member | Guest |
|---|---|---|---|---|
| Run the office (people, roles, layout, settings) | ✅ | | | |
| Approve dates, client status and team, deletions | ✅ | ✅ (own clients/projects) | | |
| Approve everyday changes | ✅ | ✅ | ✅ (clients/projects they're on) | |
| See clients and projects | all | all + private ones they lead | all except private ones they're not on | none |
| Read summaries and brain pages | ✅ | ✅ | ✅ (wherever they can see the client) | none: the team sends them a follow-up |
| Read full transcripts | ✅ | ✅ (own clients/projects) | meetings they attended | none |
| Calls | anyone, subject to status | same | same | only people in rooms they're invited to |

Sign-in: a "Try the demo" button with ready-made people and a role switcher, plus Supabase
email magic links (Q50). Each visitor to the demo gets a copy of the demo office of their own, which
ends by itself (2026-12-25).

## Tech decisions

- **Restart:** a new, clean repo that copies proven pieces from this one (Q32). Same stack: pnpm, TypeScript, React + R3F, Colyseus, LiveKit, Supabase/Postgres, Zod.
- **Kept and extended:** the furniture kit and the Blender pipeline (Q35).
- **Search:** hybrid, combining keyword (Postgres full-text) and meaning (embeddings in pgvector) (Q36).
- **AI design:** a fixed pipeline for questions, so answers keep their citations; an agent with tools for errands, whose record changes still need approval (Q37).
- **Providers:** chat and embeddings are switchable in config (Q22, Q38). For development, embeddings use NVIDIA Nemotron-3.5-Embed-8B (the hosted trial, fictional data only). An offline fake is kept for tests and the demo.
- **Speech to text:** Chrome's built-in recognition for now, behind a switchable interface (Q39).
- **Process:** a one-page roadmap (`ROADMAP.md`), a short changelog and a short new AGENTS.md (Q33).

## Not doing (for now)

Screen-share work, 50+ clients, imports and integrations (other than Claude and ChatGPT as connectors, M12), several AIs, editing furniture
freely, several floors, camera rotation, deals and pipeline, Google sign-in.
