Focus your testing on service classes (e.g., Standard and VIP):

- Set up a route: In the operator/admin route form, create a route with at least two classes, different fares, and non-overlapping seat assignments. Try assigning a seat twice or leaving one unassigned; the form should reject it.
 Observation: Working well
Check search results: Before opening route details, confirm each route card shows its configured ticket classes and the fare for the searched journey.
Check seat selection: On web and mobile, confirm seats show their class, and that available seats reflect the travel date you choose. Before payment, the selected-ticket summary should clearly show each seat's ticket class and fare.
 
- Check booking prices: Select seats in different classes. Confirm the total uses each seat’s class fare and the booking is rejected if its seat/class mapping is invalid.
- Check tickets: After booking, confirm the class and fare appear on the booking confirmation and ticket details.
Check an intermediate-stop fare, if available: The current rule scales the class fare proportionally from the full-route fare for partial journeys.
- Try the transfer flow: The passenger can select a target class and seat. Higher-fare transfers are not fully complete—the additional-payment settlement flow remains unfinished. The current transfer screen also targets the same route.

# New Issues
- When one books multiple seats, the checkout only picks the price for one for payment. This is happening in both Web and Mobile
- When one doesn't complete payments for bulk or multiple seats (due to above), when they return to bookings, they can't pay for all at once. they have to pay one by one. We need to polish this so that its seamless and easy to use for the paassengers.
- We need a way of initating payments from within the system for the team incase passengers are finding chaallenges with payments
- Lets add a virtual assistant to help with issues, queries etc
- Lets also add a clear way to reach support from the app and when. Right now its hard to do that. Also let the tickets have a clear way for passengers to contact help or support
- CC all bookings to bookings@transconnect.app and all payments to payments@transconnect.app ontop of the various users receiving them
- We need clear instructions on the tickets regardings bookings, pickups etc. Lets look at the relevant information that is required
- Can we have a configuratble setup for some of these e.g support contacts and information, adding or editing instructions and relevant information to the users

# Return Roues Issues
- Testing in web, its quite easy to miss the return date. Since its new, lets make it hard to miss
- When one selects a return trip but has the system dosn't have a return route, the workflow stops there. What's the best workflow to implement here?

# Some Observations that need discussion and a solution
- Sometimes PesaPAl payments still shows pending when they were paid. How can we resolve that?
- WE need more improvements on managing bookings. There are lots of gaps for instance closing old bookings, taking more action say, a passenger started booking but he didn't finish. Want to be able to do more inside there. Can we look at the options e.g whatsap them, follow-up etc
- We also have a scenarior where people book and pay and then call operators before we get in touch with them and sometimes depending on who they call, the operators can tell them we're fraud. How can we mitigate that?
- We need to elaborate to the individuals because sometimes people make payments and don't pay and go to park expecting their seats to be available for payments when the operators are not aware.