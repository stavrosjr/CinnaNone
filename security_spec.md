# CinnaNone Security Specification

## 1. Data Invariants
1. Every document under `/users/{userId}` and its subcollections (`profiles`, `customTriggers`, `scans`, `shoppingList`, `restockList`, `recipes`, `joinedFamilyLists`) belongs strictly to the authenticated, email-verified user (`request.auth.uid == userId` and `request.auth.token.email_verified == true`).
2. Every document stores an immutable `userId` field that must match both the path `userId` and `request.auth.uid`.
3. `createdAt` (or `savedAt` on `recipes`, `joinedAt` on `joinedFamilyLists` / `members`) is immutable after creation and must equal `request.time` on creation.
4. `updatedAt` (and `scannedAt` on scan updates) must equal `request.time` on every write.
5. All document IDs (`userId`, `profileId`, `triggerId`, `scanId`, `itemId`, `recipeId`, `listId`, `inviteCode`, `memberUid`) must match `^[a-zA-Z0-9_\-]+$` and be at most 128 characters.
6. All strings and arrays enforce strict upper bounds to prevent payload bloat or resource exhaustion (including `priceHistory` capped at 25 typed snapshot maps, `RestockItem.storeQuotes` and `FamilyListItem.priceQuotes` capped at 10 typed quote maps and `quantityCount` bounded `1..99`, optional `nutrition` maps with strict `0..10000` numeric bounds and `servingSize` <= 60 chars, optional `customProductType` restricted to the 14 canonical `PRODUCT_TYPES` enum values, optional `isUserUpdated` boolean, and `SavedRecipe` bounded to 35 typed ingredients and 30 steps).
7. No PII (`email`, `phone`, `address`) is stored in Firestore documents.
8. Family Lists (`/familyLists/{listId}`) enforce a Master Gate via `/familyLists/{listId}/members/{memberUid}` and capability-token invites under `/familyLists/{listId}/invites/{inviteCode}` (`list` restricted to `ownerUid`, `get` requires knowing the random `inviteCode`). Only `ownerUid` or `addedByUid` can list/read/mutate `FamilyListItem` documents, and `allow list` never invokes `get()` or `exists()`.
9. RememberThings Households (`/families/{familyId}`) restrict `get` and updates to authenticated members (`uid in memberUids` or `ownerUid == uid` or `createdBy == uid`), allow invite-code queries only with `limit <= 3` on docs carrying a valid invite/join code, and permit non-members to update ONLY `memberUids` (append-only self-addition), `members`, and `updatedAt` when joining. Optional `taggedMembers` (max 20) and `forMemberId`/`forMemberName` fields on recipes and shopping items are length-bounded.

## 2. Adversarial Test Payloads ("Dirty Dozen")
1. Unauthenticated read/write to `/users/uid1/scans/5410126116953`, `/users/uid1/shoppingList/item_1`, `/users/uid1/restockList/restock_1`, or `/familyLists/fam_1` -> `PERMISSION_DENIED`.
2. Cross-user read or list on `/users/uid2/scans`, `/users/uid2/shoppingList`, `/users/uid2/restockList`, or `/familyLists/fam_1/items` while signed in as `uid1` (not owner or `addedByUid`) -> `PERMISSION_DENIED`.
3. Unverified email write (`email_verified: false`) -> `PERMISSION_DENIED`.
4. Identity spoofing on create: writing `userId: "uid2"` inside `/users/uid1/shoppingList/item_1`, or `addedByUid: "uid2"` inside `/familyLists/fam_1/items/i1` -> `PERMISSION_DENIED`.
5. Shadow/ghost field injection: adding `isAdmin: true` to a `DietaryProfile`, `ShoppingListItem`, `RestockItem`, `FamilyList`, `FamilyMember`, `FamilyListItem`, `priceHistory[0]`, `storeQuotes[0]`, or `ScannedProductRecord.nutrition.per100` -> `PERMISSION_DENIED` (`hasOnly` rejection).
6. Oversized ID injection: document ID > 128 chars or containing spaces/slashes -> `PERMISSION_DENIED` (`isValidId` rejection).
7. Oversized `ingredientsText` (> 6000 chars), invalid `quantityCount` (`< 1` or `> 99`) on `RestockItem`, or negative/excessive `bestPrice`/`offerPrice`/`lowestPriceSeen`/`loyaltyPrice` on `ShoppingListItem` or `RestockItem` -> `PERMISSION_DENIED`.
8. Unbounded array injection: `enabledPresetIds` with > 25 items, `priceHistory` with > 25 items, or `RestockItem.storeQuotes` / `FamilyListItem.priceQuotes` with > 10 items -> `PERMISSION_DENIED`.
9. Invalid element in `enabledPresetIds` (non-string) or `priceHistory` / `storeQuotes` (non-map or negative price) -> `PERMISSION_DENIED`.
10. Client-forged timestamp (`updatedAt` != `request.time`) -> `PERMISSION_DENIED`.
11. Mutating immutable `userId`, `itemId`, `ownerUid`, `addedByUid`, or `createdAt` during update -> `PERMISSION_DENIED`.
12. Joining `/familyLists/fam_1/members/uid2` with a forged `inviteCode` or `role: "owner"`, or writing `/familyLists/fam_1/items` after member removal -> `PERMISSION_DENIED`.
