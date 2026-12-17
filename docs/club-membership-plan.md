# Plan: tie each login to its own club

18 Dec 2026. Plan only: nothing here is built or applied. It fixes audit #3, #4 and part of #5
(`docs/team-lineups-commercial-audit.md`).

## The problem in one line
Write rules ask "is this club paid up?" but never "do you belong to this club?". Today there is one login
(SportsWeb staff), so nobody notices. The Stripe webhook invites every buyer, and the first buyer can edit
every paying club.

## What exists today (checked 18 Dec, live project `wnxaydyhzwwrdwdmimab`)
- 1 auth user. 11 clubs (3 linked to SportsWeb 360). 21 teams, 311 players, 43 fixtures, 21 sponsors, 87 images.
- Write policies on `teams`, `players`, `sponsors`, `fixtures`, `lineups` and `lineup_positions` check `club_is_entitled()` only.
  `opponent_clubs` and `venues` check only that a club is set. Any signed-in user may insert a `clubs` row.
- The editor (`?admin`) with no club opens the newest fixture of **any** club (`loadLatestTeamSheet`), and
  saving with no known club id finds the club **by name** or creates one (`src/lib/source.ts:894-911`).
- The webhook finds the buyer's club by `lead.club_id`, then **by name**, then creates one. It invites the
  buyer but records no link between that user and the club.
- Images are stored by kind (`clubs/`, `headshots/`, `jumpers/` and so on), not by club. Any signed-in user
  can update or delete any image.
- SportsWeb 360 opens the editor in a new tab with `?sw1club=`. It does **not** hand over a login (see its
  `docs/team-lineups-integration.md` §3), so SW360-linked clubs are edited by SportsWeb staff today.

## Design

### Two small tables, written only by the server
```
club_members(user_id -> auth.users, club_id -> clubs, role 'owner'|'editor', created_at, created_by)
  primary key (user_id, club_id)
platform_staff(user_id -> auth.users, note, created_at)
```
- **Clients get no write access to either table.** Rows are created by the Stripe webhook (service role),
  by staff in the SQL editor, and later by an "invite a colleague" function that checks the caller is an
  owner.
- A signed-in user can read **their own** membership rows only.
- Membership is not stored in `user_metadata`, which the user can edit themselves. The webhook's existing
  `data: { club_id }` on the invite is cosmetic and must never be trusted.

### One question every rule asks
```
is_club_member(club)  -> staff, or has a club_members row for that club   (security definer, stable)
can_edit_club(club)   -> is_club_member(club) and club_is_entitled(club)
```
Both use `(select auth.uid())`, so Postgres evaluates them once per query rather than once per row. Neither is
executable by `anon`.

### Rules after the change
| Table | Public (anon) | Signed in |
|---|---|---|
| `clubs` | read name, colours, logo only (audit #5: via a view or column grants) | update/delete: `can_edit_club(id)`. **Insert: staff only**; new clubs come from the webhook or the SW360 link |
| `teams`, `players`, `sponsors` | read (unchanged for now; player visibility is a separate job) | write: `can_edit_club(club_id)` |
| `fixtures` | read | write: `can_edit_club(owning team's club)` |
| `lineups`, `lineup_positions` | **published only** | read drafts: `is_club_member(...)` (drafts private **per club**, not just from the public). Write: `can_edit_club(...)` |
| `opponent_clubs` | none | all: `is_club_member(club_id)` |
| `venues` | read | write: `is_club_member(club_id)` |
| `launch_leads` | insert only (the form) | read/update: **staff only** |
| storage `images` | read | upload: first folder is a club you belong to (`<club_id>/...`), or staff. **Update/delete: staff only** (paths are content-addressed, so the app never needs to overwrite) |

Losing entitlement still only stops editing. It never pulls a published team off a club's website.

### Webhook (`stripe-webhook`)
1. **No name matching, ever.** Resolve the club as: `lead.club_id`, else a club already holding this
   `stripe_customer_id`, else **create a new club**. A duplicate name is allowed; staff merge by hand.
2. Find or create the user: invite if new. If the email already has an account, look it up instead of
   relying on the invite failing quietly.
3. Insert `club_members(user, club, 'owner')`.
4. Record anything that goes wrong (no club name, no email, invite failed) as an outcome staff can see,
   not a silent 200 with `skipped:`.
5. Commit the source to `main`, choose one slug (`stripe-webhook` or `stripe-lineup-webhook`, whichever Stripe
   actually calls) and retire the other.

### App
1. After sign-in, load **my clubs** (`club_members` joined to `clubs`; staff see all).
   - One club: open it.
   - Several: a club picker.
   - None: a plain message: "This login isn't linked to a club yet. Contact SportsWeb." No error box.
2. `?admin` with no club opens the user's own club, never "the newest fixture anywhere".
3. Save always uses the chosen club's id. Remove the find-by-name/create-club path for everyone. Staff get
   an explicit "New club" action instead.
4. New uploads go under `<club_id>/<kind>/...`. Existing image URLs keep working unchanged.
5. A refused save names the cause in plain words: "not your club" vs "trial ended / not switched on"
   (the latter already comes from `club_entitlement()`).
6. Check that the **invite link** lands on "set your password" (the recovery flow exists; the invite type
   needs confirming).

## Order: nothing breaks in between
Same pattern as 27 Oct: add, then release the app, then lock.

| Step | What | Breaks anything? | Who/where |
|---|---|---|---|
| **A** | SQL: create `club_members`, `platform_staff`, `is_club_member`, `can_edit_club`. Add the one existing login to `platform_staff`. | No. Additive; no rule uses them yet. | SQL editor, Carson |
| **A2** | SQL `membership-A2-club-families-2026-12-18.sql`: `clubs.merged_into`; group the four Geelong rows (one real club, Geelong AFL Masters) under `699462d5`; club picker lists main rows only. Found 18 Dec: the live app held Geelong together by NAME. | No. Dry-run 18 Dec; for all 11 clubs, family lookup = today's name lookup. **Must be applied before C ships.** | SQL editor, Carson |
| **B** | Webhook v-next (above). | No. 0 Stripe events have ever arrived. | Edge Function deploy, **Carson's go** |
| **C** | App release on a branch: picker, own-club load/save, upload prefix, messages. Vercel preview first, then `main`. | No. Under today's rules, staff see everything anyway. | Branch, preview, Carson merges |
| **D** | SQL lockdown: swap every rule in the table above. Pre-flight aborts if A is missing or if no staff row exists (that would lock everyone out). Post-check rolls back if any write policy lacks the membership check. Rollback SQL included. | Only if C isn't live. **D goes after C**, never before. | SQL editor, Carson |
| **E** | Prove it (below), then reopen standalone checkout. | n/a | n/a |
| **F** | In-app "Subscribe / Change plan": signed-in checkout carrying the club ID (decision 4). Can ship with B and C. | No. | Edge Function + app branch, Carson's go |
| **G** | SW360 one sign-in (decision 2). Line-Ups `sw360-handoff` + SW360 `team-lineups-handoff` on `develop`. After D. | No (new path). **Needs a Line-Ups test environment first.** | Both repos; Carson's go to deploy |

Until D is proved: **keep standalone checkout closed** (do not share the checkout or Payment Link).

## Proof: a check that can fail
A SQL test script, run in a transaction that rolls back. It creates two throwaway clubs (A, B), two users,
and impersonates each user via `set local role authenticated` plus `request.jwt.claims`. It asserts:
- User A **cannot** insert, update or delete B's teams, players, sponsors, fixtures, lineups, positions,
  opposition or grounds, and **cannot** read B's drafts.
- User A **can** do all of that for club A, and can read B's *published* team.
- anon reads published only, and cannot read `club_members`, `platform_staff` or `launch_leads`.
- A user with no membership can change nothing.
- **Coverage is derived, not hand-listed:** the script reads `pg_policy` for every `public` table with a write
  policy and fails if any of them does not call `can_edit_club`/`is_club_member` or is not staff-only. A
  new table added later without a membership rule turns the test red.

Then one end-to-end run on a Vercel preview, using a throwaway test club and a test login: sign in, see only
that club, save, publish, embed shows it. Remove the test club afterwards.

## Decisions (Carson, 18 Dec 2026)
1. **The one existing login is platform staff.** Yes.
2. **SW360 clubs get one sign-in (option c):** clicking the module in SW360 signs the admin straight into
   Line-Ups. No second password. See "SW360 one sign-in" below.
3. **Roles:** record `owner`/`editor` from the start. Both can edit for now; staff add people. Owner-invites-colleague comes later.
4. **Club identity comes from the club's ID, never its name.** Purchases made from inside the app carry the
   club's ID. Standing preference: **automate as much as possible for us and for customers.**

## SW360 one sign-in (decision 2)
Live Scores can reuse an SW360 session directly because it shares SW360's database. **Line-Ups can't**: it is a
separate project (deliberately), so an SW360 login means nothing to it. It needs a short **pass exchange**:

1. **SW360 side** (`SportsWeb-One` repo, `develop` branch). A server function (`team-lineups-handoff`) checks
   the caller is signed in, is an admin of that club, and that the module is on. It then issues a **pass**
   valid for 60 seconds and usable once. The pass is signed with a key only SW360 holds (Line-Ups holds the
   matching public key, so Line-Ups can check passes but never forge them). It carries the SW360 user id,
   email, SW360 club id and role.
2. The browser opens `…/?admin&sw1club=<id>#pass=<pass>`. The part after `#` is never sent to a server or
   logged; the app wipes it from the address bar at once (the same trick Live Scores uses).
3. **Line-Ups side.** A new function (`sw360-handoff`) checks the signature, the expiry and that the pass
   wasn't used before (a used-pass table). It finds the Line-Ups club through `clubs.sportsweb_club_id`, then
   finds or creates the Line-Ups login, matched on **SW360 user id**, not email. It records
   `club_members` (SW360 club admin -> `owner`, others -> `editor`, `source = 'sw360'`) and returns a Line-Ups
   session. The app signs in with it. No password is ever set or shown.
4. **Staying in step:** each sign-in re-checks the role. If SW360 removes someone, or switches the module off,
   their next click is refused, and the existing SW360 -> Line-Ups link call also removes `source = 'sw360'`
   memberships for that club. Removal therefore doesn't wait for the person to come back.

Open item: **there is no Line-Ups test environment.** SW360 training (develop) already links to the
*live* Line-Ups project (key note "SW1 develop / training, 27 Oct"). To build and test the sign-in safely we need a
Line-Ups test project or Supabase branch. Otherwise training clubs and logins are created in the live
Line-Ups database. **Carson to decide.**

## Buying and upgrading carry the club ID (decision 4)
- **From inside the app** (an existing club: trial -> paid, complimentary -> paid, change plan, re-subscribe):
  a "Subscribe / Change plan" button calls `create-lineup-checkout` **signed in**. The function checks the
  caller is an **owner** of that club (it never trusts a club id sent from the browser), then writes the club
  id into the Stripe session's metadata. Only our server can set metadata, so the webhook can trust it and
  attaches the payment to exactly that club. **No duplicates, no merging.**
- **From the marketing site** (a brand-new customer, not signed in): the webhook creates a new club, a login,
  and an owner membership, and emails the sign-in link. Fully automatic.
- **A name that matches an existing club** creates nothing different (the new club is still new). It is
  logged for staff to glance at. With in-app buying, this should almost never happen.
- **Stop trusting `client_reference_id`.** A Payment Link puts it in the URL, so a buyer can change it.
  Today the webhook uses it to find a lead and that lead's club. After this change it can only link a *lead*
  for reporting, never choose a club. Prefer our own Checkout function over static Payment Links.
- **Automated follow-ons** (backlog, same principle): trial-ending and payment-failed emails
  (`trial_email_log` already exists), a self-service billing portal (Stripe Customer Portal) for owners, and an
  automatic welcome sequence.

## Size (rough)
- Step A: about 80 lines of SQL.
- Step B: a focused webhook edit.
- Step C: the bulk of the work, in `TeamSheet.tsx`, `source.ts`, `imageStore.ts` and `App.tsx`.
- Step D plus the test script: about 200 lines of SQL.
