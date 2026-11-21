# CinnaNone Security Specification

## 1. Data Invariants
1. Every document under `/users/{userId}` and its subcollections (`profiles`, `customTriggers`, `scans`) belongs strictly to the authenticated, email-verified user (`request.auth.uid == userId` and `request.auth.token.email_verified == true`).
2. Every document stores an immutable `userId` field that must match both the path `userId` and `request.auth.uid`.
3. `createdAt` (where present) is immutable after creation and must equal `request.time` on creation.
4. `updatedAt` (and `scannedAt` on scan updates) must equal `request.time` on every write.
5. All document IDs (`userId`, `profileId`, `triggerId`, `scanId`) must match `^[a-zA-Z0-9_\-]+$` and be at most 128 characters.
6. All strings and arrays enforce strict upper bounds to prevent payload bloat or resource exhaustion.
7. No PII (`email`, `phone`, `address`) is stored in Firestore documents.

## 2. Adversarial Test Payloads ("Dirty Dozen")
1. Unauthenticated read/write to `/users/uid1/scans/5410126116953` -> `PERMISSION_DENIED`.
2. Cross-user read or list on `/users/uid2/scans` while signed in as `uid1` -> `PERMISSION_DENIED`.
3. Unverified email write (`email_verified: false`) -> `PERMISSION_DENIED`.
4. Identity spoofing on create: writing `userId: "uid2"` inside `/users/uid1/scans/5410126116953` -> `PERMISSION_DENIED`.
5. Shadow/ghost field injection: adding `isAdmin: true` to a `DietaryProfile` -> `PERMISSION_DENIED` (`hasOnly` rejection).
6. Oversized ID injection: document ID > 128 chars or containing spaces/slashes -> `PERMISSION_DENIED` (`isValidId` rejection).
7. Oversized `ingredientsText` (> 6000 chars) on `ScannedProductRecord` -> `PERMISSION_DENIED`.
8. Unbounded array injection: `enabledPresetIds` with > 25 items -> `PERMISSION_DENIED`.
9. Non-string element in `enabledPresetIds` -> `PERMISSION_DENIED`.
10. Client-forged timestamp (`updatedAt` != `request.time`) -> `PERMISSION_DENIED`.
11. Mutating immutable `userId` or `createdAt` during update -> `PERMISSION_DENIED`.
12. Listing top-level `/users` collection -> `PERMISSION_DENIED`.
