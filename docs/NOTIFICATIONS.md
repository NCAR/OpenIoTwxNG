# Account notices (emails about changes)

Some changes matter to the person they happen to, so the site tells **that person only** by email. They come from the same
no-reply address as the other emails, with the same signature. None can be switched off: they are about security or access.

| What happened | Who is told |
|---|---|
| A super-admin makes someone an administrator, or removes the rights (Admin console, Users) | That person |
| An administrator suspends or restores an account | That person |
| An administrator resets someone's two-step sign-in | That person |
| Someone turns their own two-step sign-in on or off | That person |
| A team leader removes someone from a team, or changes their role | That person |
| A station key is replaced (by the owner, or by an administrator) | The station's owner |

Rules the code follows (`src/lib/auth/notices.ts`, `src/lib/notify.server.ts`):

- Sending never holds up or undoes the change. A mail failure is logged and nothing else happens. With no mail server set, nothing is sent.
- Nothing is sent when nothing changed (removing admin rights from someone who is not an admin, a role set to what it already was).
- No email contains a password, a station key or a sign-in link.
- Only super-admins can promote or demote administrators. The button asks first and says an email will be sent.

Not done yet: "someone joined your team", "a station went silent", and a notice for sign-ins from a new device.

Test: `npm run smoke:notices` (builds every message and checks who gets what, without sending).
