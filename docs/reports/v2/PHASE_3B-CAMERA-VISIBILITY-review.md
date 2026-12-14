# V2-3B.1 camera visibility review

Accepted the scoped change through 0c225e8. The baseline showed 19 remote tiles. The controlled browser run showed four tiles across five browsable pages and zero requested remote cameras when collapsed. All ten recorded checks passed. Page hiding used a simulated visibility event.

The follow-up disables automatic subscription at connection, releases hidden cameras before requesting newly visible ones, and separately requests microphones, shared screens and share audio. The controlled SDK tests check the peak desired camera count in both paging directions. Keep selective subscription. The four-camera limit applies to requests. Delivery timing, bandwidth and frame rate with real participants remain unverified.

The approved pilot work is at a decision point. Hosted testing requires a verified allowance and cumulative usage guard. The next shared transcript package (3B.2) needs owner approval for its scope and a separate review before any shared contract or migration changes. Keep G4 open. No hosted run, provider evaluation or next phase started in this review.
