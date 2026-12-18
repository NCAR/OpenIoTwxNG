# Teams: working on a plan together

Everyone starts alone, and that is a team of one. The first time a person opens **Teams** (the link in the header, and
"Switch to teams" on the account page) a team called "<name>'s team" is made for them. They can invite people whenever they like.

## Roles

| | Leader | Member |
|---|---|---|
| See the team, its people and its plans | yes | yes (others' email addresses are hidden) |
| Invite people by email, cancel invitations | yes | no |
| Change roles and skills, remove people | yes | no |
| Give a task to someone | yes | no |
| Take a task nobody has | yes | yes |
| Tick a task | any task | only their own |
| Rename or delete the team | yes (the team made for a person cannot be deleted) | no |

A team always has at least one leader. **Skills** (has a 3D printer, builds and solders, can install outdoors, works with the data) are set by
a leader and shown next to a name. Tasks that need a printer list the people with one first.

## Plans and tasks

A saved plan can be added to a team by its owner. Its task list is computed from the plan's own answers (`buildPlan`), and the board stores only
who has each task and whether it is done (`plan_tasks`, keyed by the task id). Taking a plan out of a team, or moving it, clears the
assignments. The person who saved a plan keeps full say over it.

## Invitations

A leader types an email address. The site sends the message from its own address (the same mail server as the sign-up emails,
`docs/EMAIL.md`). The link is `/join/<secret>`:

* the secret is random, only its hash is stored, it works once and for 14 days;
* it only works for the account whose email address is the one invited, so a forwarded email does not hand the place to someone else;
* the page before sign-in shows the team's name and a masked address, nothing else;
* a newer invitation to the same address replaces the older one;
* with no mail server configured, nothing is sent and the leader is shown the link to pass on themselves.

The link in the email is built from `BETTER_AUTH_URL`, never from anything the browser sends.

## Where it is

`migrations/0013_teams.sql`, `src/lib/platform/teams.ts` (rules), `teams.server.ts` (data), `teams-api.ts` (server functions),
`src/routes/teams.index.tsx`, `teams.$id.tsx`, `join.$token.tsx`, `src/components/team-board.tsx`.
Checked by `npm run smoke:teams` (a real database in memory) and `teams.test.ts`.

## Stations in a team

A station owner can share a station with a team they belong to (team page, "Stations", "Add one of your stations"). A station is in at most one team.

- **Teammates can look.** Everyone in the team can open the station page and see its readings and charts, even when the station is private. Nothing the owner withheld from the network is hidden from teammates.
- **Only the owner changes it.** Keys, settings, sharing, GDEX and deletion stay with the owner. Teammates never see the station key.
- **Taking it out.** The owner can remove their own station; a team leader can remove any station from the team.
- **Leaving.** When someone leaves or is removed, their stations leave the team with them, and their own access ends with their membership. Deleting a team does not delete stations (the link is just cleared).

Stored in `stations.team_id` (migration `0016_team_stations.sql`).
