# V2-3B.2 durable transcript review

Accepted the scoped Postgres implementation through 062438e. The earlier two-stage run recorded 7 and 34 passing checks for restart, ordered speech, retries, same-room bystander isolation, membership revocation, approval, deletion and search. The focused run after the token change recorded 13 passing checks. The token route does not bind participants. Explicit call admission grants access, including for listen-only participants. A token-only user saw no captions and received 404 for meeting history.

The SDK warned that automatic reconnect was unavailable during initial startup. The verifier explicitly reconnected with the existing session and stored the next final. The warning was moved inside the JSON artifact without changing any check. This does not establish automatic reconnect in the browser.

Keep participant and current workspace membership checks for live meeting records and proposal evidence. Retain existing record audit history without transcript text. The tests used controlled media, synthetic speech, development authentication and fixture extraction. Call admission is an application event, not independent verification by a media provider. Hosted media and live model quality remain unverified. The full disposable server suite still had two Auth setup failures. This review used saved results and code inspection.

Stop before 3B.3. Its remaining scope is to wait briefly for pending final captions, handle concurrent end requests and retries, and route incomplete meetings to explicit review without duplicate proposals.
