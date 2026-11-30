---
description: "Consolidate and validate TransConnect mobile work for a major Android/iOS release, including branch and worktree inventory, staging acceptance, and production demo-credential safeguards."
name: "Prepare Major TransConnect Mobile Release"
argument-hint: "Describe the next mobile release goals or candidate changes to include"
agent: "agent"
---

Prepare a consolidated TransConnect Expo mobile release from approved work:

${input:change:Describe release goals or known changes to include}

Follow the reusable workflow in
[`transconnect-mobile-release`](../skills/transconnect-mobile-release/SKILL.md)
and consult [`MOBILE_APP_DEPLOYMENT_APRIL2026.md`](../../MOBILE_APP_DEPLOYMENT_APRIL2026.md)
for the original build and store setup.

Before editing, inventory mobile changes across the current worktree, Git
branches and history, registered worktrees, and stashes. Report each candidate
as current/uncommitted, committed on another branch, stashed, already in the
current history, or design/plan-only. Include backend changes the mobile app
depends on. Do not merge, cherry-pick, pop, or apply changes from another
branch, worktree, or stash without the user's approval. Do not treat design
mockups or generated Expo output as implemented features. Preserve unrelated
worktree changes.

Review the inventory with the user and confirm which outstanding candidates
belong in this release before consolidating. Then trace every approved change
through affected mobile screens, services, API calls, and notifications so
pending and confirmed booking/payment states remain distinct.

Validate locally before staging. Use `npx expo start --clear` to run the app and
`npx expo export --platform web` as a bundle check; run existing tests and lint
only if the repository has working test/configuration support. Confirm
`eas.json` staging resolves `EXPO_PUBLIC_API_URL` to staging, not production.

Do not build or submit a production release until local and staging validation
are confirmed. Immediately before the production build, remove demo login
credentials and demo authentication fallbacks from the production mobile
bundle, then repeat relevant checks. Never alter existing production bookings
or payment records without explicit authorization. Do not assume OTA updates
are available unless `expo-updates` is configured in the app.

Report the approved release scope and excluded candidates, source refs and
worktrees used, files changed, exact validation commands/results, checks
blocked by repository setup, and whether any EAS build or store submission
was actually started.
