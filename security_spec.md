# JANASETU AI Security Rules Specification

## Data Invariants
1. Every complaint document at `/complaints/{complaintCode}` has a document ID strictly matching `^JSA-[0-9]{4}-[A-Z0-9]{6}$` and its `complaintCode` field.
2. Only authenticated, email-verified users (`request.auth.token.email_verified == true`) can create complaints, and `citizenUid` must match `request.auth.uid`.
3. Every complaint creation must atomically write its non-PII mirror at `/publicTracking/{complaintCode}` (`existsAfter`).
4. `publicTracking` exposes only non-PII status metadata on single-document `get`; `list` is denied to prevent enumeration.
5. `complaints` `list` is strictly restricted to admins or documents where `resource.data.citizenUid == request.auth.uid`.
6. Once a complaint reaches `Issue Resolved`, updates are locked unless performed by an admin (`isAdmin()`).
7. Status history events at `/complaints/{complaintCode}/history/{eventId}` are append-only (`update` and `delete` denied).
8. `admins/{uid}` is strictly read-by-self only and never client-writable.
9. `notifications/{notificationId}` is strictly readable/updatable only by `resource.data.userId == request.auth.uid`.
10. All `createdAt` and `updatedAt` timestamps must strictly equal `request.time`.

## Dirty Dozen Adversarial Payloads (Must Return PERMISSION_DENIED)
1. **Identity Spoofing**: Citizen A creates a complaint with `citizenUid: "citizen_b_uid"`.
2. **Email Spoofing**: Unverified user (`email_verified: false`) attempts admin email match `26l31a43f1@gmail.com`.
3. **Shadow Field Injection**: Create complaint payload adds ghost field `isVerified: true` or `role: "admin"`.
4. **Orphaned Complaint**: Create `/complaints/JSA-2026-AB12CD` without atomically creating `/publicTracking/JSA-2026-AB12CD`.
5. **Client Timestamp Forgery**: Create complaint with forged past `createdAt` instead of `request.time`.
6. **ID Poisoning**: Create complaint at `/complaints/../../invalid_long_id_string`.
7. **Unauthorized Enumeration**: Non-admin runs `list` on `/complaints` without `where('citizenUid', '==', uid)`.
8. **Public Enumeration**: Any user attempts `list` on `/publicTracking`.
9. **Value Poisoning**: Update `evidenceUrl` to `"javascript:alert(1)"` or a 10KB string.
10. **Non-Admin Status Jump**: Citizen attempts to update complaint `status` to `"Issue Resolved"`.
11. **Terminal State Mutation**: Non-admin attempts to modify an `"Issue Resolved"` complaint.
12. **Self-Privilege Escalation**: Authenticated user creates `/admins/{theirUid}` with `{ role: "admin" }`.
