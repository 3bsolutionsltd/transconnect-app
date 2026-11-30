# Route Service Classes and Class-Based Pricing Plan

**Status:** In progress - usability and pricing validation required

**Scope:** Route/trip-level classes and multiple priced classes within a trip

## Purpose

Support service classes such as Standard and VIP throughout route discovery, seat selection, booking, payment, and transfer workflows.

The current `Route.serviceClass` field is a free-text label with a `Standard` default. It describes one class for a route; it does not represent multiple classes on the same trip, assign seats or sections to classes, or define class-specific fares. This existing field is a starting point, not the complete feature.

## Confirmed Requirements

1. A route or trip can have a default service-class label.
2. A single trip can offer multiple classes, such as Standard and VIP.
3. Seats or seat sections are associated with a class, and each class can have its own fare.
4. Search and booking screens show the available classes, their remaining seats, and their fares.
5. The backend validates class availability and calculates the authoritative fare. Client-provided class or price values must not be trusted.
6. A booking records the selected class and the fare paid so later route, class, or fare changes do not rewrite its history.
7. Transfers preserve the class when a passenger changes to a seat in the same class. A transfer to another class must calculate the fare difference and follow the existing approval/payment/refund rules.
8. Existing routes and bookings continue to work. Existing route labels such as `Standard` must have a defined backward-compatible representation in the new model.

## Implementation Plan

### 1. Confirm the class catalogue and fare rules

- Class names are operator-defined, with `Standard` retained as the legacy default.
- Operators configure a fixed full-route fare per class and assign individual seat numbers; section-based assignment is deferred.
- Operators own the route's base fare and each class's full-route fare. The application does not currently estimate or recommend fares.
- For an intermediate-stop journey, the backend currently derives a class fare proportionally: `round(segment fare × class full-route fare ÷ route base fare)`. For example, a 12,000 UGX base segment on a 30,000 UGX route scales to 18,000 UGX for a class whose full-route fare is 45,000 UGX.
- This proportional rule is an implementation default, not a validated pricing policy. Confirm with operators whether they want proportional segment fares or explicitly configured fares for each segment/class before treating calculated prices as final.
- The backend revalidates the seat-to-class assignment and current availability at booking time.
- For transfers, passengers select an available target seat from the chosen class; the backend revalidates it when the request is submitted and approved.

### 2. Extend the data model and API

- Represent the classes offered by a route/trip, their fares, and their seat/section inventory.
- Persist the selected class and fare snapshot on each booking.
- Validate seat-to-class membership, remaining capacity, and fare server-side during booking.
- Provide operator configuration and customer search/availability data without trusting client-supplied prices.
- Migrate existing routes and preserve existing bookings without changing their paid amounts.

### 3. Update operator and passenger experiences

- Let operators configure classes, class fares, and seat/section assignments.
- **Usability feedback (Nov 26, 2026):** The service-class editor was too small and cramped in the route form. The current editor stacks each class's fields with larger inputs and clarifies operator-entered fares; verify it in the actual route modal at mobile and desktop widths.
- Show class labels, prices, and availability in web and mobile route search and seat selection.
- Clearly show the selected class and fare in booking confirmation and ticket details.
- The web stop selector now loads configured route stops and authoritative segment prices only; it no longer invents stops or a fallback fare when the API fails.
- Route fare ownership is explicit in the operator forms: operators enter the base/default full-route fare, per-leg base fares, and each additional class's full-route fare. The configured per-leg fares should total the base route fare. Other classes' intermediate fares currently use `round(segment fare × class full-route fare ÷ route base fare)`.

### 4. Integrate transfers and payments

- Preserve the selected class for same-class seat transfers.
- Calculate and display a fare difference for cross-class transfers.
- Ensure approval, additional payment, refund, cancellation, and notifications remain consistent with transfer rules.
- **Blocking test feedback (Nov 26, 2026):** The passenger reported that ticket transfer did not respond. The web action now opens a direct link only for confirmed, future bookings; the mobile card no longer wraps the transfer action in a competing parent touch target. Transfer service-class snapshot columns are now applied through a forward migration. Verify request submission, feedback, and history on both clients. Manager resolution and positive-price-difference settlement still need end-to-end verification; do not mark transfers complete until the full request-to-resolution flow works.

## Acceptance Criteria

- An operator can configure at least two classes with different fares on one trip and assign seats or sections to each.
- A passenger can find and book an available seat in a chosen class on both web and mobile.
- The backend rejects a booking when its selected seat is not in the selected class, the class is sold out, or the submitted fare is stale or altered.
- The class editor remains readable and usable at mobile widths and in the route form's available viewport.
- Fare presentation makes clear which full-route amounts are operator-entered and which intermediate-stop amounts are calculated, using a pricing rule operators have validated.
- The booking and ticket retain the purchased class and fare snapshot.
- A passenger can submit a transfer from both supported clients and see its status; same-class and cross-class cases produce the correct class and fare outcome through final approval/payment/refund.
- Existing Standard-class routes and existing bookings remain usable after migration.

## Focused Validation

- Unit and integration tests for class/seat assignment, availability, authoritative fare calculation, and booking persistence.
- API tests for stale prices, sold-out classes, and mismatched seat/class submissions.
- Web and mobile tests for class selection, fare display, and booking confirmation.
- Transfer tests for same-class changes and cross-class price differences.
- Migration verification using existing routes and bookings.

## Open Decisions

- Confirm with operators whether intermediate-stop fares should remain proportional or be configured per segment and class.
- Decide whether to support configurable seat sections in addition to the current individual seat assignments.
- Whether any classes have distinct amenities or restrictions that should be displayed to passengers.
