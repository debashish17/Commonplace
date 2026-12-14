# V2-3B.1 join recovery review

Accepted 3df733e and c74b7f7 for scoped recovery. The recorded browser run passed all 11 cancellation and timeout checks with a gated token request and simulated media. Both retries reached listen-only with transcription off. The follow-up propagates cancellation to the pending SDK room and cleans up listeners on failure. The reported 156 calls tests include controlled SDK coverage. No hosted verification was performed in this review.

One separate issue remains in the pilot controls. Camera and screen share write their results after awaiting device consent without checking whether the same call is active. An old picker can change the controls or notice in a different meeting. Address this within 3B.1. Hosted media and full spoken approval remain open.
