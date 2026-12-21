/**
 * SportsWeb One — Footy Team Line Up
 * Core data contract.
 *
 * Everything in the widget is driven by a single `TeamSheetData` object.
 * Whether that object is hand-written sample data (today), pulled from
 * Zoho Creator, or fetched from Supabase (later), the components never change.
 */

/** The 15 on-field positions of an AFL team, by structural line. */
export type PositionKey =
  | 'BPL' | 'FB' | 'BPR' // Backs
  | 'HBL' | 'CHB' | 'HBR' // Half Backs
  | 'WL' | 'C' | 'WR' // Centre
  | 'HFL' | 'CHF' | 'HFR' // Half Forwards
  | 'FPL' | 'FF' | 'FPR'; // Forwards

/** The off-field groupings shown beneath the oval. */
export type BenchArea = 'followers' | 'interchange' | 'emergencies' | 'unavailable';

/** Optional badges shown on a player's plate. */
export type PlayerStatus =
  | 'captain'
  | 'vice-captain'
  | 'debut'
  | 'milestone'
  | 'injured'
  | 'concussion'
  | 'personal'
  | 'suspended';

/** Match-day staff — the people in the coaches' box rather than on the ground.
 *  They are deliberately NOT players: no guernsey number, never selected into a
 *  position, and stored on the sheet rather than in the club's squad. */
export type OfficialRole = 'coach' | 'assistant-coach' | 'team-manager' | 'runner';

export interface Official {
  role: OfficialRole;
  name: string;
  /** Optional portrait. Only used when the sheet is in Headshot mode; otherwise
   *  the club polo (or the runner's hi-vis top) is drawn instead. */
  headshotUrl?: string | null;
}

/** Where a picture sits on its plate, set by dragging it in the editor.
 *  x/y are percent of the picture's own rendered size (negative x = left,
 *  negative y = up) so one setting holds on every plate size and in the PNG
 *  export. `scale` is a multiplier (1 = as drawn), grown from the plate. */
export interface ArtPosition {
  x: number;
  y: number;
  scale?: number;
}

/** The word between the crests once the result is in. */
export type CentreWord = 'result' | 'vs';

/** How players are drawn on the field/bench. */
export type VisualMode = 'jumper' | 'headshot' | 'none';

/** What shows in the faint background behind the oval. Declared once and shared
 *  by the data contract, the editor state and the admin control: it was
 *  previously spelled out separately in all three, and they drifted --
 *  'specialRound' was added to the editor and the picker but never to the saved
 *  shape, so the contract quietly disagreed with the feature. */
export type WatermarkSource = 'clubName' | 'clubLogo' | 'sponsorName' | 'sponsorLogo' | 'specialRound';

/** The occasion a team sheet is dressed for. 'home' is the ordinary club look;
 *  the other two swap the accent metal across the whole graphic and add the
 *  struck plate to the header. */
export type MatchTier = 'home' | 'finals' | 'grand-final';

/**
 * Where a player record comes from / who owns it. Future-safe for three modes:
 *  - 'standalone'   : created inside Footy Team Line Ups; this app owns the record.
 *  - 'sportsweb_one': synced from a SportsWeb One club/team DB; SW1 is the source
 *                     of truth and we must NOT duplicate these records.
 *  - 'fantasy_afl'  : read-only public AFL player (future fantasy stream only).
 */
export type PlayerSourceType = 'standalone' | 'sportsweb_one' | 'fantasy_afl';

/** Public = read-only published graphic. Admin = selectable / editable. */
export type RenderMode = 'public' | 'admin';

export interface Player {
  id: string;
  number: string;
  name: string;
  /** Optional artwork. If absent, the plate falls back to a club-coloured token. */
  jumperImageUrl?: string | null;
  headshotUrl?: string | null;
  /** Link to the player's profile on the club's own website (players.profile_url). */
  profileUrl?: string | null;
  /** Optional individual player sponsor (e.g. milestone round). */
  sponsor?: string | null;
  status?: PlayerStatus[];
  /** Ownership / origin of this record. Defaults to 'standalone' when omitted. */
  sourceType?: PlayerSourceType;
  /** For linked players, the id in the source system (e.g. SportsWeb One player id). */
  externalId?: string | null;
  /** The database row id once saved. Lets numberless players persist & dedupe. */
  dbId?: string;
  /** This player's own headshot position. Absent means the team's headshot
   *  position applies -- every photo is taken differently, so one player can be
   *  nudged without moving the rest. */
  headshotPosition?: ArtPosition | null;
}

export interface Club {
  name: string;
  /** Short form for tight spaces, e.g. "DEVILS". Defaults to `name`. */
  shortName?: string;
  logoUrl?: string | null;
  /** Drives header, banners and number tabs via CSS custom properties. */
  primaryColor: string;
  secondaryColor: string;
  /** Text colour that sits on top of `primaryColor`. Defaults to white. */
  inkColor?: string;
  /**
   * The club's own enquiries email (or a web page), saved on the club (clubs.contact_email).
   * The "Advertise with us" tag links here; blank = no tag. (21 Dec 2026: was a hard-coded
   * Geelong AFL Masters address for every club, and the box in the editor was never saved.)
   */
  contactEmail?: string | null;
}

export interface Sponsor {
  /** The library row id once saved. Lets a sheet reference which banners rotate. */
  id?: string;
  name: string;
  logoUrl?: string | null;
  /** A full pre-made banner image for the rotating strip (takes priority over name/logo). */
  bannerUrl?: string | null;
  /** Optional click-through link (opens in a new tab). */
  href?: string;
  /** Display label, e.g. "Major Sponsor", "Club Partner". */
  tier?: string;
}

/** One side's AFL score. The total (goals x 6 + behinds) is always derived,
 *  never stored, so it can't disagree with the breakdown. */
export interface TeamScore {
  goals: number;
  behinds: number;
}

/** The final score, once the game's been played. */
export interface MatchResult {
  /** Off by default; a club can enter the score and reveal it when ready. */
  show: boolean;
  /** The club that owns this sheet. */
  club: TeamScore;
  opponent: TeamScore;
}

export interface MatchInfo {
  opponent: string;
  opponentLogoUrl?: string | null;
  /** When the opponent was picked from the clubs store, the club id it links to.
   *  Null for a free-text/unlisted opponent. Round-tripped through save/load. */
  opponentClubId?: string | null;
  /** e.g. "Eastern Football Netball League". */
  competition?: string;
  /** e.g. "Seniors", "Reserves", "Under 19s". */
  grade: string;
  /** e.g. "Round 7". */
  round: string;
  /** Pre-formatted for display, e.g. "Saturday 20 July". */
  date: string;
  /** e.g. "2:10 PM". */
  time: string;
  venue: string;
  /** Final score. Shown under each team in the header when `show` is on. */
  result?: MatchResult;
}

/** Maps each slot/area to player ids. This is the selection itself. */
export interface Lineup {
  positions: Partial<Record<PositionKey, string>>;
  followers: string[];
  interchange: string[];
  emergencies: string[];
  unavailable: string[];
}

export interface TeamSheetData {
  club: Club;
  match: MatchInfo;
  sponsors?: {
    /** Sponsors that rotate through the banner strip above the ground. */
    rotating?: Sponsor[];
    /** The club's full banner library (all saved banners) — the editor's
     *  "add a saved banner" picker chooses from this. Not used by the embed. */
    library?: Sponsor[];
    /** Milliseconds each banner is shown before rotating. */
    rotationMs?: number;
    /** Click-through for the "Advertise with us" banner tag. An email address
     *  (auto-prefixed with mailto:) or a full URL. Falls back to the club's
     *  enquiries email when unset. */
    advertiseHref?: string;
    /** Show the small "Advertise with us" tag on the banner (public/embed views).
     *  Defaults to true when unset; set false to hide it for clubs that don't
     *  sell banner space. Persisted so embeds match the editor. */
    advertiseEnabled?: boolean;
  };
  players: Player[];
  lineup: Lineup;
  /** Repeating club-name watermark behind the oval. */
  watermark?: boolean;
  /** How players render on the ground: 'jumper' | 'headshot' | 'none'. Persisted so embeds match the editor. */
  visualMode?: VisualMode;
  /** What shows in the faint background behind the oval. Persisted so embeds match the editor. */
  watermarkSource?: WatermarkSource;
  /** Custom watermark sponsor name + logo (when watermarkSource is a sponsor one). Persisted. */
  watermarkText?: string;
  watermarkLogoUrl?: string;
  /** ONE jumper image used for the whole team when visualMode === 'jumper'. */
  jumperImageUrl?: string;
  /** Where that jumper sits on its name plate, set by dragging it in the editor.
   *  Percent of the jumper image's own rendered size (negative x = left,
   *  negative y = up), so one setting holds at every plate size and in the PNG
   *  export. Absent means not moved. */
  jumperOffset?: { x: number; y: number };
  /** Size of the team jumper on every plate, 1 = as uploaded (Carson, 27 Oct 2026). Kept in art_settings. */
  jumperScale?: number;
  /** The coaches' box. Only officials with a name are drawn, so a club that
   *  never fills this in simply never sees the band. */
  officials?: Official[];
  /** ONE club polo for the coaching staff — the staff equivalent of
   *  `jumperImageUrl`. Absent means a polo drawn in the club's own colours. */
  poloImageUrl?: string;
  /** The runner's hi-vis top. Absent means a drawn fluro shirt. */
  runnerImageUrl?: string;
  /** Show the match-day staff band on the graphic. Absent means shown; false
   *  hides it without forgetting the names. */
  showStaff?: boolean;
  /** What sits between the two crests once the final score is showing:
   *  'result' (default) reads DEF / DRAW / DEF BY from the club's side,
   *  'vs' keeps the VS. Before a score is shown it is always VS. */
  centreWord?: CentreWord;
  /** The lightning bolt behind the centre VS / result word. Absent means shown. */
  showBolt?: boolean;
  /** Finals and Grand Final plate. `plateTitle` replaces the automatic text
   *  ("2026 Premiers", "Grand Final", or the round in finals); `plateSubtitle`
   *  adds a second panel, e.g. "AFL Masters National Carnival · Newcastle 2026". */
  plateTitle?: string;
  plateSubtitle?: string;
  /** Team-wide headshot position (Headshot mode). Each player can override it. */
  headshotPosition?: ArtPosition;
  /** Where the staff polos and runner's top sit, and how big. Separate from the
   *  jumper: a polo product shot is framed nothing like a guernsey. */
  staffPosition?: ArtPosition;
  /** Centre "VS" treatment: 'chrome' (metallic) or 'split' (bold two-tone). */
  vsStyle?: 'chrome' | 'split';
  /** Which occasion the graphic is dressed for. Drives the struck plate and the
   *  accent metal across the whole sheet. Absent/'home' is the ordinary look. */
  matchTier?: MatchTier;
  /** Showcase team (e.g. Team of the Century): no opponent — a title instead of a fixture. */
  showcase?: boolean;
  /** Remove the sponsor banner strip from the graphic entirely. */
  hideSponsors?: boolean;
  /** Logos shown top-right of the header — competition/league logos or an extra
   *  sponsor. Any number; rendered in a row. Persisted so embeds match the editor. */
  competitionLogos?: string[];
}
