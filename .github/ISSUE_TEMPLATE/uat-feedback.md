Focus your testing on service classes (e.g., Standard and VIP):

- Set up a route: In the operator/admin route form, create a route with at least two classes, different fares, and non-overlapping seat assignments. Try assigning a seat twice or leaving one unassigned; the form should reject it.
 Observation: Working well, only issue is that the route setup allows
Check search results: Before opening route details, confirm each route card shows its configured ticket classes and the fare for the searched journey.
Check seat selection: On web and mobile, confirm seats show their class, and that available seats reflect the travel date you choose. Before payment, the selected-ticket summary should clearly show each seat's ticket class and fare.
 
- Check booking prices: Select seats in different classes. Confirm the total uses each seat’s class fare and the booking is rejected if its seat/class mapping is invalid.
- Check tickets: After booking, confirm the class and fare appear on the booking confirmation and ticket details.
Check an intermediate-stop fare, if available: The current rule scales the class fare proportionally from the full-route fare for partial journeys.
- Try the transfer flow: The passenger can select a target class and seat. Higher-fare transfers are not fully complete—the additional-payment settlement flow remains unfinished. The current transfer screen also targets the same route.