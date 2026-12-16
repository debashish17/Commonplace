# Lead review of b2aa97a

**Partial. G4 remains open.** Reviewed the committed raw results and probe assertions. The unchanged browser SDK decoded the new schema in two Chromium contexts. Movement, same-session recovery, expired reconnect handling and restart with fresh join passed. Accept the measured 4A.2 improvement for development. The full scene still timed out. This does not certify fixed-schema consumers or a rolling deployment.

100 SDK clients joined five zones, 20 moved for 10 seconds and 100 rejoined after restart. The 69.7-second run used synthetic speech inputs and no media connections. A disputed approval returned 200 and 409 with one approval audit. A stale competing change returned 409. A send pause is not a WAN test. No 15-minute or live-call capacity claim.

Four meetings were indexed but linksByMeeting is empty. The probe would pass on any link to any entity. The second-user check accepts any answer or partial and does not check the new date or meeting citations. It cannot prove transcript retrieval. A server retry key worked when supplied, but the actual live client still omits it. An independent key per participant would not solve competing end requests.

The migrated DB cleared the previous missing-column errors. The remaining 2 failures across 3 failing files and 15 skips include an approval error-order mismatch and the isolated Auth setup. The schema buffer warning warrants measurement before any size change. No new product code shipped in this run.
