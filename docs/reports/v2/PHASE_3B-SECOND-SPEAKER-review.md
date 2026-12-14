# Lead review of d978327 — 14 December 2026

Partial. Accept the narrow no-speech restart change. The paired cloud results reproduce the loss after silence and show one saved meeting with five Maya and eleven Arjun lines after the fix, versus five Maya lines alone before. Mute counters were stationary. Local SDK tracks and integrated mock media cannot establish hosted behaviour.

## Findings

1. Both integrated JSON files show afterResumeTranscription paused and resumeFinalError timed out. The delivery report says finals resumed. The harness ignores a missing or disabled button and its classification ignores resume failure. Verify enabled state and a new post-resume final actually sent, received and saved before claiming recovery.
2. The stored speaker counts alone cannot show whether the confirmed date survived. Compare the intended confirmation with Arjun's actual saved lines in memory. Persist only outcome flags. Maya's final counter reached nine before the mute observation ended, but five lines were saved. Counts increment before sender validation. Distinguish empty recognizer results, accepted sends, server receipt and missing lines before drawing conclusions.
3. The aggregate hosted usage guard requested in the brief was deferred. No further hosted runs until the guard and verified allowance are in place. The full server run used the outdated demo database. Use the isolated Auth procedure in scripts/v2-baseline/phase4/recovery/README.md when database checks are relevant.

## Scoped follow-up

Continue within PHASE_3B_SECOND_SPEAKER.md and its ownership. Preserve prior artifacts. Correct the resume claim, address the above findings, and run a single bounded cloud scenario with normal rendering and synthetic inputs. Fix product code only where evidence warrants. Require the confirmation from the intended speaker and successful resume for a full pass. Add the cumulative preflight guard to hosted scripts without connecting to LiveKit. No hosted media, paid calls, secret access, broad suites, or new phase. Report any unresolved issue directly and stop for review.
