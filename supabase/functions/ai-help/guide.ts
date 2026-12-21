/**
 * The editor's help guide (Carson, 21 Dec 2026: "the ask help is useless, we need to give it info").
 *
 * ONE source for both answers:
 *   - the AI help (Supabase Edge Function ai-help) reads the whole guide and answers from it only.
 *     That function deploys a copy of this file as supabase/functions/ai-help/guide.ts: when this
 *     file changes, copy it there and redeploy ai-help (`npm run sync:help-guide` does the copy).
 *   - the built-in, no-AI answers (askEngine) quote lines from it, via guideChunks().
 *
 * Written from the code (21 Dec 2026). Rules: only what the app really does, with the exact button
 * names; no prices, plans, email addresses or phone numbers; nothing behind a developer switch.
 * Format: "## Title | keywords" starts a section, "- " starts a line. Keep each line self-contained.
 */

export const HELP_GUIDE = `
## Getting around the editor | layout top bar toolbar sections steps progress where find
- The editor panel has sections you open one at a time: Quick Start Guide, Hosting & sharing options, New & Saved teams, 1 Match & branding (this is also where Sponsors are), 2 Team Squad, and Ins & Outs vs last week.
- The progress bar shows the five steps to a live team: 1 Match, 2 Squad, 3 Side, 4 Sponsors, 5 Publish. When all five are done it shows Live ✓ and a View live page link.
- The bar at the top has Undo, Share, Save draft and Publish. On a computer it also has Copy team list to text and Download graphic; on a phone those two are inside the Share menu.
- Preview public view live → shows the team exactly as the public sees it. ← Back to editor returns. Nothing is lost switching between them.
- On a phone, Hide preview ▲ folds the graphic away so the editor is easier to reach; Show preview ▼ brings it back.
- Help opens the Quick Start Guide. Chat (the green button at the top of the editor panel) reaches the SportsWeb team.

## Step 1: Match & branding | opponent round grade date time venue competition colours logo club fixture
- Open 1 Match & branding. Fill in Club, Opponent, Round, Grade, Date, Time and Venue, plus Competition / league.
- Opponent, Grade and Venue are dropdowns of ones you have used before. To add one, choose ➕ Add a new opponent… (or grade, or venue) and type it.
- Opposition clubs: add each club once with its logo under Opposition clubs, and it is there for every round. Picking an opponent then loads its logo automatically.
- Time is picked in 15-minute steps. Round includes Rounds 1-23, the finals rounds, Grand Final and Practice match.
- Import from Fixtures & Ladder appears when your club is found in Fixtures & Ladder with upcoming games: pick a fixture and it fills in the opponent, their logo, round, date, venue and competition. Grade stays as you set it.
- Club colours: set Primary and Secondary. The whole graphic is built from these two colours.
- Logos: upload your Home logo and the Away logo. Uploaded logos and banners are built into the graphic, so they appear in downloads too.
- Competition / extra logos (top-right): add any number of extra logos, such as the league's, and remove one with ✕.
- Background behind the oval: choose what shows behind the ground: club name, club logo, a sponsor name, a sponsor logo, or a special round title such as ANZAC DAY.
- Step 1 ticks once the club, opponent and round are filled in and the club colours have been changed from the starting colours.

## Finals, Grand Finals and showcase teams | finals grand final premiers champions plate occasion team of the century team of the year showcase
- Occasion (in Match & branding): Home & away, Finals or Grand Final. Finals and Grand Final add a header plate.
- Plate text and Event line let you set your own wording, for example Premiers or Champions for a carnival. Leave both blank for the automatic wording.
- Showcase team — no opponent: tick it for a Team of the Century, Team of the Year and similar. The Grade field becomes the title, and opponent, round, final score and fixture import are hidden. The sponsor banner turns off (you can turn it back on).

## Final score | score result goals behinds won lost draw
- In Match & branding, tick Show the final score in the header, then enter Goals and Behinds for both sides. The total is worked out for you.
- Between the crests you can show Def / Draw / Def by, or VS.
- In a Grand Final your club wins, the plate reads Premiers.

## VS style | vs chrome two-tone lightning
- Choose the centre VS style: Chrome ⚡ or Two-tone split, and turn Lightning bolt behind the letters on or off.

## Step 2: Team Squad, adding players | add player squad number name bulk import paste list remove edit rename delete
- Open 2 Team Squad. Type a number (optional) and the player's name, then press Add. You can add the number later.
- Bulk import: press Bulk import, paste one player per line as number, name (optionally , photo address), then Import players. Each line needs a number and a name; lines without a number are skipped, so add those players one at a time with Add.
- Edit a player with ✎ next to their name: change Jumper No. or Player name (changes save as you type), add a headshot, then press Done.
- Remove a player from the squad with ✕ on their row.
- Find a player: when the squad is long, search by name. It also lists players From other teams at your club; press + Add to bring one across.
- Load example team fills in a demo team so you can try things out. Clear selections empties the ground and bench but keeps the squad.

## Jumpers, headshots and photos | jumper guernsey headshot photo picture image background position blurry no image look
- At the top of Team Squad choose the look: Jumper, Headshot or No image.
- Jumper: press Upload team jumper image. One image is used for the whole team. Best is a square PNG with a see-through background, about 600×600 pixels. Then use Position the jumper to move and size it (Smaller / Bigger); it applies to every player and the download.
- Headshots: open a player with ✎ and press Add headshot. The background is removed automatically; the first photo can take a little while because it shows Preparing… while it gets ready. If background removal fails, the original photo is used.
- Position headshots (whole team) lines up every player's photo at once. For one player, open them with ✎ and use Adjust this photo; Use team position puts them back.
- Headshots and profile links can also come straight from your club website: see Bring in players from your website.

## Step 3: Picking the side | position place ground field spot followers ruck rover interchange bench emergencies swap move drag tap
- Tap a player in the squad, then tap a spot on the ground. Fill the 15 field spots and the 3 Followers (Ruck, Ruck Rover, Rover), then Interchange and Emergencies.
- Or use ＋ Add to position… on a player's row to pick the spot from a list; it shows who already holds each spot.
- To swap two players, pick one up and tap the other's spot.
- To move a placed player, tap them to pick them up, then tap where they should go. Tap them again or tap empty space to put them down.
- On a computer you can also drag players.
- If fewer than 18 starters are placed, Download, Instagram, Share and Publish warn you before going ahead.

## Undo | undo mistake back reverse ctrl z
- Undo is the first button in the top bar, or press Ctrl+Z (Cmd+Z on a Mac). It shows how many steps you can go back.
- Undo covers moves on the ground, bench and availability. It does not undo squad edits or branding changes.

## Captain, vice-captain, debut, milestone | captain vice c vc debut milestone games role chip star
- Use the chips on a player: C for captain, VC for vice-captain, ★ Debut and ◆ Milestone.
- There is one captain and one vice-captain per team, and one player can't be both. Debut and Milestone can go on as many players as you like.
- A key under the graphic explains the Debut, Milestone and other icons that appear.

## Availability, ins and outs | injured concussion personal suspended unavailable out available ins outs last week
- Set a player's Availability on their row: Available, Injured, Concussion, Personal or Suspended. Anyone with a reason moves to the Unavailable group.
- Unavailable players and their reasons are only seen in the editor. They never appear on the public graphic or your website.
- Moving an unavailable player into the side asks you to confirm, then clears their status.
- Ins & Outs vs last week compares this team with the previous saved round for the same grade. It needs two saved rounds; press Check for last round.

## Fill team with AI | ai paste photo selection board whiteboard message text read out voice microphone camera notes
- Fill team with AI is in 2 Team Squad. Paste the team from a message, type notes, press 🎤 Read it out and say it, or add a photo of the selection board (on a phone the camera opens).
- Press Read team. Every player comes back with a tick, showing their position, role and availability. Untick anything you don't want.
- If a name could be more than one player, choose the right one from Which player? or Add as new. The AI never guesses who a player is, and Apply stays greyed out until every unsure name is picked or unticked.
- Press Apply, check the ground, then Save draft or Publish.
- Same as last week: load last week's team, use Clone to new round, then just type the changes, for example: Smith out, Jones in at CHF.
- Each club can use AI team entry 30 times a day; it resets at midnight. Failed tries still count.
- Photos must be JPG, PNG or WebP. If a photo won't read, try a clearer one or type the list.
- The list or photo is sent to the AI service to be read and isn't kept.

## Bring in players from your website | website import club site players page profile headshots photos link url
- Under Fill team with AI, paste the address of your club website's players page (or one player's profile page) and press Find players.
- Each player shows New player, Already here: add photo and profile link, or Already here, nothing new. Players already in your squad only get what they're missing.
- Press Add players, then Save to keep them.
- It needs a public page that opens without signing in, starting https://. Each club can do 5 website imports a day.
- If the page builds its player list as it loads, it can't be read; try another page, or copy the list and paste it into the team box.

## Match day staff | coach assistant team manager runner staff polo shirt
- In Team Squad, fill in Coach, Assistant Coach, Team Manager and Runner. Leave a name blank to hide that role.
- Show match day staff on the graphic turns the staff row on or off.
- Upload club polo and Upload runner's top use your own shirts; without them a polo in club colours and a fluro runner's top are drawn. Position staff shirts moves and sizes them together.

## Step 4: Sponsors | sponsor banner advertise rotation logo ad library saved banners no sponsors
- Sponsors are inside 1 Match & branding, under Sponsor banner rotation.
- Press + Add banner slot, upload the banner image, and paste the sponsor's website link if you want it clickable. Up to 5 banners rotate.
- Design banners at 6:1, for example 1800×300 pixels. Other shapes get trimmed. Keep the top-right corner clear.
- Rotate every sets how fast they change (2.5, 3.8, 5 or 8 seconds).
- Re-use a saved banner adds one from your club's library. The library fills as you save. Manage saved banners lets you delete one everywhere it's used.
- No sponsors this week? Tick No sponsors for this team, or turn off Show sponsor banner. Either ticks step 4.
- The Advertise with us tag can be turned on or off, and its link set to an email address or web page. It never appears in downloads.

## Step 5: Save draft and Publish | save draft publish live unpublished not published lost
- Save draft keeps your work without going live. Publish makes this team live on your website and public link, after you confirm.
- Not published yet or Unpublished changes in the top bar means the public can't see your latest changes yet. Press Publish.
- Your work is also kept on the device as you go. If the page reloads before you save, you'll see You have a team on this device that wasn't saved, with Restore it or Discard.
- If saving fails, your team is kept on the device and nothing is lost.

## Saved teams, new rounds and cloning | new team saved recent load clone next round copy last week delete start fresh
- Every round saves as its own team. Open New & Saved teams and pick one from Recent teams to load and edit it.
- Clone to new round (shown once a team is loaded) copies the team into the next round. Update the date and opponent, then Save draft.
- + New team or ↺ Start fresh clears the squad, selections, round, opponent, date and score for a clean start. Your club branding stays.
- Delete this team removes a saved team for good, after you confirm.

## Sharing and downloads | share download graphic png instagram facebook whatsapp link copy text social tv screen
- Share ▾ has: Copy public link, Copy team list (text), Instagram (share / save 1080×1350), Download full graphic (PNG), and Share to Facebook, WhatsApp, more….
- Download graphic saves a high-quality picture of the team for socials or printing.
- On a phone, Instagram and Share open your phone's share sheet so you can post straight away.
- Publish the team first so the public link shows it.
- Cast the public link to club TV screens on game day.
- If a download fails on your device, take a screenshot of the graphic instead.

## Putting the team on your club website (embed) | embed website custom html wordpress auto updating code site not updating
- Load a saved team in New & Saved teams, then press Copy auto-updating embed (latest for this grade). Paste it into a Custom HTML block on your website. It always shows the latest published team for that grade, so you set it up once.
- Copy this team's embed code instead shows just that one team, forever.
- The website only changes when you press Publish, not Save draft.
- The auto-updating embed follows the grade name, so keep the grade spelt the same each week.
- Can't see the embed buttons? Load a team from Recent teams first, and save it at least once.

## Signing in and your club | sign in login password forgot reset club access account
- Sign in with your email and password. Forgot your password? sends you a reset link; a new password needs at least 8 characters.
- Logins are set up by SportsWeb; there is no sign-up page. If your login isn't linked to a club yet, contact SportsWeb through Chat.
- A club login always opens its own club.

## Using it on a phone and installing it | phone mobile app install home screen iphone android tablet
- Everything works on a phone: tap a player, then tap a spot.
- Install it like an app for quick game-day access: on Android press Install app when offered; on iPhone tap Share, then Add to Home Screen.

## When something goes wrong | error not working problem limit busy unavailable
- Your club has used today's AI team entries (or website imports, or help answers): the daily allowance resets at midnight. You can still do everything by hand.
- AI is unavailable right now: SportsWeb has already been alerted. Enter the team by hand in the meantime.
- Busy right now: wait a minute and try again.
- This login can't edit this club: you're signed in to a login that isn't connected to this club. Contact SportsWeb through Chat.
- Sign in again, then try once more: your sign-in has expired.
`.trim();

export interface GuideChunk {
  id: string;
  title: string;
  keywords: string;
  lines: string[];
}

/** The guide as sections of lines, for the built-in (no-AI) answers. */
export function guideChunks(): GuideChunk[] {
  return HELP_GUIDE.split(/\n(?=## )/).map((block, i) => {
    const [head, ...rest] = block.split('\n');
    const [title, keywords = ''] = head.replace(/^##\s*/, '').split('|').map((s) => s.trim());
    return {
      id: `g${i}`,
      title,
      keywords,
      lines: rest.filter((l) => l.startsWith('- ')).map((l) => l.slice(2).trim()),
    };
  });
}
