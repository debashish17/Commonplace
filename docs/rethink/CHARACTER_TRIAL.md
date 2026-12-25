# M2 · Character trial

Goal: pick where Commonplace's people come from (Q25). One test character per source, shown side by
side in the real office (`http://localhost:5173/?trial`), all driven by the same animations, then
scored. The owner picks the source; nothing is bought without approval.

## Sources

| Slot | Source | What we test | Licence | Cost | Status |
|---|---|---|---|---|---|
| free | Quaternius *Universal Base Characters* + *Universal Animation Library 2* | Regular-proportion base body, CC0 | CC0 | Free | waiting for files |
| own | Our own build: scripted in Blender (headless), skinned to the same rig as the free pack | Our look, our parts | Ours | Time | waiting for Blender |
| ai | Meshy text-to-3D, auto-rigged (free plan) | A one-off generated character | CC BY 4.0 on the free plan (credit Meshy) | Free plan / paid plans | waiting for the owner |
| paid | A paid modular kit | - | - | - | **not trialled** (owner chose not to shortlist now) |

The shared animations are the Universal Animation Library 2 clips (idle, walk, jog, sit, type, wave and
more): every candidate is retargeted onto them, so "rig works with shared animations" is tested, not
assumed.

## Criteria (score 1–5, weights from Q24–Q27)

| Criterion | Weight | How it is checked |
|---|---|---|
| Fits the `/reference` look (stylized, soft, grown-up) | 3 | Side by side in the office, screenshot against the boards |
| Swappable parts (body, skin, face, hair, outfit, colours, accessories: Q26) | 3 | Can parts be swapped or recoloured without a new model? |
| Works with the shared animations (sit, type, hold a cup, walk without sliding: Q27) | 3 | Retargeted clips play without broken limbs |
| Face / mouth shapes for talking | 1 | Blend shapes or bones for mouth, eyes |
| Runs well with 15 people | 2 | 15 copies on screen: frame rate, triangles, draw calls |
| Licence fits a web app (files reach the browser) | 3 | Licence text |
| Cost and time to a full cast | 2 | Estimate for 8–10 looks + outfits |

## Results so far (2026-12-23)

Stage: `http://localhost:5173/?trial` (needs `pnpm dev`; files in `apps/web/public/assets/trial/`, not committed).
Tools: Blender 5.2.6 LTS portable in `C:\Users\ddev5\tools\`, run headless from `blender-asset-pipeline/characters/`.

**Shared animations.** Universal Animation Library 2, Standard (free, CC0): 43 clips on the Unreal-style
rig, but mostly game moves (sword, shield, farming, zombie). It has no plain walk, sit, type or wave.
The first Universal Animation Library (free, CC0, same rig) has locomotion and sitting; it is needed
for a fair test of Q27.

**Retargeting works.** The app re-aims clips between rigs in world space (`apps/web/src/trial/retarget.ts`,
9 tests). Same rig: tracks copied as they are; different rig (even with the same bone names): corrected.

| | Free pack | Own build | AI (Meshy) |
|---|---|---|---|
| Look vs Q24 (soft, grown-up) | Poor: Standard has only the muscular "Superhero" bodies, in underwear; no clothes (outfits are fantasy kits). Regular bodies are in the paid Source (.99). | Fair: right palette and parts; reads as a simple mannequin, needs a few design passes (bigger head, shorter legs, softer sweater and hair). | Concept image fits Q24 well (soft matte, slightly larger head, office clothes). Model pending. |
| Swappable parts | Hair, eyebrows, eyes separate; body + clothes are not | Every part separate (hair, top, sleeves, trousers, shoes, glasses) | One merged mesh (expected) |
| Shared animations | Native (same rig) | Retargeted, works | Pending |
| Face shapes | 0 | 2 meshes with mouthOpen, smile, blink | Pending |
| Triangles / bones | 15,619 / 65 | 5,912 / 22 (after the design pass) | - |
| Licence | CC0 | Ours | Free plan cannot download the model; Pro (paid) needed, which includes commercial use |

**AI-generated: blocked.** Meshy made a concept image that fits Q24 well, but downloading the model needs
a Pro subscription. Not bought (purchases need the owner's approval). The concept image is used as the
design target for the own build instead.

**15 people on screen** (headless counts; frame rate needs a normal GPU browser):

| On screen | Triangles | Draw calls |
|---|---|---|
| Baseline (one of each) | 2.66 M | 231 |
| 15 x free pack | 2.87 M (+14k each) | 255 (+1.6 each) |
| 15 x own build, parts separate | 2.73 M (+4.5k each) | 675 (+30 each) |
| 15 x own build, parts merged per material at load | 2.73 M | 345 (+7.6 each) |

Swappable parts are cheap once merged per material at load (`apps/web/src/trial/merge.ts`); the face
meshes stay separate so their talking shapes work.

Still to do: the own-build design pass (in progress), the first animation library (walk, sit), a GPU frame
rate check, and scores.

## Decision (2026-12-23)

**Mixamo characters + Mixamo animations** (owner's choice). The trial showed the scripted and free options look
too simple or wrong for the office, and Meshy needs a paid plan to download. Mixamo gives artist-made people
and the everyday moves Q27 asks for (sitting, typing, talking, idles, emotes) on one shared skeleton.
Next: a bigger cast (the old repo had three bodies) and optimised animations, through a ported bake
pipeline (`apps/web/scripts/people/`). The trial stage stays for comparing new bodies.

## Bake (2026-12-24)

`node apps/web/scripts/people/bake.mjs --src <folder with characters/ and animations/>` (raw FBX stays out
of the repo; output in `apps/web/public/assets/people/`, git-ignored for the Mixamo licence, and the
manifest `packages/shared/src/people/bodies.generated.json`). `--preview <folder>` renders check sheets.
Build-only packages added with the owner's approval: `@gltf-transform/{core,extensions,functions}`, `meshoptimizer`.

| | Raw FBX | GLB | Shipped (meshopt) |
|---|---|---|---|
| 12 characters | 603 MB | 33.7 MB | 14.1 MB (0.9–1.5 MB each) |
| 32 moves (+ held `seated`) | 30.0 MB | 9.0 MB | 1.2 MB (core 505 KB, extra 692 KB) |

- Characters: 48–59k triangles each, 65-bone Mixamo skeleton, textures shrunk 4096 → 1024 px (colour, normal, hair alpha).
- Moves: rotations plus the hips' position only; travel pinned in place with the speed measured
  (walk_m 1.05, walk_f 1.23, jog 4.27 m/s); sit/rise/seated moves put on the seat (0.485 m step).
  Keyframes resampled at 1e-3 and rotations quantised (meshopt "high"): 3.5 MB → 1.2 MB, no visible change.
- Core set (loaded with the office): idle, walk_m, walk_f, jog, sit_down, seated, stand_up, sit_idle,
  type, talk, sit_talk, phone. The other 21 load on demand.
- The app must scale the hips track per body (hip heights 0.94–1.01 m against the moves' 0.99 m).

Fixed after the check sheets (owner-approved 2026-12-24):
- `nod`, `shrug` had been exported from "Laying Nodding" / "Stroke Victim Laying Shrugging"; re-exported from
  "Head Nod Yes" and "Shrugging (Shoulder Shrug)".
- Replaced: Sitting Drinking (walks up, sits cross-legged on the seat) -> `sit_write`; Standing Thumbs Up (deep
  crouch) -> `agree`; Sitting Thumbs Up (stool height) -> `sit_fist_pump`; added `sit_cheer`. Rejected files kept
  in the owner's `Downloads/mixamo/rejected/`.
- Now 32 moves (+ held `seated`): core 505 KB, extra 692 KB. `sit_write` sits 8 cm and `sit_talk_2` 5 cm above the
  other seated moves: acceptable, check in the office.

## In the office (2026-12-24)

People replace the capsules (`office/Person.tsx`, `office/Body.tsx`; shared `people/`): a stable body per person id,
idle / walk (by build) / jog played at the person's ground speed, 0.25 s blends, hips scaled per body, a capsule
while a body loads. Bodies load as people appear; the core moves load with the office. Off-screen people are
not animated. Bodies cast no sun shadow: the shadow map is redrawn only when the view moves, so a walking
person would leave stale shadows (ambient occlusion grounds them).

Frame cost, measured with `?crowd=15` (a dev-only test crowd, half pacing, half idle, round the spawn) and
`__officeDebug.frameCost()` in the owner's Chrome, window in front, 1280 x 609 at device pixel ratio 1.5.
Draw calls and triangles count every pass of a frame (main, ambient occlusion, effects).

| | fps | mean / p95 frame | draw calls | triangles | animation (CPU) |
|---|---|---|---|---|---|
| 1 capsule (about the empty office) | 42.3 | 23.7 / 28.8 ms | 325 | 3.0 M | 0.09 ms |
| 15 capsules | 42.7 | 23.4 / 26.8 ms | 326 | 2.9 M | 0.06 ms |
| 15 people | 35.8 / 34.4 (two runs) | 27.9–29.1 / 31.6–31.8 ms | 484–503 | 4.1–4.3 M | 0.6–0.74 ms |

15 people cost about 5 ms a frame: under 1 ms of it animation on the CPU, the rest drawing about 1.2 M more
triangles and 160 more draw calls. The office itself is the larger cost (about 42 fps empty on this machine).
Options if needed: merge each body's parts (6–9 draw calls -> 2), a lighter body for far / small people
(meshopt simplify), or skip people in the ambient-occlusion pass.
