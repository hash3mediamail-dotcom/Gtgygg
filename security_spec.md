# Hash3 Media — Firestore Security Specification (Phase 0)

## Data Invariants
1. Public user profiles (`/users/{userId}`) contain zero PII (`email`, `phone`, `role`, balances, or payout info).
2. Private account fields (`/users/{userId}/private/info`) are readable only by `request.auth.uid == userId` or a verified admin.
3. Users cannot self-assign `role: "admin"` or `verificationStatus: "verified"` on create or update.
4. Every post author must match `request.auth.uid`; followers-only posts (`visibility: "followers"`) are readable only by the author, verified followers in `/users/{authorId}/followers/{uid}`, or admins.
5. External pasted URLs are rejected for post media; only valid app-hosted paths or empty strings are accepted.
6. All `createdAt` / `updatedAt` timestamps must equal `request.time`.
7. All document IDs match `^[a-zA-Z0-9_\-]+$` and are `<= 128` chars.
8. Every write requires `request.auth.token.email_verified == true`.
9. Reports are immutable after reaching terminal status `resolved` (unless admin).
10. Direct messages in `/conversations/{conversationId}/messages/{messageId}` require the caller to be a participant (`senderId` or `receiverId` matching `request.auth.uid`).

## Dirty Dozen Adversarial Payloads (Expected: PERMISSION_DENIED)
1. **Self-Admin Escalation**: Creating `/users/u1/private/info` with `{ "role": "admin" }` as a regular user.
2. **Shadow Field Injection**: Creating `/users/u1` with extra ghost field `{ "isVerified": true, "secretFlag": true }`.
3. **Spoofed Post Author**: Creating `/posts/p1` with `{ "authorId": "someone_else" }`.
4. **Unverified Admin Email**: Reading `/users/u2/private/info` with `email: "kecoruzejeb66@gmail.com"` and `email_verified: false`.
5. **PII Scrape**: Non-owner reading `/users/victim/private/info`.
6. **Private Post Leak**: Non-follower listing/reading `/posts/p_priv` where `visibility == "followers"`.
7. **ID Poisoning**: Creating `/posts/` with a 500-char ID or invalid characters (`../evil`).
8. **Timestamp Forgery**: Creating `/posts/p1` with a client-supplied past timestamp instead of `request.time`.
9. **Immutable Owner Rewrite**: Updating `/groups/g1` to change `ownerId` from `u1` to `u2`.
10. **Terminal Report Reopen**: Updating a `resolved` report as a regular user.
11. **Value Poisoning**: Updating `/posts/p1` caption with a 50,000-character string or non-string boolean.
12. **Blanket Message Scrape**: Listing `/conversations/a_b/messages` as user `c` who is neither `a` nor `b`.
