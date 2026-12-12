This is a [Next.js](https://nextjs.org) project bootstrapped with [`create-next-app`](https://nextjs.org/docs/app/api-reference/cli/create-next-app).

## Queue API

Apply the scripts in `app/supabase/migrations/` in this order, skipping any
already applied: `migration.sql`, `queue_route_rpcs.sql`, `staff_dashboard.sql`,
`staff_window_sessions.sql`, `guest_queue.sql`, `admin_queue_controls.sql`.

### Guest student flow

Open `/` to choose **Student’s Account** or **Business Office**, join without
signing in, and reopen active tickets from **Your Tickets**. The Name/ID is an
unverified reference for staff. A seven-day `HttpOnly` cookie ties tickets to
the current browser; clearing cookies or switching browsers loses access.
The migration maps the seeded `Student Accounts` and `Business Office` rows
to the two public slugs. If those services were renamed, assign
`students-account` and `business-office` to the intended rows before testing.

| Method and path | Request | Success |
| --- | --- | --- |
| `GET /api/queue/offices` | No cookie required | Public office snapshots: `serviceId`, `office`, `isOpen`, `joinsPaused`, `waitingCount`, `serving` |
| `GET /api/queue/notices` | No cookie required | Active public office and campus-wide notices |
| `POST /api/guest/session` | Same-origin JSON `{}` | `204`; sets a cookie if needed |
| `POST /api/guest/tickets` | Guest cookie and JSON `{ "office": "students-account", "label": "Alex", "token": "<retry UUID>" }` | Ticket receipt or the guest’s existing active ticket for this office |
| `GET /api/guest/tickets` | Guest cookie | Active tickets for the current Manila date; `[]` without a valid cookie |
| `GET /api/guest/tickets/{id}` | Guest cookie | Owner’s receipt; `404` for other browsers or a missing ticket |

The guest API shares ticket numbers and staff actions with the verified
student API, but it does not grant access to any roster-linked ticket.
Guest creation is limited per session and, on Vercel, by trusted client IP.
Student and staff clients subscribe to `queue_revisions`; events contain
only an office ID and revision. Clients reread their authorized snapshots
and use 10-second polling while visible if Realtime is unavailable.

See [Admin outage controls](ADMIN_QUEUE.md) for staff login, notices, intake
pauses, and window takeover from a connected phone.

## Getting Started

First, run the development server:

```bash
npm run dev
# or
yarn dev
# or
pnpm dev
# or
bun dev
```

Open [http://localhost:3000](http://localhost:3000) with your browser to see the result.

You can start editing the page by modifying `app/page.tsx`. The page auto-updates as you edit the file.

This project uses [`next/font`](https://nextjs.org/docs/app/building-your-application/optimizing/fonts) to automatically optimize and load [Geist](https://vercel.com/font), a new font family for Vercel.

## Learn More

To learn more about Next.js, take a look at the following resources:

- [Next.js Documentation](https://nextjs.org/docs) - learn about Next.js features and API.
- [Learn Next.js](https://nextjs.org/learn) - an interactive Next.js tutorial.

You can check out [the Next.js GitHub repository](https://github.com/vercel/next.js) - your feedback and contributions are welcome!

## Deploy on Vercel

The easiest way to deploy your Next.js app is to use the [Vercel Platform](https://vercel.com/new?utm_medium=default-template&filter=next.js&utm_source=create-next-app&utm_campaign=create-next-app-readme) from the creators of Next.js.

Check out our [Next.js deployment documentation](https://nextjs.org/docs/app/building-your-application/deploying) for more details.
# queueing-system
