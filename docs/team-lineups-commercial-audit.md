# Team Line-Ups: areas of concern (first pass)

18 Dec 2026. Read-only. No code, database or deploy changes were made.

**Sources:** the `AFL-Team-Line-Ups` repo (`main` @ `94bebcb`, level with `origin/main`), the sibling folder
`~/Developer/Footy Team Line Ups`, and the live AFL Supabase project `wnxaydyhzwwrdwdmimab` via read-only
SQL, the Edge Function source and the security advisors. Each finding below says whether it was
**observed** or **inferred**. Vercel env vars and the live site were **not** checked in this pass.

---

## Severity 1: open now on the live project

### 1. The 27 Oct "club-own-lists" lockdown never reached the live database (observed)
**FIXED 18 Dec 2026** (`supabase/fix-1-finish-club-own-lists-2026-12-18.sql`, applied by Carson). Verified as anon: 0 drafts visible, 31/31 published visible, no anon access to opposition clubs.

`main` shipped the app half (commit `d559383`), and step 1 (the club columns) is applied: every
`opponent_clubs` row has a `club_id`. **Step 3, `club-own-lists-2-lockdown-2026-10-27.sql`, is not applied.**
Live policies today:
- `opponent_clubs`: `insert` and `delete` policies with **no role restriction** and `true`. **Anyone with the
  public key can add or delete any club's opposition list.**
- `venues`: still `authenticated write using (true)`, so any signed-in account can edit any club's grounds.
- `lineups` / `lineup_positions`: still `public read using (true)`. **All 12 draft line-ups can be read by anyone
  with the public key before they are announced.** The app's `publishedOnly` filter is client-side only.

The file's own CHECK query would show this at once.

### 2. Anyone can grant any club an unlimited free trial (observed)
**FIXED 18 Dec 2026** (`supabase/fix-2-lock-trial-function-2026-12-18.sql`, applied by Carson). Verified: anon/authenticated cannot execute, service_role can, 1..30 day cap in place, 0 trialing rows (never abused).

`start_lineup_trial(p_club, p_days)` is `SECURITY DEFINER` and **anon can execute it** (Supabase advisor
agrees). It only refuses if a subscription row already exists. `p_days` has a lower bound
(`greatest(p_days,1)`) but **no upper bound**. With the public key, a caller can create
`trialing` until the year 2300 for any club that has no subscription row. `club_is_entitled()` then
returns true and every entitlement-gated write policy opens for that club.

### 3. There is no tenant isolation: any signed-in account can edit every entitled club (observed)
Write policies on `teams`, `players`, `sponsors`, `fixtures`, `lineups` and `lineup_positions` check
only `club_is_entitled(club_id)`. **Nothing checks that the person belongs to that club.** No
`club_members` table exists. The repo's own SQL says so (`enable-auth.sql`, `club-own-lists-2`).
It is harmless today because there is exactly **1** auth user. **The Stripe webhook's first real sale
breaks it:** it calls `inviteUserByEmail` for every buyer, and that buyer can then edit, publish or
delete every other entitled club's teams and players.
Related:
- `clubs` INSERT is open to any signed-in user.
- Storage bucket `images`: any authenticated user can update or delete **any** object.
- `launch_leads`: any authenticated user can read and update every lead (name, email, mobile).

**Launch blocker for selling standalone.**

### 4. The Stripe webhook attaches a buyer to an existing club by name (observed)
Both `stripe-webhook` and `stripe-lineup-webhook` resolve the club as `lead.club_id`, then
`clubs where name = <typed club name>`. A buyer who types an existing club's name (or a duplicate, since
the live table already has 1 duplicated name, and the repo notes five "Geelong"s in the past) is attached to
**that** club. Their Stripe IDs, status, trial date and contact email then overwrite the existing club's.
The app's save path does the same thing (`src/lib/source.ts:894-901`, `eq('name', …)` when no club
id is known). The repo already calls name matching unsafe (`link-sportsweb-club.sql`, `entitlement.sql`).

### 5. The public key reads billing and contact fields on every club (observed)
`clubs` has `public read using (true)` over all 19 columns, including `contact_email`,
`stripe_customer_id`, `stripe_subscription_id`, `subscription_status` and `trial_ends_at`. All are empty
today (0 clubs with an email or Stripe ID). **The webhook writes them on the first sale.** The embed
needs only name, colours and logo.

---

## Severity 2: Edge Functions (guardrail 6), one by one (observed)
All three have `verify_jwt = false`.

| Function | Anonymous reach | Verdict |
|---|---|---|
| `stripe-webhook` (v3) | Verifies the Stripe HMAC with a 5-minute tolerance, constant-time compare, idempotent via `stripe_events`. | Sound, apart from #4 (name match) and #3 (the invite it sends). |
| `stripe-lineup-webhook` (v5) | Same code under the July slug. | It is a **duplicate**. Find out which one Stripe actually calls and retire the other. Its source is in no repo. |
| `create-lineup-checkout` (v4) | Anyone can create Stripe Checkout sessions for any email. `CORS *`, `allow_promotion_codes: true`, 7-day trial hard-coded. | Low risk (it creates no DB rows), but it can be abused for spam sessions. `APP_URL` falls back to `sportsweb.com.au`. **Its source is in no repo.** |

Other SECURITY DEFINER RPCs that anon can call: `club_entitlement` and `club_is_entitled` (they leak a
club's billing state and reason text; this is minor), `link_sportsweb_club_signed` (hash-gated, fine) and
`start_lineup_trial` (**#2**).

**Source control gap:** `stripe-webhook` exists only on the local and remote branch
`stripe-webhook-provisioning`. It is not on `main`. `create-lineup-checkout` exists nowhere locally.
The deployed code is the only copy.

---

## Severity 2: commercial reality differs from the brief (observed)
- **The brief says AFL is "taking real money". This database shows no Stripe revenue:** 0 Stripe
  subscriptions, 0 `stripe_events` ever received, 0 `launch_leads`, 1 auth user, 11 clubs. The 7
  subscriptions are all `active` with no Stripe ID, which `club_entitlement()` reports as
  `complimentary`. Either money is collected outside this project (invoices, or through SW360 for the 3
  SW360-linked clubs), or the Stripe flow has never run end to end. **Carson to confirm which.**
- `lineup_plans` already holds **six live-looking Stripe prices**: footy, netball and bundle, each in
  standard and full. Netball is being priced, but no netball code exists in this repo (see E).
- The trial length is inconsistent: Checkout uses **7 days**, while `start_lineup_trial` defaults to **14**.

---

## Severity 2: deploy hygiene (guardrail / rule 1)
- **`~/Developer/Footy Team Line Ups` is a second clone of the same GitHub repo, 52 commits behind
  `origin/main` (observed).** It has a `package-lock.json` and a built `dist/`. A deploy or a GitHub
  Desktop push from it would silently revert the app to roughly August. Archive it or rename it
  (`…-STALE`).
- **This repo has no lockfile** (`package-lock.json` is untracked in the stale clone and absent here).
  Vercel resolves `^` ranges fresh on every build.
- No tests, no CI, no `vercel.json` in the repo. Not checked: which Vercel project builds which branch,
  and whether production has `VITE_REQUIRE_AUTH=true` (AUTH-SETUP says it was set on 16 Aug).
- SQL is applied by pasting files into the dashboard in a documented order, and #1 shows that this
  order can stop halfway without anyone noticing. Move to `supabase/migrations` and record what is
  applied (`list_migrations`).
- Docs are stale. The README and `supabase/README.md` still describe "RLS public read; writes left to
  SW360 auth" and "move adapter.example.ts". The handover's referenced audits
  (`team-lineups-final-pass-audit.md`, `docs/sport-plugin-audit.md`) are **not in this repo**.
- 13 remote branches, several unmerged (`voice-entry`, `art-positioning`, `bench-*`, `result-word-and-plate`,
  `staff-band-finish`, `stripe-webhook-provisioning`). Their state against `main` is unclear.

---

## Severity 3: product and architecture notes against the handover

**A. Capability state (from code, not from prod):**

| Capability | State |
|---|---|
| AFL line-up editor, publish, embed (pinned and auto-updating), PNG and IG export | OPERATIONAL (inferred from code) |
| Drafts vs published | PARTIAL: separated in the UI, **not** in the DB (#1) |
| Entitlement and trial | BUILT, with holes (#2, #3) |
| Stripe checkout and provisioning | BUILT-NOT-PROVEN (0 events) |
| Voice selection (`VoiceSelection.tsx`, `voiceParse.ts`) | BUILT, flag off (`VITE_VOICE_SELECTION`) |
| Import players from SW360 / Fixtures & Ladder | PARTIAL. The client reads SW360 with a publishable key and defaults to **production SW360** (`uzibfawcwoapfbigpzum`) unless `VITE_SW1_URL` is set. That is shared-data coupling, which "standalone-first" says not to do. |
| SW360 link | OPERATIONAL. Hash-key RPC plus SW360 `team-lineups-link`; 3 clubs linked |
| Netball / soccer / cricket | NOT IN THIS REPO |
| Sport plug-in seam | NEW. `field.ts`, `Oval.tsx`, `types.ts` (`PositionKey`) and `source.ts` are all hard AFL. `TeamSheet.tsx` (2,334 lines), `AdminPanel.tsx` (1,738) and `source.ts` (1,459) are the extraction risk. |
| Player availability, hosted team sites, social publish, AI board-photo matching | NEW |
| Archive by round, JSON published feed | NEW (SAVE-PUBLISH-SPEC lists them as TODO) |

**C. Public surface (junior safeguarding):**
- `players` is public-read over all columns: name, number, headshot and profile URL, plus inactive players.
  There is **no consent or visibility flag for minors.** Every player of every club is listable by the
  public key, whether or not they appear on a published sheet.
- The embed height `postMessage` posts to `'*'` (`App.tsx:80`). It carries only a height, so this is fine.
- Embed URLs use fixture and club UUIDs, so existing iframe installs depend on those IDs staying stable.
  Do not re-key clubs during cleanup.

**D. Silent failures:** recent commits (`94bebcb`) fixed a refused publish that looked saved. Remaining
holes: the webhook returns 200 with `skipped: …` when the club name or email is missing (the buyer pays and
gets nothing, and nobody is alerted). The invite failure is recorded only as text in `stripe_events.outcome`.
Image upload failure falls back to a data URL (`imageStore.ts`). The advisor also flags leaked-password
protection as off.

---

## Suggested order (Carson to approve each; nothing here has been done)
1. Apply `club-own-lists-2-lockdown` (it was written and approved 27 Oct, then never run). Check with its CHECK query.
2. `start_lineup_trial`: revoke anon and authenticated (service role only), and cap `p_days`.
3. Before the first standalone sale: add a `club_members` table and membership-based write, storage and leads policies,
   and give the invite a membership row instead of name matching. Until that lands, keep standalone checkout closed.
4. Restrict `clubs` public columns (a view, or column grants) to name, colours and logo.
5. Pick one webhook slug, commit both functions to `main`, and add a lockfile.
6. Retire the stale `Footy Team Line Ups` clone.
7. Then the plug-in extraction (AFL plus cricket) and the commercial phases.
