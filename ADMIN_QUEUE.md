# Admin outage controls

Apply `app/supabase/migrations/admin_queue_controls.sql` after `guest_queue.sql`
and before deploying the updated app. No additional environment variables are
required. Staff and admins both sign in at `/staff/login`; an active `staff`
row with `role = 'admin'` enables the admin controls.

## Run the queue during a power interruption

1. Open `/staff` on a connected phone or computer. Use **Notify Users** to
   preview and publish a message for one office or all offices. Publishing
   replaces the active notice for that audience.
2. If needed, select the affected office and choose **Pause new tickets**.
   Existing tickets remain readable and staff can still serve them.
3. Open your window on the connected device. If another account owns it,
   use **Take over** on its window card. The active ticket stays assigned to
   that window; the former owner can no longer act on it. An account must
   release any other window it holds before taking over.
4. Continue with **Call Next**, **Done**, or **Skip**. These actions update
   Supabase directly. When power returns, the office computer loads the same
   queue. Once the window is idle, the admin can release it for staff to claim.
5. Choose **Clear notice** and **Resume new tickets** separately when ready.

Connected users with the app open see notices on their relevant screens.
Office notices apply to the selected office or tickets for that office;
all-office notices show throughout the public app. Notices do not send push
alerts to closed pages. Use staff announcements or paper fallback if no
connected device is available. Do not put names or student IDs in notices.

## Verify on a test database

After applying migrations, run:

```sh
psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -f app/supabase/tests/admin_queue_controls.sql
```

For a pilot drill, turn off a counter computer while it is serving a ticket.
Use a phone on mobile data to publish a notice, pause joins, take over the
window, and serve the next ticket. Check the student receipt and the other
office before restarting the counter computer. Confirm the restored
computer reports the same queue and cannot act as the former window owner.
