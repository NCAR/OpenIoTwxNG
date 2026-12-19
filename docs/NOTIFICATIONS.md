# Account notices (emails about changes)

Some changes matter to the person they happen to, so the site tells **that person only** by email. They come from the same
no-reply address as the other emails, with the same signature.

## Always sent (security and access)

| What happened | Who is told |
|---|---|
| A super-admin makes someone an administrator, or removes the rights (Admin console, Users) | That person |
| An administrator suspends or restores an account | That person |
| An administrator resets someone's two-step sign-in | That person |
| Someone turns their own two-step sign-in on or off | That person |
| A team leader removes someone from a team, or changes their role | That person |
| A team is deleted | Its other members |
| A station key is replaced (by the owner, or by an administrator) | The station's owner |
| Someone other than the owner deletes a station (an administrator) | The station's owner |

## Optional (switches on the account page, "Emails" card)

| What happened | Who is told | Default |
|---|---|---|
| Someone joins a team through an invitation | The team's leaders | on |
| A station is shared with a team | The teammates | on |
| A station sent nothing for 6 hours, and again when it is back | The station's owner | on |
| Someone signs in from a kind of browser and system not seen before for that account | That person | **off** |

## How the "station went silent" watcher works

- It runs every 5 minutes inside the app (started by the health check that the cluster calls all the time).
- A station counts as silent after `STATION_SILENT_HOURS` hours (default 6) without a reading. Only stations that report on their own
  (not imported CHORDS ones) and are active. A station last heard of more than 7 days ago is treated as retired.
- One email per outage: the station is marked in one database statement, so with two app copies only one sends. When a new reading
  arrives the mark is cleared and the owner gets one "reporting again" email.
- When this shipped, stations that were already silent were marked, so nobody got a burst of old news.
- `STATION_WATCH=off` turns the watcher off.

## New sign-in

A device is only "a kind of browser plus system" (for example "Chrome on Windows"), taken from the browser's user-agent. The first
device an account ever uses is just remembered. Nothing is stored that identifies a person beyond that label.

## Rules the code follows (`src/lib/auth/notices.ts`, `src/lib/notify.server.ts`)

- Sending never holds up or undoes the change. A mail failure is logged and nothing else happens. With no mail server set, nothing is sent.
- Nothing is sent when nothing changed (removing admin rights from someone who is not an admin, a role set to what it already was).
- No email contains a password, a station key or a sign-in link.
- Only super-admins can promote or demote administrators. The button asks first and says an email will be sent.

Tests: `npm run smoke:notices` (runs the real actions and checks who gets which email, without sending) and `src/lib/auth/notices.test.ts`.
