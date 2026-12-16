# Caption delivery review — 005e2df

Accept the local resume fix. Keep 3B.1 open. I reviewed the committed code, server traces and paired JSON without a new provider run.

The diagnostic server recorded two rate-limited Maya finals. Interim and final messages share the 30-per-second quota. The client now spaces interim messages by 125 ms and sends finals immediately. The diagnostic itself passed resume, so the trace establishes a loss mechanism but does not identify the specific messages lost in the earlier timeout.

In the verification run Maya's accepted final count and Arjun's received count for Maya both rose from six to seven after resume. Both receipt snapshots were valid. No mute-window increase was recorded. One meeting had eight Maya and six Arjun lines, with both date flags true. The retained server log is a periodic sample, not end-of-run accounting. This supports the observed receipt, not a guarantee of lossless delivery.

The application used Chrome speech recognition and mock media. The fixture produced no proposals and the deadline remained November 15. Hosted published tracks, decision extraction, human approval and a fresh cited answer remain open.

Hosted scripts now measure from first join attempt and have a deadline. They record usage at cleanup, so abrupt termination can still lose an entry. Keep hosted runs paused pending verified allowance and conservative pre-dispatch accounting. No new hosted connections or model evaluation were part of this review.
