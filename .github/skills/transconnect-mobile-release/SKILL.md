---
name: transconnect-mobile-release
description: "Build, locally test, and release the TransConnect Expo mobile app. Use when updating mobile app code, preparing Android or iOS EAS builds, validating staging builds, submitting store releases, or removing demo credentials before production."
argument-hint: "Describe the mobile changes and target (local, staging, or production)"
---

# TransConnect Mobile Release

Use this workflow for changes to `transconnect-mobile`. The deployment guide at
[`MOBILE_APP_DEPLOYMENT_APRIL2026.md`](../../../MOBILE_APP_DEPLOYMENT_APRIL2026.md)
is the reference for the historical setup and store steps; apply the current
repository configuration and safety checks below where it differs.

## Release rules

- Inspect `git status` and the relevant diffs first. Preserve unrelated local
  changes; do not reset, discard, or stage unrelated files.
- For a consolidated/major app release, inventory mobile work across the
  repository graph before changing release code: current worktree diffs,
  reachable branches and commits, other registered worktrees, and stashes.
  Treat branches, worktrees, and stashes as read-only candidates; never merge,
  cherry-pick, pop, or apply them without the user's approval.
- Distinguish implemented code from design concepts, planning documents, and
  generated Expo/prebuild output. Do not include generated artifacts or
  unimplemented mockups as release features.
- Prepare a release-scope inventory with each candidate's source/ref, status
  (current, committed elsewhere, stashed, or plan-only), backend dependency,
  and validation needed. Confirm ambiguous or cross-branch work with the user
  before consolidating it.
- Never make a production build or submit it before local validation succeeds.
- Do not use production data or credentials for local/staging validation.
- Do not commit service-account files, signing keys, tokens, or passwords.
- Remove demo login accounts and authentication fallbacks from the mobile
  production bundle only after local behavior has been confirmed and before
  creating a production build.
- Do not use `eas update` as an assumed OTA path. This app does not currently
  include/configure `expo-updates`; existing installations need a store binary
  for native/app-source changes.

## Setup

Run commands from `C:\Users\DELL\mobility-app\transconnect-mobile`:

```powershell
npm ci
npm install --global eas-cli
eas login
eas whoami
```

`npm ci` is needed when dependencies have changed or are not installed. Check
the existing EAS project ID in `app.json` before running `eas init`; do not
reinitialize an already linked project.

The app resolves its API URL in this order:

1. `EXPO_PUBLIC_API_URL`
2. `expo.extra.apiUrl` in `app.json`
3. The production API fallback in `src/services/api.ts`

The EAS `staging` profile must set `EXPO_PUBLIC_API_URL` to the staging API.
Verify this before building so a missing variable cannot silently direct
staging testing to production. Keep production API configuration in the
production profile/app config and never put secrets in public Expo variables.

## Update and validate the app

1. Complete and review the release-scope inventory when the request is for a
   major/consolidated release. Do not infer that a committed change was already
   published to the app stores; verify the app build/release history where
   available.
2. Trace each approved behavior change through the affected mobile screens,
   services, API calls, and notifications. For booking/payment changes verify
   both cash and online-payment paths; keep pending status distinct from
   confirmed/paid. Verify any backend/API changes against the target
   environment before depending on them in the client.
3. For a store binary, increment `expo.version`, Android `versionCode`, and iOS
   `buildNumber` in `app.json`. Do not change native build identifiers for a
   JavaScript-only local test.
4. Run mobile checks:

   ```powershell
   npm test -- --runInBand
   npm run lint
   npx expo config --type public
   ```

   Resolve failures caused by the changes. Report existing unrelated failures
   separately rather than suppressing or weakening checks.
5. Start the app and test on a device or simulator:

   ```powershell
   npx expo start --clear
   ```

   Check the changed flow end to end. For booking/payment changes, verify that
   cash says “Booking Received” and remains pending until operator
   confirmation, pending tickets show “Amount Due,” and successful online
   payment retains confirmed/paid wording.
6. For a store binary, run `npx expo-doctor` when available and address relevant
   native compatibility issues before proceeding.

## Staging build and acceptance

After local validation passes, create an internal build with the staging
profile, then install it on a test device and confirm the build is using the
staging API:

```powershell
eas build --platform android --profile staging
eas build --platform ios --profile staging
eas build:list
```

Build only the platform(s) in scope. The staging profile is internal
distribution; verify the installed app's API target and exercise the affected
flows against staging. Do not continue to production while a critical flow is
unverified.

## Production gate and store release

Only after local and staging acceptance:

1. Remove demo users/passwords and demo authentication fallbacks from
   `src/contexts/AuthContext.tsx`, including any demo credentials documented
   for the production app. Keep test fixtures out of the production client.
2. Search the mobile source/configuration for demo credentials and confirm
   production login cannot authenticate using a local/mock account. Re-run
   tests, lint, config validation, and local smoke tests after removal.
3. Confirm `app.json` resolves to `https://api.transconnect.app/api`, version
   and native build numbers are unique, and production signing/submission
   credentials are configured securely outside source control.
4. Build production binaries and review the EAS build results:

   ```powershell
   eas build --platform android --profile production
   eas build --platform ios --profile production
   eas build:list
   ```

5. Submit only after the production binaries and release notes have been
   reviewed and the user has authorized store submission:

   ```powershell
   eas submit --platform android --profile production
   eas submit --platform ios --profile production
   ```

   Submit only the approved platform(s). Confirm the corresponding Play
   Console/App Store Connect release status and monitor crashes and booking
   flows after release.

## Chat-specific mobile behavior

For the cash-booking/payment-status work, preserve and verify these client
behaviors:

- Cash selection sends a local “Booking Received - Payment Pending”
  notification, not a paid/confirmed message.
- Pending reservations are labeled as booking details and show “Amount Due”;
  only confirmed/completed bookings may show “Amount Paid.”
- Online payment success continues to display confirmed/paid wording.
- The backend fare cap fixes the saved booking amount for new bookings. Do not
  rewrite an existing booking or payment record as part of a mobile release
  without explicit approval.

## Current consolidation candidates (re-verify before each release)

The repository has previously contained the following candidates. This is a
discovery aid, not approval to include them:

- Pending booking behavior: mobile cash reservations say “Booking Received,”
  payment-pending bookings show “Amount Due,” and PesaPal callback handling
  checks the backend payment status before presenting a confirmed ticket.
- Fare consistency: backend stop fares are capped by the route's full fare in
  a separate follow-up worktree; coordinate app and API acceptance/deployment.
- Phone OTP channel selection: current local edits add SMS/WhatsApp selection;
  verify the server supports the selected channel before shipping it.
- Booking cancellation, fresh route-detail fetching, related booking service
  helpers, and React Query v5 fixes were committed on the separate
  `feature/mobile-design-concepts-ignore` branch (`64201bd`); review and
  explicitly approve/port if still needed.
- OTP navigation and route-response normalization fixes exist in current
  history; check whether they are in the release baseline rather than
  reimplementing them.
- Mobile design mockups, roadmap/planning documents, and `.expo-prebuild-check`
  output are not automatically app features. Exclude generated output and
  implement design work only after explicit scope approval.
