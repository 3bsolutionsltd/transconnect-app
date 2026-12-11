# Payment Clarity, Reconciliation, and Booking Operations

**Status:** Phases 1–3 implementation is complete and locally validated. Staging database migration and acceptance validation remain before release.  
**Scope:** Passenger payment experience, order-level payment correctness, provider reconciliation, ticket trust, and booking support operations  
**Implementation sequencing:** Phases 1–3 are the planned delivery scope. Phase 4 is intentionally deferred until the first three phases are stable.

## Outcomes

1. Passengers can tell whether a booking is awaiting payment, being checked, paid and confirmed, failed, or expired—and what that means for their seats.
2. One booking order is paid as one complete amount. Retries never silently omit seats.
3. Provider-confirmed PesaPal payments are reconciled reliably, including delayed or duplicated IPNs.
4. Tickets carry enough official TransConnect and operator information to be verifiable and trusted.
5. Support staff can resolve payment and booking follow-up work through auditable tools rather than direct database changes.

## Current implementation anchors

- `BookingOrder.paymentStatus` and `Payment.status` already use `PENDING`, `COMPLETED`, `FAILED`, and `REFUNDED`.
- A booking order groups one or more seat bookings. `Payment` and `PaymentBookingOrder` associate payment records with orders.
- `Payment.metadata` is JSON and can retain provider references and reconciliation data without making the provider response authoritative.
- `BookingLedgerEntry` records auditable actions against a booking.
- `POST /api/payments/quote` calculates payment-method fees and configured other charges; `POST /api/payments/initiate` starts payment.
- PesaPal tracking and merchant references are stored in a reconciliation record; a leased scheduler, provider-identity/amount checks, bounded retries, and an admin review workflow are implemented and covered by focused tests.
- Customer communication settings already provide support contacts, ticket instructions, and pickup notes.
- Booking operations now have a current follow-up record per booking with owner, status, next action, due date, outcome, and ledger audit entries; the admin booking view exposes payment, overdue-hold, travel-approaching, reconciliation, and overdue-follow-up queues.
- Bookings persist the selected service-class fare and total. This plan does not introduce scheduled fare changes; future fare edits must not rewrite existing booking/payment snapshots.
- Admins can apply a reviewed bulk fare adjustment to active routes, an operator, or a route search. The operation supports fixed UGX or percentage changes, optional rounding, route selection in the preview, updates every service class while synchronizing the route's default fare, and records an audit batch. Existing booking fare snapshots are never rewritten.

Implementation anchors include:

- `transconnect-backend/prisma/schema.prisma`
- `transconnect-backend/src/routes/payments.ts`
- `transconnect-backend/src/services/pesapal.service.ts`
- `transconnect-backend/src/services/payment-reconciliation.service.ts`
- `transconnect-backend/src/routes/admin/payment-reconciliation.ts`
- `transconnect-admin/src/components/PaymentReconciliationManagement.tsx`
- `transconnect-backend/src/services/payment-fee.service.ts`
- `transconnect-backend/src/services/booking-order.service.ts`
- `transconnect-backend/src/routes/bookings.ts` operations queues and follow-up endpoints
- `transconnect-admin/src/components/MasterBookings.tsx` operations queues and follow-up editor
- `transconnect-admin/src/components/CustomerCommunicationSettings.tsx`
- `transconnect-admin/src/components/PaymentFeeSettings.tsx`
- `transconnect-web` booking, payment, and ticket screens
- `transconnect-mobile` booking, payment, booking-history, and ticket screens

## Architecture and invariants

### Order-level payment contract

- Every checkout has a single authoritative booking order and a server-calculated total.
- The quote, payment initiation, retry, receipt, and status responses identify the same full order and amount.
- Do not accept client-supplied payment totals as authoritative.
- Retry the whole unpaid order. If partial payments are ever introduced, represent them explicitly in the domain model and UI; do not make a partial amount appear to complete an order.
- Keep each booking's purchased fare snapshot unchanged if route or class fares are edited later.

### Payment and reservation states

Expose a stable order-level status contract to web and mobile clients. It should include:

- Payment/order status and display label.
- Amount due and currency.
- Payment method and provider reference where available.
- Whether seats are currently held and the hold deadline.
- Last provider reconciliation time and whether another check is pending.
- Available action, such as pay full order, retry full order, check status, or contact support.

Treat payment status and seat-reservation status as related but distinct. A `PENDING` payment does not imply a confirmed ticket. A ticket becomes confirmed only after verified provider success or an auditable authorized staff override.

Bookings now have an explicit `EXPIRED` status, and orders have an `ACTIVE`/`EXPIRED` reservation status with authoritative hold and expiry timestamps. Payment completion checks those states and deadlines before confirming seats; provider success after expiry is retained for manual review rather than restoring the reservation.

### PesaPal reconciliation

- Persist PesaPal's tracking ID, merchant reference, last check time, attempt count, and next retry time in payment metadata or a dedicated reconciliation model, based on the migration review.
- Match both the merchant reference and tracking ID when processing provider callbacks or reconciliation results. Reject mismatches and record them for review.
- Re-fetch status from PesaPal; never trust an IPN payload, customer screenshot, or client callback as proof of payment.
- Make status transitions idempotent. Repeated IPNs, retries, or admin refreshes must not create duplicate confirmations, tickets, or notifications.
- Retry pending transactions with backoff at approximately 2, 5, 15, and 30 minutes. Continue using a bounded policy through a defined review period; after 24 hours, stop automatic retries and mark the payment for manual review rather than declaring it failed.
- Treat provider reversal/refund statuses as explicit transitions with audit records; do not treat them as ordinary pending results.
- Add an admin action to refresh provider status and an auditable path to mark an unresolved payment or confirm after independent verification.

### Payment messaging and configuration

Use shared payment-state copy and a single configurable source of truth across checkout, redirect/processing, booking confirmation, ticket details, booking history, email, SMS, and cash instructions. Provide safe defaults, administrative preview, and validation; avoid divergent text hardcoded in each client.

Recommended unpaid-seat wording:

> Your seat is only confirmed after TransConnect receives successful payment confirmation. A pending booking does not guarantee travel. If payment is not completed before the displayed deadline, the booking may expire and the seat may be released.

Recommended cash wording:

> Cash or payment at the park does not mean the ticket is paid. Confirm payment with TransConnect or the operator before travelling. Do not travel expecting the seat to be available unless the booking shows Confirmed.

For cash-at-counter checkout, label the primary action **“Reserve Seat”** and show how long the hold lasts and when the seat may be released. For PesaPal and future instant-payment methods, label the payment action for the selected provider and explain that the seat is held while payment is completed; tell the passenger what to do next and make clear that the ticket is confirmed only after verified payment.

Online hold tiers are managed in Admin Settings and selected according to time until departure. Each hold ends no later than scheduled departure. The agreed cash-payment deadline is scheduled departure. A minute-based worker expires eligible unpaid orders together and records ledger entries; seat availability and payment completion also check deadlines directly. A provider-completed payment after expiry is flagged for manual review. The reconciliation queue and two-person confirmation workflow are implemented, pending database-backed concurrency and staging acceptance tests.

### Trust and support

Confirmed tickets should visibly show “Issued by TransConnect,” a unique booking reference, paid/confirmed state, payment reference where applicable, operator name and official contact, TransConnect support channels, QR instructions, pickup information, and operator verification instructions.

Operators need a lookup/scanner flow that distinguishes pending, confirmed, cancelled, and expired bookings, plus a short notice explaining how to verify TransConnect tickets and escalate disputes through official contacts.

### Operations and audit

Use the booking ledger for the action timeline: actor, action, note/outcome, timestamp, and relevant metadata. Add a current follow-up record for each booking that needs staff attention, with an assigned owner, next action, and due date; keep it separate from the append-only history so overdue work can be queried and sorted efficiently. Closing a follow-up must record the outcome and either schedule the next action or state why no further action is required.

Every manual payment override must record the actor, evidence/reference, timestamp, reason, previous state, and resulting state. Restrict it to Finance/Admin and require a second authorized approver; make the result visible in the audit history.

## Phase 1 — Payment clarity and correctness

### Work

1. **Audit and define the order/payment API contract**
   - Trace one-seat, multi-seat, return, cash, PesaPal, failure, cancellation, and retry paths.
   - Document the canonical order identifier, amount, fee quote, payment state, booking state, deadline fields, and available actions.
   - Identify legacy standalone bookings and define backward-compatible behavior.

2. **Guarantee complete-order totals and retries**
   - Ensure multi-seat and return checkouts quote and submit the full order amount.
   - Make retry select the complete unpaid order and display its full amount before provider redirect.
   - Ensure amount equality across quote, payment record, PesaPal request, payment result, and receipt.
   - Reject incomplete/partial order payment unless an explicit partial-payment workflow is approved.

3. **Standardize passenger payment status**
   - Implement the shared order-level status contract and consistent state panel on web and mobile.
   - Show a processing message, last-checked time, and explicit status-refresh action where useful.
   - Provide clear paid/confirmed, pending, failed, and expired states with correct next steps.
   - For cash-at-counter, use a “Reserve Seat” action and show the hold duration/release deadline.
   - For PesaPal and future instant-payment methods, explain that the seat is held during checkout and give the passenger a clear next step without implying that the ticket is already confirmed.
   - Web and mobile checkout now show these action labels and deadline/status guidance locally; staging acceptance remains outstanding.

4. **Define and implement hold/deadline behavior**
   - Admin-managed online hold tiers, scheduled-departure cash deadlines, persisted booking/order deadlines, explicit expiry states, and a minute-based expiry worker are implemented.
   - Payment completion and expiry use conditional transactional updates so an expired hold cannot be resurrected; confirmed bookings are excluded from expiry.
   - Finish focused race/expiry tests and verify behavior against a migrated database before treating this work item as accepted.

5. **Add PesaPal reconciliation and admin resolution**
   - Persist provider tracking identifiers and reconciliation scheduling information.
   - Implement an idempotent scheduled status check with bounded backoff and manual-review threshold.
   - Add authorized admin refresh, unresolved, and verified-confirmation actions with ledger audit records.
   - Match provider and merchant identifiers and surface mismatches for review.
   - The migration grants `payments.reconcile` to Admin; grant the same permission to the Finance dynamic role before enabling Finance reviewers.
   - Implementation is present in the backend schema/service/scheduler and Admin page; migration and focused workflow tests pass locally, with staging validation remaining.

6. **Validate the complete payment lifecycle**
   - Test multi-seat and return full-order amounts for cash and PesaPal.
   - Test abandoned/failed checkout retry, duplicate IPNs, delayed provider completion, reversal, and expiry.
   - Confirm no unpaid or partially paid order produces a confirmed ticket.
   - Run web/mobile acceptance tests against staging before rollout.

### Phase 1 acceptance criteria

- A three-seat order displays and submits the complete amount.
- Retry submits all unpaid seats in that order.
- The displayed amount matches the provider amount and payment record.
- A booking remains unconfirmed until the full order payment is verified.
- Cash is clearly shown as awaiting cash payment, not paid.
- Cash checkout says “Reserve Seat” and makes the release deadline clear before the passenger acts.
- Instant-payment checkout explains what the passenger must do next and distinguishes a held seat from a confirmed ticket.
- Delayed PesaPal completion is eventually reconciled or explicitly flagged for manual review.
- Repeated status checks and IPNs do not duplicate confirmation side effects.
- Deadline and seat-release behavior is explicit, testable, and configurable.
- Staff can resolve a pending payment through the admin UI with an audit trail.

## Phase 2 — Trust and support

### Work

1. **Complete ticket identity and verification details**
   - Show issuer, unique reference, verified payment state/reference, operator contact, support channels, pickup/arrival details, and QR/reference instructions.
   - Ensure pending tickets cannot look like paid tickets.

2. **Extend shared communication settings**
   - Add configurable payment-state and deadline messages to the existing customer communication settings.
   - Reuse the same templates in checkout, mobile, web, booking history, tickets, email, and SMS.
   - Configure and validate recipient addresses for booking and payment operations, including `bookings@transconnect.app` and `payments@transconnect.app`, without embedding credentials in source.

3. **Provide operator verification guidance**
   - Ensure operators can look up or scan a booking and see the authoritative state.
   - Add concise operator guidance: verify QR/reference in the operator portal, do not reject a confirmed TransConnect ticket solely because it was booked through TransConnect, and use official support channels for disputes.
   - Make official support contact information available on operator-facing screens and templates.

4. **Validate trust/support journeys**
   - Test confirmed, pending, cancelled, and expired tickets on web and mobile.
   - Verify operator lookup/scanner and support contact actions on staging.
   - Check rendered email/SMS content and delivery configuration.

### Phase 2 acceptance criteria

- Every confirmed ticket contains official TransConnect identity and the required verification/contact details.
- Operators can verify the booking state with a reference or QR.
- Payment and deadline wording is consistent across client, ticket, and notification surfaces.
- Support contacts and operational recipient addresses are configurable and verified.

## Phase 3 — Booking operations

### Work

1. **Add operational booking filters and work queues**
   - Pending payment, overdue, travel date approaching, abandoned checkout, and reconciliation required.
   - Show the order and all associated seats together.
   - Implemented: pending-payment, overdue-hold, travel-within-24-hours, abandoned-checkout (pending for 30+ minutes without an active payment), reconciliation-required, and overdue-follow-up queues are available in the operations booking view.

2. **Add auditable follow-up tools**
   - Show a per-booking action timeline, including the last actions taken, actor, time, and outcome.
   - Track the next course of action, an accountable support owner, and a due date for every booking requiring staff attention.
   - Surface overdue and due-soon follow-ups, with age and time-to-departure, so staff can prioritize unattended bookings.
   - Bulk-select compatible bookings/orders from the same operator/order.
   - Resend full-order payment links and templated customer follow-ups.
   - Assign or reassign work to a support agent; record notes and contact-attempt outcomes.
   - Capture outcomes such as contacted, link resent, cancellation requested, unreachable, and manually verified.
   - Implemented: one current follow-up per booking now stores owner, status, next action, due date, outcome, and writes each update or closure to the booking ledger.

3. **Automate expiry and reminders**
   - Expire eligible unpaid holds based on the approved deadline and release seats safely.
   - Detect abandoned checkouts and issue reminders within approved communication limits.
   - Make jobs idempotent and prevent reminders after payment, cancellation, or expiry.
   - Implemented: an email-only abandoned-checkout reminder worker runs every five minutes, sends once after 30 minutes, records delivery in the booking ledger, retries failed delivery hourly, and suppresses reminders after payment, cancellation, expiry, or departure.

4. **Add operational reporting**
   - Report unresolved provider payments, reconciliation aging, abandoned checkout, overdue holds, and expiry outcomes.
   - Make lists actionable and traceable to booking/order audit history.

5. **Validate operations and automation**
   - Test concurrent expiry/payment completion, duplicate job execution, bulk actions, authorization, and audit history.
   - Confirm no confirmed booking is expired and no expired booking is offered as available for travel.
   - Implemented and locally validated: bulk follow-up actions, abandoned-checkout reminders, and operational reporting. The web portal staging build and source type-check pass; its separate lint command reports legacy lint debt. Staging validation remains open.

### Phase 3 acceptance criteria

- Staff can find and act on each defined payment/booking queue without database access.
- Payment-link resend always covers the complete eligible order.
- Every booking requiring staff attention has a visible action history and a next action, owner, and due date; closed follow-ups have a recorded outcome.
- Overdue and due-soon follow-ups are easy to find and prioritize.
- Notes, assignments, and contact outcomes are auditable.
- Expiry/reminders follow the approved policy and are safe under retries and concurrency.
- Reporting identifies unresolved payments and abandoned bookings with enough information to act.

## Phase 4 — Virtual assistant (deferred)

After Phases 1–3 are accepted, create a virtual assistant grounded only in approved support content:

- Payment status meanings and how to check/retry payment.
- Whether a ticket is confirmed.
- Pickup instructions, cancellation rules, and official support contacts.

The assistant must not confirm payments, promise seats, approve refunds, or override booking/payment states. Any account-specific response must retrieve authoritative server-side status and clearly distinguish retrieved facts from general guidance.

## Success measures

- 100% of multi-seat checkout attempts submit the complete order amount.
- No confirmed ticket is issued for an unpaid order.
- At least 95% of provider-completed PesaPal payments reconcile automatically.
- Every confirmed ticket contains official support and operator-verification details.
- Staff can resolve a pending payment without direct database access.
- Passengers can retry all eligible unpaid seats in one action.
- Unpaid seats are released according to the approved, documented deadline.
- Every staff-owned booking follow-up has an owner, next action, and due date, and overdue follow-ups are visible to the team.

## Decisions recorded

1. Online seat-hold tiers are configurable in Admin by time until departure; the current suggested defaults are 5 minutes within 2 hours, 15 minutes within 24 hours, and 30 minutes otherwise.
2. Cash-payment deadline is scheduled departure.
3. Expiry is represented explicitly on bookings and orders; a confirmed booking is never expired by the worker.
4. Staff payment confirmation is restricted to Finance/Admin and requires two-person approval. The workflow, evidence capture, audit trail, and PesaPal manual-review queue are implemented; migration-backed and staging validation remain open.
5. Which support provider and channel are approved for automated follow-ups? WhatsApp automation is a separate provider integration decision.
6. Are `bookings@transconnect.app` and `payments@transconnect.app` active, monitored mailboxes, and what notifications should each receive?
7. Is partial payment explicitly out of scope for the first release? The recommended default is no partial payment.

## Out of scope for Phases 1–3

- Automated fare recommendations or scheduled fare version management. Existing fare snapshots must remain immutable for prior bookings; fare-management design should be planned separately.
- The virtual assistant, until Phase 4.
- Provider-specific secrets or credentials in the client or repository.
