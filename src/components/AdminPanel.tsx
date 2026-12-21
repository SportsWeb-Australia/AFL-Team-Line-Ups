import { useRef, useState } from 'react';
import type { ReactNode } from 'react';
import type { ArtPosition, CentreWord, Club, MatchInfo, MatchTier, Official, OfficialRole, Player, PlayerStatus, PositionKey, Sponsor, VisualMode, WatermarkSource } from '../types';
import type { SavedSheet, OpponentClub, ClubPlayer } from '../lib/source';
import FinalScore from './FinalScore';
import type { SlotDef } from '../lib/field';
import SquadList, { type QuickTarget } from './SquadList';
import ArtPositioner, { CENTRED } from './ArtPositioner';
import { OFFICIAL_ROLES, StaffPerson } from './MatchDayStaff';
import PlayerPlate from './PlayerPlate';

type JumperOffset = { x: number; y: number };
import { ImportFromFixturesLadder } from './ImportFromFixturesLadder';
import { ImportFromSportsWebOne, type SW1ImportRow } from './ImportFromSportsWebOne';
import { AI_TEAM_ENTRY, SHOW_EMBED, SHOW_PLAYING_LIST, VOICE_SELECTION } from '../lib/config';
import AiTeamEntry from './AiTeamEntry';
import VoiceSelection from './VoiceSelection';
import appLogo from '../assets/app-logo.png';

/** Outbound SportsWeb links (single place to update the domain). */
const SPORTSWEB_CONTACT = 'https://sportsweb.com.au/contact';

/** Click Sports Media — media days, sports photography & banner artwork. */
const CLICK_SPORTS_MEDIA_URL = 'https://clicksportsmedia.com/media-days';
const SPORTSWEB_BANNERS_URL = 'https://sportsweb.com.au/contact';
/** In-app how-to guides (update to the live URLs when published). */
const HEADSHOT_GUIDE_URL = 'https://clicksportsmedia.com/guides/headshots';
const BULK_IMPORT_GUIDE_URL = 'https://clicksportsmedia.com/guides/bulk-import';

/** Quick-start walkthrough video — drop in a real embed URL when available. */
const QUICKSTART_VIDEO_URL = '';

type LogoTarget = 'home' | 'away';

/** 8:00 AM → 7:45 PM in 15-minute steps, for the kick-off time dropdown. */
const ROUND_OPTIONS: string[] = [
  'Round 1', 'Round 2', 'Round 3', 'Round 4', 'Round 5', 'Round 6', 'Round 7', 'Round 8',
  'Round 9', 'Round 10', 'Round 11', 'Round 12', 'Round 13', 'Round 14', 'Round 15', 'Round 16',
  'Round 17', 'Round 18', 'Round 19', 'Round 20', 'Round 21', 'Round 22', 'Round 23',
  'Elimination Final', 'Qualifying Final', 'Semi Final', 'Preliminary Final', 'Grand Final',
  'Practice match',
];

const TIME_OPTIONS: string[] = (() => {
  const out: string[] = [];
  for (let h = 8; h <= 19; h++) {
    for (const m of [0, 15, 30, 45]) {
      const ap = h < 12 ? 'AM' : 'PM';
      const hr = h % 12 === 0 ? 12 : h % 12;
      out.push(`${hr}:${String(m).padStart(2, '0')} ${ap}`);
    }
  }
  return out;
})();

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/** "2026-07-20" → "20 Jul"; leaves free-text dates untouched. */
function shortDate(text: string): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(text.trim());
  if (!m) return text;
  return `${parseInt(m[3], 10)} ${MONTHS[parseInt(m[2], 10) - 1] ?? m[2]}`;
}

/** "Round 7 · 20 Jul · Seniors vs Hillcrest" */
function savedSheetLabel(s: SavedSheet): string {
  const head = [s.round, s.dateText ? shortDate(s.dateText) : null].filter(Boolean).join(' · ');
  const tail = [s.grade, s.opponent ? `vs ${s.opponent}` : null].filter(Boolean).join(' ');
  return [head, tail].filter(Boolean).join(' · ') || 'Untitled team';
}

interface Props {
  /** The open club (for AI team entry's permission check). */
  clubId?: string | null;
  players: Player[];
  squadLocation: Map<string, string>;
  fieldSlots: SlotDef[];
  positions: Partial<Record<PositionKey, string>>;
  followers?: string[];
  onQuickPlace: (id: string, target: QuickTarget) => void;
  /** Take a player off the team (back to the squad list). */
  onTakeOff?: (id: string) => void;
  visualMode: VisualMode;
  selectedPlayerId: string | null;
  onVisualMode: (m: VisualMode) => void;
  /** ONE jumper image for the whole team (used in Jumper mode). */
  teamJumperUrl?: string;
  onTeamJumper?: (dataUrl: string) => void;
  /** Where the team jumper sits on its plate (percent of the image's size). */
  jumperOffset?: JumperOffset;
  onJumperOffset?: (next: JumperOffset) => void;
  /** Size of the jumper on every plate (1 = as uploaded), like the staff shirts' size. */
  jumperScale?: number;
  onJumperScale?: (next: number) => void;
  /** The coaches' box: coach, assistant coach, team manager, runner. */
  officials?: Official[];
  onOfficial?: (role: OfficialRole, name: string) => void;
  poloImageUrl?: string;
  runnerImageUrl?: string;
  onStaffShirt?: (kind: 'polo' | 'runner', dataUrl: string) => void;
  /** Show the staff band on the graphic. */
  showStaff?: boolean;
  onShowStaff?: (v: boolean) => void;
  /** Where the staff polos / runner's top sit, and how big. */
  staffPosition?: ArtPosition;
  onStaffPosition?: (p: ArtPosition) => void;
  /** The team's headshot position: every player's default. */
  headshotPosition?: ArtPosition;
  onHeadshotPosition?: (p: ArtPosition) => void;
  /** One player's own headshot position, or null to follow the team. */
  onSetPlayerPosition?: (id: string, p: ArtPosition | null) => void;
  vsStyle?: 'chrome' | 'split';
  onVsStyle?: (s: 'chrome' | 'split') => void;
  matchTier?: MatchTier;
  onMatchTier?: (t: MatchTier) => void;
  /** Between the crests once the score shows: DEF / DRAW / DEF BY, or VS. */
  centreWord?: CentreWord;
  onCentreWord?: (w: CentreWord) => void;
  /** The lightning bolt behind the centre lettering. */
  showBolt?: boolean;
  onShowBolt?: (v: boolean) => void;
  /** The club's own finals / grand final plate wording. */
  plateTitle?: string;
  plateSubtitle?: string;
  onPlateText?: (title: string, subtitle: string) => void;
  showcase?: boolean;
  onShowcase?: (v: boolean) => void;
  hideSponsors?: boolean;
  onHideSponsors?: (v: boolean) => void;
  /** Competition / extra logos shown top-right of the header (any number). */
  competitionLogos?: string[];
  onAddCompetitionLogo?: (dataUrl: string) => void;
  onRemoveCompetitionLogo?: (index: number) => void;
  onSelect: (id: string) => void;
  onAddPlayer: (number: string, name: string) => string | void;
  onImport: (rows: { number: string; name: string; headshotUrl?: string; profileUrl?: string }[]) => void;
  onPatchPlayer?: (id: string, patch: { headshotUrl?: string; profileUrl?: string }) => void;
  /** Players brought in from SportsWeb One (the club was opened from SW1). */
  onImportSW1?: (rows: SW1ImportRow[]) => void;
  onSetAvailability: (id: string, reason: PlayerStatus | null) => void;
  onSetRole: (id: string, role: PlayerStatus, on: boolean) => void;
  onRemovePlayer: (id: string) => void;
  onSetPlayerImage: (id: string, kind: 'headshot' | 'jumper', dataUrl: string | null) => void;
  onUpdatePlayer: (id: string, fields: { number?: string; name?: string }) => void;
  onLoadBlank: () => void;
  onLoadDemo: () => void;
  // branding
  club: Club;
  match: MatchInfo;
  sponsors?: { rotating?: Sponsor[] };
  onClub: (patch: Partial<Club>) => void;
  onMatch: (patch: Partial<MatchInfo>) => void;
  onLogo: (target: LogoTarget, dataUrl: string) => void;
  onSponsorLogo: (index: number, dataUrl: string) => void;
  onSponsorHref?: (index: number, href: string) => void;
  onAddSponsor: () => void;
  onRemoveSponsor: (index: number) => void;
  /** Saved banner library (all the club's banners) + actions for the picker. */
  bannerLibrary?: Sponsor[];
  onAddSavedBanner?: (b: Sponsor) => void;
  onRemoveLibraryBanner?: (id: string) => void;
  /** "Progress you can feel" — the five completion ticks + count. */
  progress?: {
    step1: boolean; step2: boolean; step3: boolean; step4: boolean; step5: boolean;
    done: number; total: number;
    /** Colours are still the starting navy and gold. */
    coloursDefault?: boolean;
  };
  /** The club says navy and gold really are its colours (ticks step 1). */
  coloursConfirmed?: boolean;
  onColoursConfirmed?: (v: boolean) => void;
  noSponsors?: boolean;
  onNoSponsors?: (v: boolean) => void;
  /** Public link to the live published page, for the "View live page" action. */
  liveUrl?: string | null;
  onRotationMs: (ms: number) => void;
  advertiseHref?: string;
  onAdvertiseHref?: (href: string) => void;
  advertiseEnabled?: boolean;
  onAdvertiseEnabled?: (on: boolean) => void;
  rotationMs?: number;
  // database (SportsWeb One / Supabase)
  dbConfigured: boolean;
  dbState: 'idle' | 'loading' | 'saving' | 'ok' | 'error';
  dbMsg: string;
  onNewTeam?: () => void;
  savedSheets?: SavedSheet[];
  currentFixtureId?: string | null;
  onLoadSheet?: (fixtureId: string) => void;
  onDeleteSheet?: (fixtureId: string) => void;
  onCopyEmbed?: () => void;
  onCopyTeamEmbed?: () => void;
  /** Every other club on file — picking one preloads the opponent name + logo. */
  opponentClubs?: OpponentClub[];
  /** Media-officer opposition directory management. */
  onAddOpponentClub?: (name: string, logoUrl: string | null) => void | Promise<void>;
  onDeleteOpponentClub?: (id: string) => void | Promise<void>;
  /** Players from OTHER teams at this club — opt-in cross-team search. */
  clubPlayers?: ClubPlayer[];
  onAddClubPlayer?: (p: ClubPlayer) => void;
  onClone?: () => void;
  /** Ins & Outs vs last week (admin reference only). Null until a prior round exists. */
  insOuts?: { round: string | null; ins: { number: string; name: string }[]; outs: { number: string; name: string }[] } | null;
  onRefreshInsOuts?: () => void;
  // background watermark
  wmSource: WatermarkSource;
  onWmSource: (s: WatermarkSource) => void;
  wmSponsorName: string;
  onWmSponsorName: (v: string) => void;
  onWmSponsorLogo: (dataUrl: string) => void;
  wmHasSponsorLogo: boolean;
  playingList: ReactNode;
}

function readAsDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(r.result as string);
    r.onerror = reject;
    r.readAsDataURL(file);
  });
}

/** Controls shown only in admin mode. Pure UI — all state lives in TeamSheet. */
// The SportsWeb One club this editor was opened for, if any (SW1 opens it with ?sw1club=<its club id>).
const SW1_CLUB = new URLSearchParams(window.location.search).get('sw1club')?.trim() || '';

export default function AdminPanel({
  clubId = null,
  players,
  squadLocation,
  fieldSlots,
  positions,
  followers,
  onQuickPlace,
  onTakeOff,
  visualMode,
  selectedPlayerId,
  onVisualMode,
  teamJumperUrl,
  onTeamJumper,
  jumperOffset,
  onJumperOffset,
  jumperScale = 1,
  onJumperScale,
  officials,
  onOfficial,
  poloImageUrl,
  runnerImageUrl,
  onStaffShirt,
  showStaff = true,
  onShowStaff,
  staffPosition = CENTRED,
  onStaffPosition,
  headshotPosition = CENTRED,
  onHeadshotPosition,
  onSetPlayerPosition,
  vsStyle,
  onVsStyle,
  matchTier,
  onMatchTier,
  centreWord = 'result',
  onCentreWord,
  showBolt = true,
  onShowBolt,
  plateTitle = '',
  plateSubtitle = '',
  onPlateText,
  showcase,
  onShowcase,
  hideSponsors,
  onHideSponsors,
  competitionLogos = [],
  onAddCompetitionLogo,
  onRemoveCompetitionLogo,
  onSelect,
  onAddPlayer,
  onImport,
  onPatchPlayer,
  onImportSW1,
  onSetAvailability,
  onSetRole,
  onRemovePlayer,
  onSetPlayerImage,
  onUpdatePlayer,
  onLoadBlank,
  onLoadDemo,
  club,
  match,
  sponsors,
  onClub,
  onMatch,
  onLogo,
  onSponsorLogo,
  onSponsorHref,
  onAddSponsor,
  onRemoveSponsor,
  bannerLibrary = [],
  onAddSavedBanner,
  onRemoveLibraryBanner,
  progress,
  noSponsors,
  onNoSponsors,
  coloursConfirmed,
  onColoursConfirmed,
  liveUrl,
  onRotationMs,
  rotationMs = 3800,
  advertiseHref,
  onAdvertiseHref,
  advertiseEnabled = true,
  onAdvertiseEnabled,
  dbConfigured,
  dbState,
  dbMsg,
  onNewTeam,
  savedSheets = [],
  currentFixtureId,
  onLoadSheet,
  onDeleteSheet,
  onCopyEmbed,
  onCopyTeamEmbed,
  opponentClubs = [],
  onAddOpponentClub,
  onDeleteOpponentClub,
  clubPlayers = [],
  onAddClubPlayer,
  onClone,
  insOuts,
  onRefreshInsOuts,
  wmSource,
  onWmSource,
  wmSponsorName,
  onWmSponsorName,
  onWmSponsorLogo,
  wmHasSponsorLogo,
  playingList,
}: Props) {
  const [num, setNum] = useState('');
  const [name, setName] = useState('');
  const [bulk, setBulk] = useState('');
  const [addMsg, setAddMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [showBulk, setShowBulk] = useState(false);

  const [teamSearch, setTeamSearch] = useState('');
  const quickRef = useRef<HTMLDetailsElement>(null);
  // Opposition-clubs directory (media officer)
  const [oppName, setOppName] = useState('');
  const [oppLogo, setOppLogo] = useState<string | null>(null);
  const [oppBusy, setOppBusy] = useState(false);
  const [oppErr, setOppErr] = useState('');
  const [addLogo, setAddLogo] = useState<string | null>(null);
  const [addBusy, setAddBusy] = useState(false);
  const [gradeNew, setGradeNew] = useState(false);
  const [oppNew, setOppNew] = useState(false);
  const [venueNew, setVenueNew] = useState(false);


  const openQuickStart = () => {
    const el = quickRef.current;
    if (el) {
      el.open = true;
      el.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }
  };

  const add = () => {
    const n = num.trim();
    const nm = name.trim();
    if (!nm) {
      setAddMsg({ ok: false, text: 'Enter a player name.' });
      return;
    }
    if (n) {
      const clash = players.find((p) => p.number.trim() === n);
      if (clash) {
        setAddMsg({ ok: false, text: `Number ${n} is already used by ${clash.name}.` });
        return;
      }
    }
    onAddPlayer(n, nm); // number may be blank — fill it in later
    setAddMsg({
      ok: true,
      text: n ? `Added #${n} ${nm} to the squad.` : `Added ${nm} — add a number any time.`,
    });
    setNum('');
    setName('');
  };

  const importRows = () => {
    const lines = bulk.split('\n').map((l) => l.trim()).filter(Boolean);
    const rows = lines
      .map((l) => {
        // Format: [number,] name[, headshot image URL]. The number is optional:
        // a line that doesn't start with a jumper number is all name.
        let parts = l.split(',').map((s) => s.trim());
        let number = '';
        if (/^#?\d{1,3}$/.test(parts[0] ?? '')) {
          number = parts[0].replace('#', '');
          parts = parts.slice(1);
        } else if (parts[0] === '') {
          parts = parts.slice(1);
        }
        let headshotUrl: string | undefined;
        const last = parts[parts.length - 1];
        if (last && /^https?:\/\//i.test(last)) {
          headshotUrl = last;
          parts = parts.slice(0, -1);
        }
        return { number, name: parts.join(', ').trim(), headshotUrl };
      })
      .filter((r) => r.name);
    const skipped = lines.length - rows.length;
    if (rows.length) {
      onImport(rows);
      setBulk('');
    }
    const noNum = rows.filter((r) => !r.number).length;
    setAddMsg({
      ok: rows.length > 0,
      text: rows.length
        ? `Added ${rows.length} player${rows.length === 1 ? '' : 's'}${noNum ? ` (${noNum} without a number - add one any time)` : ''}.${skipped ? ` ${skipped} line${skipped === 1 ? '' : 's'} had no name and ${skipped === 1 ? 'was' : 'were'} skipped.` : ''}`
        : 'No players found - put one player per line, e.g. 17, Jack Reardon.',
    });
  };

  const uploadLogo = (target: LogoTarget) => async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (file) onLogo(target, await readAsDataUrl(file));
  };
  const uploadStaffShirt = (kind: 'polo' | 'runner') => async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (file && onStaffShirt) onStaffShirt(kind, await readAsDataUrl(file));
  };

  // Real people make the position previews recognisable. The team headshot
  // preview needs someone who has a photo; the staff one prefers a polo wearer.
  const samplePlayer = players.find((pl) => pl.name.trim());
  const headshotSample = players.find((pl) => pl.headshotUrl && pl.name.trim());
  const namedStaff = (officials ?? []).filter((o) => o.name.trim());
  const staffSample = namedStaff.find((o) => o.role !== 'runner') ?? namedStaff[0];

  const uploadTeamJumper = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (file && onTeamJumper) onTeamJumper(await readAsDataUrl(file));
  };
  const uploadSponsor = (index: number) => async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (file) onSponsorLogo(index, await readAsDataUrl(file));
  };
  const uploadCompetitionLogos = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(e.target.files ?? []);
    for (const file of files) onAddCompetitionLogo?.(await readAsDataUrl(file));
    e.target.value = ''; // allow re-selecting the same file
  };

  const rotating = sponsors?.rotating ?? [];

  // Suggestions derived from this club's saved sheets (grade, venue, opponents).
  const uniq = (xs: (string | null)[]) =>
    Array.from(new Set(xs.map((x) => (x ?? '').trim()).filter(Boolean)));
  const pastGrades = uniq(savedSheets.map((s) => s.grade));
  const pastVenues = uniq(savedSheets.map((s) => s.venue));

  // Opponent options for the dropdown: the saved opposition directory/clubs
  // (which carry a logo + can be FK-linked) MERGED with past opponents pulled
  // from saved sheets (which carry the logo that was used at the time). Keyed
  // by lower-cased name so a club that's both in the directory and a past
  // opponent only appears once — and a directory entry missing a logo can
  // borrow one from history.
  const oppByName = new Map<
    string,
    { name: string; logoUrl: string | null; clubId: string | null }
  >();
  for (const c of opponentClubs) {
    const key = c.name.trim().toLowerCase();
    if (key && !oppByName.has(key)) {
      oppByName.set(key, {
        name: c.name,
        logoUrl: c.logoUrl ?? null,
        clubId: c.source === 'club' ? c.id : null,
      });
    }
  }
  for (const s of savedSheets) {
    const nm = (s.opponent ?? '').trim();
    if (!nm) continue;
    const key = nm.toLowerCase();
    const ex = oppByName.get(key);
    if (!ex) oppByName.set(key, { name: nm, logoUrl: s.opponentLogo ?? null, clubId: null });
    else if (!ex.logoUrl && s.opponentLogo) ex.logoUrl = s.opponentLogo;
  }
  const oppOptions = Array.from(oppByName.values()).sort((a, b) =>
    a.name.localeCompare(b.name),
  );
  const opponentSaved =
    !!match.opponent.trim() &&
    opponentClubs.some(
      (c) => c.name.trim().toLowerCase() === match.opponent.trim().toLowerCase(),
    );

  return (
    <aside className="sw1-admin">
      {/* App branding — Footy Team Line Ups, powered by SportsWeb One */}
      <header className="sw1-appbrand">
        <div className="sw1-appbrand__id">
          <img className="sw1-appbrand__logo" src={appLogo} alt="" />
          <div className="sw1-appbrand__idtext">
            <strong className="sw1-appbrand__title">Footy Team Line Ups</strong>
          </div>
        </div>
        <div className="sw1-appbrand__tools">
          <button type="button" className="sw1-pill" onClick={openQuickStart}>
            Help
          </button>
          <a className="sw1-pill sw1-pill--chat" href={SPORTSWEB_CONTACT} target="_blank" rel="noopener noreferrer">
            Chat
          </a>
        </div>
      </header>

      {/* Progress you can feel — the five steps to a live team. Ticks only when
          each is genuinely done; flips to "Live" + a view link at 5/5. */}
      {progress && (() => {
        const steps: [string, string, boolean][] = [
          ['1', 'Match', progress.step1],
          ['2', 'Squad', progress.step2],
          ['3', 'Side', progress.step3],
          ['4', 'Sponsors', progress.step4],
          ['5', 'Publish', progress.step5],
        ];
        const ready = progress.done === progress.total;
        const nextIdx = steps.findIndex(([, , done]) => !done); // first incomplete = "do this next"
        return (
          <div className={`sw1-progress ${ready ? 'is-ready' : ''}`}>
            <div className="sw1-progress__track">
              <span
                className="sw1-progress__fill"
                style={{ width: `${(progress.done / progress.total) * 100}%` }}
              />
            </div>
            <div className="sw1-progress__steps">
              {steps.map(([n, label, done], i) => (
                <span
                  key={n}
                  className={`sw1-progress__step ${done ? 'is-done' : ''} ${
                    !ready && i === nextIdx ? 'is-next' : ''
                  }`}
                >
                  <span className="sw1-progress__dot">{done ? '✓' : n}</span>
                  <span className="sw1-progress__label">{label}</span>
                </span>
              ))}
            </div>
            <div className="sw1-progress__status">
              {ready ? (
                <>
                  <strong>Live ✓</strong>
                  {liveUrl && (
                    <a href={liveUrl} target="_blank" rel="noopener noreferrer">
                      View live page ↗
                    </a>
                  )}
                </>
              ) : (
                <span>
                  {progress.done} of {progress.total} done
                  {progress.done >= 4 && !progress.step5 ? ' — Publish to finish' : ''}
                </span>
              )}
              {onNewTeam && (
                <button type="button" className="sw1-progress__reset" onClick={onNewTeam}>
                  ↺ Start fresh
                </button>
              )}
            </div>
          </div>
        );
      })()}

      {/* Quick start — guide + walkthrough video (collapsed on mobile) */}
      <details name="sw1adm" className="sw1-section sw1-quick" ref={quickRef}>
        <summary>Quick Start Guide</summary>
        <div className="sw1-quick__body">
          <div className="sw1-quick__video">
            {QUICKSTART_VIDEO_URL ? (
              <iframe
                src={QUICKSTART_VIDEO_URL}
                title="Footy Team Line Ups — quick start"
                allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture"
                allowFullScreen
              />
            ) : (
              <span className="sw1-quick__videoph">▶ Walkthrough video coming soon</span>
            )}
          </div>
          <ol className="sw1-quick__steps">
            <li><strong>1 · Match &amp; branding</strong> — pick the opponent, round, grade and venue from the dropdowns (or choose <em>Add a new…</em> to enter one). Set your club colours — the graphic is built from them — upload your home &amp; away logos, and pick your <em>VS style</em>. This step ticks once the club, opponent, round and colours are set.</li>
            <li><strong>2 · Team Squad</strong> — choose the look (<em>Jumper</em>, <em>Headshot</em> or <em>No image</em>), then add players: type them in, or use <em>Bulk import</em> (one per line: <em>number, name</em>, optional photo URL). Ticks once you have at least one player. You can also pull in a player from another team at your club via search.</li>
            <li><strong>3 · Pick the side</strong> — tap a player, then tap a spot on the ground (or <em>Add to position</em>). Fill the 15 field spots and the 3 Followers, then Interchange &amp; Emergencies. Ticks at a full 18 — if you export or publish with fewer, the app checks you're sure. Use the C / VC / Debut / Milestone chips and the availability dropdown for ins, outs and injuries.</li>
            <li><strong>4 · Sponsors</strong> — add rotating banners (design at 6:1, e.g. 1800×300) and paste each sponsor's link, or <em>Re-use a saved banner</em> from your library. No sponsors this week? Tick <em>No sponsors for this team</em> — the step needs a choice either way.</li>
            <li><strong>5 · Publish</strong> — <em>Save draft</em> keeps your progress private; <em>Publish</em> makes this round live. At all-done the bar flips to <em>Live ✓</em> with a <em>View live page</em> link. Then share it: <em>Download graphic</em> or the <em>Instagram</em> image for socials, copy the <em>auto-updating embed</em> onto your club site, or cast the public link to club TV screens.</li>
          </ol>
          <a className="sw1-quick__chat" href={SPORTSWEB_CONTACT} target="_blank" rel="noopener noreferrer">
            Need a hand? Chat with the SportsWeb team →
          </a>
        </div>
      </details>

      {/* Hosting & sharing options — where this can live */}
      <details name="sw1adm" className="sw1-section">
        <summary>Hosting &amp; sharing options</summary>
        <div className="sw1-hosting">
          <p>Three easy ways to get your line-ups in front of members:</p>
          <ul>
            <li><strong>Free hosted subdomain</strong> — complimentary with us. We host your teams on a club-branded link you can share anywhere and put on your club screens.</li>
            <li><strong>Embed on your own site</strong> — paste one auto-updating snippet into your existing website; publish each round and it refreshes itself.</li>
            <li><strong>Get a site with us</strong> — we'll build and set it all up for you. On the <strong>Premium Website plan the app is included free</strong>.</li>
          </ul>
          <p className="sw1-hosting__rooms"><strong>In the rooms:</strong> cast the public link to your club TV screens — more eyes on your sponsors.</p>
          <a className="sw1-quick__chat" href={SPORTSWEB_CONTACT} target="_blank" rel="noopener noreferrer">
            Set up hosting with SportsWeb →
          </a>
        </div>
      </details>

      {/* Saved teams — load & manage (collapsible). Saving/publishing lives in the top bar. */}
      <details name="sw1adm" className="sw1-section">
        <summary>New &amp; Saved teams — load, recall &amp; embed</summary>
      <div className={`sw1-db sw1-db--${dbState}`}>
        <div className="sw1-db__row">
          <span className={`sw1-db__dot ${dbConfigured ? 'is-on' : 'is-off'}`} />
          <strong>SportsWeb One database</strong>
        </div>

        {dbConfigured && (
          <div className="sw1-db__actions">
            {onNewTeam && (
              <button type="button" className="sw1-btn" onClick={onNewTeam}>
                + New team
              </button>
            )}
          </div>
        )}

        {!dbConfigured && (
          <p className="sw1-db__msg">
            Not connected yet. Saving teams, reloading them next week and the embed
            codes all run off the SportsWeb One database — so this is the bit to turn
            on first. It's a 5-minute one-off: see <strong>CONNECT-DATABASE.md</strong>{' '}
            in the project (add two keys to Vercel, run two SQL files). Until then the
            widget runs on the built-in demo only.
          </p>
        )}
        {dbConfigured && dbMsg && <p className="sw1-db__msg">{dbMsg}</p>}

        {dbConfigured && savedSheets.length > 0 && (
          <div className="sw1-db__saved">
            <label className="sw1-db__savedlabel">
              Recent teams
              {savedSheets.length > 6 && (
                <input
                  type="search"
                  className="sw1-db__teamsearch"
                  value={teamSearch}
                  placeholder="Filter by round, grade, date or opponent…"
                  onChange={(e) => setTeamSearch(e.target.value)}
                />
              )}
              <select
                className="sw1-db__select"
                value={currentFixtureId ?? ''}
                onChange={(e) => e.target.value && onLoadSheet?.(e.target.value)}
              >
                <option value="">Pick a recent team to load &amp; edit…</option>
                {savedSheets
                  .filter((s) => {
                    const term = teamSearch.trim().toLowerCase();
                    return !term || savedSheetLabel(s).toLowerCase().includes(term);
                  })
                  .map((s) => (
                    <option key={s.fixtureId} value={s.fixtureId}>
                      {savedSheetLabel(s)}
                    </option>
                  ))}
              </select>
            </label>
            {currentFixtureId && (
              <div className="sw1-db__savedactions">
                {onClone && (
                  <button type="button" className="sw1-btn" onClick={onClone}>
                    Clone to new round
                  </button>
                )}
                {SHOW_EMBED && onCopyTeamEmbed && (
                  <button type="button" className="sw1-btn sw1-db__embedbtn" onClick={onCopyTeamEmbed}>
                    Copy this team's embed code
                  </button>
                )}
                {SHOW_EMBED && onCopyEmbed && (
                  <button type="button" className="sw1-btn sw1-db__embedbtn" onClick={onCopyEmbed}>
                    Copy auto-updating embed (latest for this grade)
                  </button>
                )}
                {onDeleteSheet && (
                  <button
                    type="button"
                    className="sw1-btn sw1-db__deletebtn"
                    onClick={() => onDeleteSheet(currentFixtureId)}
                  >
                    Delete this team
                  </button>
                )}
              </div>
            )}
          </div>
        )}

        {dbConfigured && (
          <p className="sw1-db__hint">
            Each round/date saves as its own team. Hit <strong>Save draft</strong> in the top
            bar to store the current sheet; pick a recent team above to reload and edit it.
          </p>
        )}
      </div>
      </details>

      {/* Match & branding */}
      <details name="sw1adm" className={`sw1-brand sw1-section sw1-section--start${showcase ? ' sw1-brand--showcase' : ''}`}>
        <summary><span className="sw1-starthere">Start here</span><span className="sw1-stepnum">1</span>Match &amp; branding{progress?.step1 ? <span className="sw1-tick">✓</span> : null}</summary>
        {onShowcase && (
          <label className="sw1-showcase-toggle">
            <input
              type="checkbox"
              checked={!!showcase}
              onChange={(e) => onShowcase(e.target.checked)}
            />
            <span>
              <strong>Showcase team — no opponent</strong>
              {/* Its own line now, so the leading space and brackets it needed
                  when it ran on inline are gone. */}
              <em>Team of the Century, Team of the Year… the Grade field becomes the title.</em>
            </span>
          </label>
        )}

        {!showcase && <ImportFromFixturesLadder clubName={club.name} onImport={onMatch} />}

        {onMatchTier && (
          <div className="sw1-vsstyle">
            <span className="sw1-vsstyle__label">Occasion</span>
            <div className="sw1-admin__modes">
              {([
                ['home', 'Home & away'],
                ['finals', 'Finals'],
                ['grand-final', 'Grand Final'],
              ] as [MatchTier, string][]).map(([key, label]) => (
                <button
                  key={key}
                  type="button"
                  className={`sw1-chip ${(matchTier ?? 'home') === key ? 'is-active' : ''}`}
                  onClick={() => onMatchTier(key)}
                >
                  {label}
                </button>
              ))}
            </div>
            <p className="sw1-vsstyle__hint">
              Finals and Grand Final add the struck plate to the header and swap the accent metal
              across the whole graphic. The plate uses whatever you typed in Round.
            </p>
            {onPlateText && (matchTier ?? 'home') !== 'home' && (
              <div className="sw1-plateedit">
                <label className="sw1-plateedit__row">
                  <span>Plate text</span>
                  <input
                    type="text"
                    maxLength={60}
                    value={plateTitle}
                    placeholder={matchTier === 'grand-final' ? 'Automatic: Grand Final, or 2026 Premiers after a win' : `Automatic: ${match.round?.trim() || 'the round'}`}
                    onChange={(e) => onPlateText(e.target.value, plateSubtitle)}
                  />
                </label>
                <label className="sw1-plateedit__row">
                  <span>Event line</span>
                  <input
                    type="text"
                    maxLength={90}
                    value={plateSubtitle}
                    placeholder="Optional, e.g. AFL Masters National Carnival · Newcastle 2026"
                    onChange={(e) => onPlateText(plateTitle, e.target.value)}
                  />
                </label>
                <p className="sw1-vsstyle__hint">
                  For tournaments and carnivals: type <strong>Premiers</strong> (or <strong>Champions</strong>) as the
                  plate text and the event in the second box. Leave both blank for the automatic wording.
                </p>
              </div>
            )}
          </div>
        )}

        {/* Final score: after the game, put the result in the header. A Grand
            Final the club won turns the plate into "Premiers". */}
        {!showcase && (
          <FinalScore
            club={club}
            match={match}
            matchTier={matchTier ?? 'home'}
            onMatch={onMatch}
            centreWord={centreWord}
            onCentreWord={onCentreWord}
            plateTitle={plateTitle}
          />
        )}

        {onVsStyle && (
          <div className="sw1-vsstyle">
            <span className="sw1-vsstyle__label">Centre "VS" style</span>
            <div className="sw1-admin__modes">
              <button
                type="button"
                className={`sw1-chip ${(vsStyle ?? 'chrome') === 'chrome' ? 'is-active' : ''}`}
                onClick={() => onVsStyle('chrome')}
              >
                Chrome ⚡
              </button>
              <button
                type="button"
                className={`sw1-chip ${vsStyle === 'split' ? 'is-active' : ''}`}
                onClick={() => onVsStyle('split')}
              >
                Two-tone split
              </button>
            </div>
            {onShowBolt && (
              <label className="sw1-staffedit__toggle">
                <input type="checkbox" checked={showBolt} onChange={(e) => onShowBolt(e.target.checked)} />
                Lightning bolt behind the letters
              </label>
            )}
          </div>
        )}

        <div className="sw1-brand__grid">
          <label><span className="sw1-step">1</span>Club<input value={club.name} onChange={(e) => onClub({ name: e.target.value })} /></label>
          <label className="sw1-hide-showcase"><span className="sw1-step">2</span>Opponent
            {/* A real dropdown (not a type-to-filter box): the whole opponent
                list is always visible. Each option carries its logo — directory
                clubs and past opponents alike — so picking one loads the right
                logo and clears any stale one. "Add a new opponent" switches to a
                text field where you can also save it (+ logo) below. */}
            {oppNew ? (
              <input
                value={match.opponent}
                placeholder="New opponent name"
                autoFocus
                onChange={(e) => onMatch({ opponent: e.target.value, opponentClubId: null })}
                onBlur={() => {
                  if (oppOptions.length > 0 && !match.opponent.trim()) setOppNew(false);
                }}
              />
            ) : (
              <select
                value={match.opponent}
                onChange={(e) => {
                  const v = e.target.value;
                  if (v === '__new__') {
                    onMatch({ opponent: '', opponentLogoUrl: null, opponentClubId: null });
                    setOppNew(true);
                    return;
                  }
                  const o = oppByName.get(v.trim().toLowerCase());
                  // Always set the logo to this opponent's (or null) so the
                  // previous opponent's logo never lingers.
                  onMatch({
                    opponent: v,
                    opponentLogoUrl: o?.logoUrl ?? null,
                    opponentClubId: o?.clubId ?? null,
                  });
                }}
              >
                <option value="">Select opponent…</option>
                {match.opponent.trim() &&
                  !oppByName.has(match.opponent.trim().toLowerCase()) && (
                    <option value={match.opponent}>{match.opponent}</option>
                  )}
                {oppOptions.map((o) => (
                  <option key={o.name} value={o.name}>{o.name}</option>
                ))}
                <option value="__new__">➕ Add a new opponent…</option>
              </select>
            )}
          </label>

          {/* Add a brand-new opponent inline (+ logo) when the typed name isn't saved */}
          {onAddOpponentClub && dbConfigured && match.opponent.trim() && !opponentSaved && (
            <div className="sw1-oppadd">
              <span className="sw1-oppadd__msg"><strong>{match.opponent.trim()}</strong> isn&rsquo;t saved yet — add it so its logo loads next time.</span>
              <label className="sw1-oppadd__logo">
                {addLogo ? <img src={addLogo} alt="" /> : 'Add logo'}
                <input
                  type="file"
                  accept="image/*"
                  onChange={async (e) => {
                    const f = e.target.files?.[0];
                    if (f) setAddLogo(await readAsDataUrl(f));
                    e.currentTarget.value = '';
                  }}
                />
              </label>
              <button
                type="button"
                className="sw1-btn sw1-btn--primary"
                disabled={addBusy}
                onClick={async () => {
                  const name = match.opponent.trim();
                  // Apply the crest to THIS match first, so the header updates
                  // immediately even if saving to the shared directory fails
                  // (e.g. an RLS insert block on opponent_clubs). The save below
                  // is best-effort and never blocks the logo.
                  if (addLogo) onMatch({ opponentLogoUrl: addLogo });
                  setOppNew(false);
                  setAddBusy(true);
                  try {
                    if (onAddOpponentClub) await onAddOpponentClub(name, addLogo);
                  } catch {
                    /* directory save failed — crest already applied to this match */
                  } finally {
                    setAddLogo(null);
                    setAddBusy(false);
                  }
                }}
              >
                {addBusy ? 'Adding…' : `Add "${match.opponent.trim()}"`}
              </button>
            </div>
          )}

          {onAddOpponentClub && dbConfigured && (
            <details className="sw1-oppdir">
              <summary>Opposition clubs ({opponentClubs.filter((c) => c.source === 'directory').length})</summary>
              <p className="sw1-oppdir__hint">
                Add the clubs you play against and their logos once — they then appear in the Opponent
                picker above for every round. (For the media officer / team manager.)
              </p>
              <div className="sw1-oppdir__add">
                <input
                  className="sw1-oppdir__name"
                  value={oppName}
                  placeholder="Opposition club name"
                  onChange={(e) => setOppName(e.target.value)}
                />
                <label className="sw1-oppdir__logo">
                  {oppLogo ? <img src={oppLogo} alt="" /> : 'Logo'}
                  <input
                    type="file"
                    accept="image/*"
                    onChange={async (e) => {
                      const f = e.target.files?.[0];
                      if (f) setOppLogo(await readAsDataUrl(f));
                      e.currentTarget.value = '';
                    }}
                  />
                </label>
                <button
                  type="button"
                  className="sw1-btn sw1-btn--primary"
                  disabled={!oppName.trim() || oppBusy}
                  onClick={async () => {
                    if (!oppName.trim() || !onAddOpponentClub) return;
                    setOppBusy(true);
                    setOppErr('');
                    try {
                      await onAddOpponentClub(oppName.trim(), oppLogo);
                      setOppName('');
                      setOppLogo(null);
                    } catch (e: any) {
                      setOppErr(e?.message || "That club couldn't be added. Try again.");
                    } finally {
                      setOppBusy(false);
                    }
                  }}
                >
                  {oppBusy ? 'Adding…' : 'Add club'}
                </button>
              </div>
              {oppErr && <p className="sw1-oppdir__err" role="alert">{oppErr}</p>}
              <ul className="sw1-oppdir__list">
                {opponentClubs.filter((c) => c.source === 'directory').length === 0 && (
                  <li className="sw1-oppdir__empty">No opposition clubs added yet.</li>
                )}
                {opponentClubs
                  .filter((c) => c.source === 'directory')
                  .map((c) => (
                    <li key={c.id}>
                      <span className="sw1-oppdir__crest">
                        {c.logoUrl ? <img src={c.logoUrl} alt="" /> : <span className="sw1-oppdir__noLogo">—</span>}
                      </span>
                      <span className="sw1-oppdir__cname">{c.name}</span>
                      {onDeleteOpponentClub && (
                        <button
                          type="button"
                          className="sw1-oppdir__del"
                          aria-label={`Remove ${c.name}`}
                          onClick={() => onDeleteOpponentClub(c.id)}
                        >
                          ✕
                        </button>
                      )}
                    </li>
                  ))}
              </ul>
            </details>
          )}
          {/* Home & away logos sit with the clubs they belong to (steps 1-2),
              not stranded at the bottom of the section. */}
        <div className="sw1-brand__logos">
          <label>Home logo
            <input type="file" accept="image/*" onChange={uploadLogo('home')} />
            {club.logoUrl ? (
              <span className="sw1-logoset"><img src={club.logoUrl} alt="" /> ✓ Current logo set — choose a file to replace</span>
            ) : (
              <span className="sw1-logoset sw1-logoset--empty">No logo yet</span>
            )}
          </label>
          <label>Away logo
            <input type="file" accept="image/*" onChange={uploadLogo('away')} />
            {match.opponentLogoUrl ? (
              <span className="sw1-logoset"><img src={match.opponentLogoUrl} alt="" /> ✓ Current logo set — choose a file to replace</span>
            ) : (
              <span className="sw1-logoset sw1-logoset--empty">No logo yet</span>
            )}
          </label>
        </div>


          <label className="sw1-hide-showcase"><span className="sw1-step">3</span>Round
            <select value={match.round} onChange={(e) => onMatch({ round: e.target.value })}>
              <option value="">Select round…</option>
              {match.round && !ROUND_OPTIONS.includes(match.round) && (
                <option value={match.round}>{match.round}</option>
              )}
              {ROUND_OPTIONS.map((r) => (
                <option key={r} value={r}>{r}</option>
              ))}
            </select>
          </label>
          <label><span className="sw1-step">4</span>{showcase ? 'Title' : 'Grade'}
            {gradeNew || (pastGrades.length === 0 && !match.grade.trim()) ? (
              <input
                value={match.grade}
                placeholder="e.g. Seniors, Reserves, U18"
                autoFocus={gradeNew}
                onChange={(e) => onMatch({ grade: e.target.value })}
                onBlur={() => {
                  if (pastGrades.length > 0 && !match.grade.trim()) setGradeNew(false);
                }}
              />
            ) : (
              <select
                value={match.grade}
                onChange={(e) => {
                  if (e.target.value === '__new__') {
                    onMatch({ grade: '' });
                    setGradeNew(true);
                  } else {
                    onMatch({ grade: e.target.value });
                  }
                }}
              >
                <option value="">Select grade…</option>
                {match.grade && !pastGrades.includes(match.grade) && (
                  <option value={match.grade}>{match.grade}</option>
                )}
                {pastGrades.map((g) => (
                  <option key={g} value={g}>{g}</option>
                ))}
                <option value="__new__">➕ Add a new grade…</option>
              </select>
            )}
          </label>
          <label><span className="sw1-step">5</span>Date<input
            type="date"
            value={match.date}
            onChange={(e) => onMatch({ date: e.target.value })}
            onClick={(e) => {
              // Open the calendar from a click anywhere on the field, not just the
              // little icon. showPicker() is a no-op/throw on older browsers, so guard it.
              try {
                (e.currentTarget as HTMLInputElement & { showPicker?: () => void }).showPicker?.();
              } catch {
                /* unsupported — the icon still works */
              }
            }}
          /></label>
          <label>
            <span className="sw1-step">6</span>Time
            <select value={match.time} onChange={(e) => onMatch({ time: e.target.value })}>
              {match.time && !TIME_OPTIONS.includes(match.time) && (
                <option value={match.time}>{match.time}</option>
              )}
              {TIME_OPTIONS.map((t) => (
                <option key={t} value={t}>
                  {t}
                </option>
              ))}
            </select>
          </label>
          <label className="sw1-brand__full"><span className="sw1-step">7</span>Venue
            {venueNew || (pastVenues.length === 0 && !match.venue.trim()) ? (
              <input
                value={match.venue}
                placeholder="e.g. Kardinia Park — Oval 2"
                autoFocus={venueNew}
                onChange={(e) => onMatch({ venue: e.target.value })}
                onBlur={() => {
                  if (pastVenues.length > 0 && !match.venue.trim()) setVenueNew(false);
                }}
              />
            ) : (
              <select
                value={match.venue}
                onChange={(e) => {
                  if (e.target.value === '__new__') {
                    onMatch({ venue: '' });
                    setVenueNew(true);
                  } else {
                    onMatch({ venue: e.target.value });
                  }
                }}
              >
                <option value="">Select venue…</option>
                {match.venue && !pastVenues.includes(match.venue) && (
                  <option value={match.venue}>{match.venue}</option>
                )}
                {pastVenues.map((v) => (
                  <option key={v} value={v}>{v}</option>
                ))}
                <option value="__new__">➕ Add a new venue…</option>
              </select>
            )}
          </label>
          <label className="sw1-brand__full">Competition / league<input value={match.competition ?? ''} onChange={(e) => onMatch({ competition: e.target.value })} placeholder="e.g. Eastern Football Netball League" /></label>
          <label className="sw1-brand__color">Primary<input type="color" value={club.primaryColor} onChange={(e) => onClub({ primaryColor: e.target.value })} /></label>
          <label className="sw1-brand__color">Secondary<input type="color" value={club.secondaryColor} onChange={(e) => onClub({ secondaryColor: e.target.value })} /></label>
          {progress?.coloursDefault && onColoursConfirmed && (
            <label className="sw1-brand__full sw1-brand__coloursok">
              <input type="checkbox" checked={!!coloursConfirmed} onChange={(e) => onColoursConfirmed(e.target.checked)} />{' '}
              Navy and gold are our real club colours
            </label>
          )}
        </div>

        {/* Competition / extra logos — its own collapsible action, separated from
            the Home/Away uploads so it reads as a distinct step. */}
        <details className="sw1-complogos" open>
          <summary className="sw1-complogos__summary">
            Competition / extra logos (top-right){competitionLogos.length > 0 ? ` · ${competitionLogos.length}` : ''}
          </summary>
          <label className="sw1-complogos__add">
            <input type="file" accept="image/*" multiple onChange={uploadCompetitionLogos} />
            <span className="sw1-admin__hint">Add your league/competition logo — or pop another sponsor's logo up here. Add as many as you like; they sit top-right of the header.</span>
          </label>
          {competitionLogos.length > 0 && (
            <div className="sw1-complogos__list">
              {competitionLogos.map((src, i) => (
                <div key={i} className="sw1-complogos__item">
                  <img src={src} alt="" />
                  <button
                    type="button"
                    className="sw1-complogos__del"
                    onClick={() => onRemoveCompetitionLogo?.(i)}
                    aria-label="Remove logo"
                  >
                    ✕
                  </button>
                </div>
              ))}
            </div>
          )}
        </details>

        <div className="sw1-sponsorpanel">
          <div className="sw1-sponsorpanel__head">
            <div>
              <strong><span className="sw1-stepnum sw1-stepnum--sm">4</span>Sponsor banner rotation{progress?.step4 ? <span className="sw1-tick">✓</span> : null}</strong>
              <span>Upload sold banner ads to rotate above the ground</span>
            </div>
          </div>

          {onHideSponsors && (
            <label className="sw1-showbanner">
              <input
                type="checkbox"
                checked={!hideSponsors}
                onChange={(e) => onHideSponsors(!e.target.checked)}
              />
              <span>
                <strong>Show sponsor banner</strong> — turn off to remove the whole strip from the graphic
              </span>
            </label>
          )}

          <label className="sw1-nosponsors">
            <input
              type="checkbox"
              checked={!!noSponsors}
              onChange={(e) => onNoSponsors?.(e.target.checked)}
            />
            No sponsors for this team
          </label>

          <p className="sw1-admin__hint sw1-admin__hint--links">
            Design banners at a <strong>6:1 ratio</strong> — e.g. <strong>1800 × 300&nbsp;px</strong> in
            Canva. The strip is always 6:1 and fills edge to edge, so a banner at any other ratio gets
            trimmed to fit. Keep the top-right corner clear for the &ldquo;Advertise with us&rdquo; tag.{' '}
            <a href={SPORTSWEB_BANNERS_URL} target="_blank" rel="noopener noreferrer">
              Want one done professionally? SportsWeb Australia banners from $25 →
            </a>
          </p>

          <div className="sw1-brand__logos">
            {rotating.map((s, i) => (
              <label key={i}>
                Banner {i + 1}
                <span className="sw1-sponsorpanel__row">
                  <input type="file" accept="image/*" onChange={uploadSponsor(i)} />
                  {s.bannerUrl && <span className="sw1-logoset__tag">✓ set</span>}
                  <button type="button" className="sw1-sponsorpanel__x" onClick={() => onRemoveSponsor(i)} title="Remove this banner slot">
                    ✕
                  </button>
                </span>
                {s.bannerUrl ? (
                  <img className="sw1-sponsorpanel__preview" src={s.bannerUrl} alt={`Banner ${i + 1} preview`} />
                ) : (
                  <span className="sw1-sponsorpanel__preview sw1-sponsorpanel__preview--empty">No banner yet</span>
                )}
                {onSponsorHref && (
                  <input
                    className="sw1-sponsorpanel__href"
                    type="url"
                    inputMode="url"
                    value={s.href ?? ''}
                    onChange={(e) => onSponsorHref(i, e.target.value)}
                    placeholder="Sponsor website (https://…) — banner links here"
                  />
                )}
              </label>
            ))}
          </div>

          <div className="sw1-sponsorpanel__controls">
            <button type="button" className="sw1-btn" onClick={onAddSponsor} disabled={rotating.length >= 5}>
              + Add banner slot {rotating.length >= 5 ? '(max 5)' : ''}
            </button>
            <label className="sw1-sponsorpanel__speed">
              Rotate every
              <select value={rotationMs} onChange={(e) => onRotationMs(Number(e.target.value))}>
                <option value={2500}>2.5s</option>
                <option value={3800}>3.8s</option>
                <option value={5000}>5s</option>
                <option value={8000}>8s</option>
              </select>
            </label>
          </div>

          {onAddSavedBanner && bannerLibrary.length > 0 && (
            <div className="sw1-bannerlib">
              <label className="sw1-bannerlib__add">
                Re-use a saved banner
                <select
                  value=""
                  disabled={rotating.length >= 5}
                  onChange={(e) => {
                    const b = bannerLibrary.find((x) => x.id === e.target.value);
                    if (b) onAddSavedBanner(b);
                    e.currentTarget.value = '';
                  }}
                >
                  <option value="">
                    {rotating.length >= 5 ? 'Rotation full (max 5)' : 'Add a saved banner…'}
                  </option>
                  {bannerLibrary
                    .filter((b) => b.id && !rotating.some((r) => r.id === b.id))
                    .map((b) => (
                      <option key={b.id} value={b.id}>{b.name || 'Untitled banner'}</option>
                    ))}
                </select>
              </label>
              <details className="sw1-bannerlib__manage">
                <summary>Manage saved banners ({bannerLibrary.length})</summary>
                <p className="sw1-admin__hint">
                  Your banners are kept here so you can redeploy them on any round. Deleting one
                  removes it from the library and from any sheet using it.
                </p>
                <div className="sw1-bannerlib__list">
                  {bannerLibrary.map((b) => (
                    <div key={b.id} className="sw1-bannerlib__item">
                      {b.bannerUrl ? (
                        <img src={b.bannerUrl} alt="" />
                      ) : (
                        <span className="sw1-bannerlib__noimg">{b.name || '—'}</span>
                      )}
                      <span className="sw1-bannerlib__name">{b.name || 'Untitled'}</span>
                      <button
                        type="button"
                        className="sw1-bannerlib__del"
                        title="Delete from library"
                        onClick={() => {
                          if (
                            b.id &&
                            window.confirm(
                              `Delete "${b.name || 'this banner'}" from your saved banners? It will be removed from any sheet using it.`,
                            )
                          ) {
                            onRemoveLibraryBanner?.(b.id);
                          }
                        }}
                      >
                        ✕
                      </button>
                    </div>
                  ))}
                </div>
              </details>
            </div>
          )}

          <div className="sw1-advertise">
            <label className="sw1-advertise__toggle">
              <input
                type="checkbox"
                checked={advertiseEnabled}
                onChange={(e) => onAdvertiseEnabled?.(e.target.checked)}
              />
              Show the &ldquo;Advertise with us&rdquo; tag on the banner
            </label>
            <label className="sw1-advertise__label">
              &ldquo;Advertise with us&rdquo; link
              <input
                className="sw1-sponsorpanel__href"
                type="text"
                inputMode="email"
                value={advertiseHref ?? ''}
                onChange={(e) => onAdvertiseHref?.(e.target.value)}
                placeholder="e.g. sponsorship@yourclub.com.au"
                disabled={!advertiseEnabled}
              />
            </label>
            <span className="sw1-admin__hint">
              Your club&rsquo;s email for sponsorship enquiries, or a web page starting https://.
              It&rsquo;s saved for your club, so every team uses it. The small &ldquo;Advertise with
              us&nbsp;&rarr;&rdquo; tag shows on the banner (public &amp; embed views) and links here.
              Leave it blank and the tag isn&rsquo;t shown.
            </span>
          </div>
        </div>

        {/* Background watermark behind the oval */}
        <div className="sw1-watermarkpanel">
          <strong>Background behind the oval</strong>
          <p className="sw1-admin__hint">The faint graphic shown behind the players. Show your <strong>club name or logo</strong>, a <strong>sponsor&rsquo;s name or logo</strong> &mdash; or choose <strong>Special round</strong> to type a note like <strong>ANZAC DAY</strong> or <strong>FINAL</strong>.</p>
          <div className="sw1-brand__grid">
            <label>
              Show
              <select
                value={wmSource}
                onChange={(e) => onWmSource(e.target.value as Props['wmSource'])}
              >
                <option value="clubName">Club name</option>
                <option value="clubLogo">Club logo</option>
                <option value="sponsorName">Sponsor name</option>
                <option value="sponsorLogo">Sponsor logo</option>
                <option value="specialRound">Special round (text)</option>
              </select>
            </label>
            {(wmSource === 'sponsorName' || wmSource === 'sponsorLogo' || wmSource === 'specialRound') && (
              <label>
                {wmSource === 'specialRound' ? 'Special round note' : 'Sponsor name'}
                <input
                  type="text"
                  value={wmSponsorName}
                  onChange={(e) => onWmSponsorName(e.target.value)}
                  placeholder={wmSource === 'specialRound' ? 'e.g. ANZAC DAY' : 'e.g. Riverton Motors'}
                />
              </label>
            )}
          </div>
          {wmSource === 'sponsorLogo' && (
            <label className="sw1-watermarkpanel__file">
              Sponsor logo {wmHasSponsorLogo ? '✓ uploaded' : ''}
              <input
                type="file"
                accept="image/*"
                onChange={async (e) => {
                  const f = e.target.files?.[0];
                  if (f) onWmSponsorLogo(await readAsDataUrl(f));
                }}
              />
            </label>
          )}
          <p className="sw1-admin__hint">Stays subtle/opaque behind the players.</p>
        </div>

        <p className="sw1-admin__hint">Uploaded logos &amp; banners are embedded, so they appear in the downloaded PNG too.</p>
      </details>

      <details name="sw1adm" className="sw1-section">
        <summary><span className="sw1-stepnum">2</span>Team Squad{progress?.step2 ? <span className="sw1-tick">✓</span> : null}</summary>

      <div className="sw1-admin__modes">
        {(['jumper', 'headshot', 'none'] as VisualMode[]).map((m) => (
          <button key={m} className={`sw1-chip ${visualMode === m ? 'is-active' : ''}`} onClick={() => onVisualMode(m)}>
            {m === 'jumper' ? 'Jumper' : m === 'headshot' ? 'Headshot' : 'No image'}
          </button>
        ))}
      </div>

      {/* Team jumper: ONE image for the whole side (used in Jumper mode). */}
      {onTeamJumper && (
        <div className="sw1-teamjumper">
          <div className="sw1-teamjumper__row">
            <label className="sw1-btn sw1-teamjumper__btn">
              {teamJumperUrl ? 'Replace team jumper' : 'Upload team jumper image'}
              <input type="file" accept="image/*" hidden onChange={uploadTeamJumper} />
            </label>
            {teamJumperUrl && (
              <>
                <img className="sw1-teamjumper__preview" src={teamJumperUrl} alt="Team jumper" />
                <button type="button" className="sw1-teamjumper__clear" onClick={() => onTeamJumper('')}>
                  Clear
                </button>
              </>
            )}
          </div>
          {/* Only once there's a real jumper to line up: the placeholder is
              already framed for the plate. */}
          {teamJumperUrl && onJumperOffset && (
            <ArtPositioner
              title="Position the jumper"
              value={{ ...(jumperOffset ?? { x: 0, y: 0 }), scale: jumperScale }}
              onChange={({ x, y, scale }) => {
                onJumperOffset({ x, y });
                if (onJumperScale && scale !== undefined) onJumperScale(scale);
              }}
              allowScale={!!onJumperScale}
              hint={
                <>
                  Drag the jumper, or tap the arrows, and set its size. This changes it on <strong>every player</strong>,
                  on the ground, the bench and the downloaded image.
                  {visualMode !== 'jumper' && (
                    <>
                      {' '}
                      Set the look above to <strong>Jumper</strong> to see it on the ground.
                    </>
                  )}
                </>
              }
            >
              <div className="sw1-slot sw1-jumperpos__slot">
                <PlayerPlate
                  player={samplePlayer ?? { id: 'jumper-preview', number: '7', name: 'Player Name' }}
                  visualMode="jumper"
                  teamJumperUrl={teamJumperUrl}
                  compact
                />
              </div>
            </ArtPositioner>
          )}
          <p className="sw1-admin__hint sw1-teamjumper__help">
            <span className="sw1-helpdot" title="How to get a jumper image" aria-hidden="true">i</span>
            <strong>Where do I get a jumper image?</strong> Ask your jumper supplier for a product shot, or reach out to us at SportsWeb and for a small fee we&rsquo;ll generate it for you. Best result: a <strong>square PNG with a see-through (transparent) background, about 600&times;600&nbsp;px</strong>. More in the Quick Start &amp; Help guide.
          </p>
          <p className="sw1-admin__hint">
            <strong>One jumper for the whole team</strong> — shown on every player when the mode above is set to
            <strong> Jumper</strong>. <strong>Headshots are per player</strong> — add them with each player's
            <strong> ✎ Edit</strong> button below (or bulk import with a photo URL).
          </p>
        </div>
      )}

      {/* Headshots: one position for the team, which each player can override
          from their own Edit. Only once there's a real photo to line up. */}
      {onHeadshotPosition && headshotSample && (
        <ArtPositioner
          title="Position headshots (whole team)"
          value={headshotPosition}
          onChange={onHeadshotPosition}
          allowScale
          hint={
            <>
              Moves and sizes <strong>every player's photo</strong>. If one player's photo was taken differently,
              fine-tune just them with their <strong>✎ Edit</strong> button in the squad below.
              {visualMode !== 'headshot' && (
                <>
                  {' '}
                  Set the look above to <strong>Headshot</strong> to see it on the ground.
                </>
              )}
            </>
          }
        >
          <div className="sw1-slot sw1-jumperpos__slot sw1-jumperpos__slot--headshot">
            {/* The team setting is previewed on a player with no override of their own. */}
            <PlayerPlate player={{ ...headshotSample, headshotPosition: null }} visualMode="headshot" compact />
          </div>
        </ArtPositioner>
      )}

      {/* Match-day staff: the coaches' box. Sits with the squad because it is the
          same question — who is here today — but it never touches the line-up. */}
      {onOfficial && (
        <div className="sw1-staffedit">
          <h4 className="sw1-staffedit__title">Match day staff</h4>
          <p className="sw1-admin__hint">
            The people in the coaches&rsquo; box. <strong>Leave a name blank to hide that role</strong> &mdash; the
            band only appears on the graphic once someone is named. Staff aren&rsquo;t players, so they have no
            number and never appear in the squad or on the ground.
          </p>
          {onShowStaff && (
            <label className="sw1-staffedit__toggle">
              <input type="checkbox" checked={showStaff} onChange={(e) => onShowStaff(e.target.checked)} />
              Show match day staff on the graphic
            </label>
          )}
          {OFFICIAL_ROLES.map((r) => (
            <label key={r.key} className="sw1-staffedit__row">
              <span className="sw1-staffedit__label">{r.label}</span>
              <input
                type="text"
                placeholder={r.key === 'runner' ? 'e.g. T. Ryan' : 'Full name'}
                value={(officials ?? []).find((o) => o.role === r.key)?.name ?? ''}
                onChange={(e) => onOfficial(r.key as OfficialRole, e.target.value)}
              />
            </label>
          ))}

          {onStaffShirt && (
            <div className="sw1-staffedit__shirts">
              {([
                { kind: 'polo' as const, url: poloImageUrl, label: 'club polo', who: 'Coach, assistant and team manager' },
                { kind: 'runner' as const, url: runnerImageUrl, label: "runner's top", who: 'Runner' },
              ]).map((sh) => (
                <div key={sh.kind} className="sw1-staffedit__shirt">
                  <label className="sw1-btn sw1-staffedit__btn">
                    {sh.url ? `Replace ${sh.label}` : `Upload ${sh.label}`}
                    <input type="file" accept="image/*" hidden onChange={uploadStaffShirt(sh.kind)} />
                  </label>
                  {sh.url && (
                    <>
                      <img className="sw1-teamjumper__preview" src={sh.url} alt="" />
                      <button type="button" className="sw1-teamjumper__clear" onClick={() => onStaffShirt(sh.kind, '')}>
                        Clear
                      </button>
                    </>
                  )}
                  <span className="sw1-admin__hint">{sh.who}</span>
                </div>
              ))}
              <p className="sw1-admin__hint">
                Optional. With nothing uploaded we draw a polo in <strong>your club colours</strong>, and a
                <strong> fluro top</strong> for the runner. Same as the jumper: a square PNG with a see-through
                background works best.
              </p>
            </div>
          )}

          {onStaffPosition && showStaff && visualMode !== 'none' && staffSample && (
            <ArtPositioner
              title="Position staff shirts"
              value={staffPosition}
              onChange={onStaffPosition}
              stage="staff"
              allowScale
              hint={
                <>
                  Moves and sizes the <strong>polos and the runner&rsquo;s top</strong> together. It doesn&rsquo;t touch
                  the players&rsquo; jumpers or headshots.
                </>
              }
            >
              <section className="sw1-staff sw1-jumperpos__staff" aria-hidden>
                <div className="sw1-staff__grid">
                  <StaffPerson
                    role={staffSample.role}
                    name={staffSample.name}
                    headshotUrl={staffSample.headshotUrl}
                    club={club}
                    visualMode={visualMode}
                    poloImageUrl={poloImageUrl}
                    runnerImageUrl={runnerImageUrl}
                  />
                </div>
              </section>
            </ArtPositioner>
          )}
        </div>
      )}

      {/* Player imagery: pro option + DIY guide. */}
      <a className="sw1-mediaday" href={CLICK_SPORTS_MEDIA_URL} target="_blank" rel="noopener noreferrer">
        <span className="sw1-mediaday__icon" aria-hidden="true">📸</span>
        <span className="sw1-mediaday__text">
          <strong>Get Click Sports Media to run a media day</strong>
          <span>High-quality headshots &amp; properly rendered jumper images — we operate Australia-wide →</span>
        </span>
      </a>
      <p className="sw1-admin__hint sw1-admin__hint--links">
        Doing your own?{' '}
        <a href={HEADSHOT_GUIDE_URL} target="_blank" rel="noopener noreferrer">See our headshot guide</a>{' '}
        for the right size, framing and background.
      </p>

      {AI_TEAM_ENTRY && (
        <AiTeamEntry
          clubId={clubId}
          players={players}
          location={squadLocation}
          onTakeOff={onTakeOff}
          onImport={onImport}
          onPatchPlayer={onPatchPlayer}
          onAddPlayer={onAddPlayer}
          onQuickPlace={onQuickPlace}
          onSetRole={onSetRole}
          onSetAvailability={onSetAvailability}
        />
      )}

      {VOICE_SELECTION && (
        <VoiceSelection
          players={players}
          onAddPlayer={onAddPlayer}
          onQuickPlace={onQuickPlace}
          onSetRole={onSetRole}
          onSetAvailability={onSetAvailability}
        />
      )}

      <p className="sw1-admin__hint">
        Your full squad. Tap a player to pick them up, then tap a field position or bench group (drag works on a computer). Set availability to move someone straight to Unavailable.
      </p>

      <div className="sw1-admin__buttons">
        <button
          className="sw1-btn"
          onClick={onLoadDemo}
          title="Loads the built-in example team (Riverton Hawks) so you can see a full line-up. This is just a demo — it doesn't touch your saved teams in the database."
        >
          Load example team
        </button>
        <button className="sw1-btn" onClick={onLoadBlank}>Clear selections</button>
        <button className="sw1-btn" onClick={() => setShowBulk((v) => !v)} aria-expanded={showBulk}>
          {showBulk ? 'Hide bulk import' : 'Bulk import'}
        </button>
      </div>

      {!showcase && onImportSW1 && SW1_CLUB && (
        <ImportFromSportsWebOne sw1ClubId={SW1_CLUB} grade={match.grade} players={players} onImport={onImportSW1} />
      )}

      {showBulk && (
        <div className="sw1-admin__bulk">
          <p className="sw1-admin__hint sw1-admin__hint--links">
            One player per line as <strong>number, name</strong> (the number is optional) — and optionally a headshot image
            URL as a third column. Paste straight from a spreadsheet (CSV) saved as
            <em> number, name, headshot URL</em>.{' '}
            <a href={BULK_IMPORT_GUIDE_URL} target="_blank" rel="noopener noreferrer">See the bulk-import guide →</a>
          </p>
          <textarea
            value={bulk}
            onChange={(e) => setBulk(e.target.value)}
            placeholder={'17, Jack Reardon, https://yourclub.com/photos/reardon.jpg\n10, Tom Wallis'}
          />
          <button className="sw1-btn" onClick={importRows}>Import players</button>
        </div>
      )}

      <div className="sw1-admin__add">
        <input value={num} onChange={(e) => setNum(e.target.value)} placeholder="No. (optional)" inputMode="numeric" />
        <input value={name} onChange={(e) => setName(e.target.value)} placeholder="Player name" />
        <button className="sw1-btn sw1-btn--primary" onClick={add}>Add</button>
      </div>
      {addMsg && (
        <p className={`sw1-addmsg ${addMsg.ok ? 'is-ok' : 'is-err'}`}>{addMsg.text}</p>
      )}

      <SquadList
        players={players}
        location={squadLocation}
        fieldSlots={fieldSlots}
        positions={positions}
        followers={followers}
        selectedPlayerId={selectedPlayerId}
        onSelect={onSelect}
        onSetAvailability={onSetAvailability}
        onSetRole={onSetRole}
        onQuickPlace={onQuickPlace}
        onRemovePlayer={onRemovePlayer}
        onSetPlayerImage={onSetPlayerImage}
        onUpdatePlayer={onUpdatePlayer}
        onSetPlayerPosition={onSetPlayerPosition}
        teamHeadshotPosition={headshotPosition}
        clubPlayers={clubPlayers}
        onAddClubPlayer={onAddClubPlayer}
      />
      </details>

      {/* Playing list — read-only summary of the on-field selections. Hidden for
          now, not removed: see SHOW_PLAYING_LIST in lib/config.ts to restore. */}
      {SHOW_PLAYING_LIST && (
        <details name="sw1adm" className="sw1-section">
          <summary><span className="sw1-stepnum">3</span>Playing list</summary>
          {playingList}
        </details>
      )}

      {/* Ins & Outs vs last week — admin reference only (never on the public graphic) */}
      <details name="sw1adm" className="sw1-section">
        <summary>Ins &amp; Outs vs last week</summary>
        {!dbConfigured ? (
          <p className="sw1-admin__hint">
            Connect the SportsWeb One database to compare rounds — this reads the previous
            saved round for this grade and shows who's changed.
          </p>
        ) : !insOuts ? (
          <div className="sw1-inouts">
            <p className="sw1-admin__hint">
              Save at least two rounds for this grade and the changes since the previous
              round will show here.
            </p>
            {onRefreshInsOuts && (
              <button type="button" className="sw1-btn" onClick={onRefreshInsOuts}>
                Check for last round
              </button>
            )}
          </div>
        ) : (
          <div className="sw1-inouts">
            <p className="sw1-inouts__vs">
              Compared with {insOuts.round ? <strong>{insOuts.round}</strong> : 'the previous round'}.
              Field + bench, excluding Unavailable.
            </p>
            <div className="sw1-inouts__cols">
              <div className="sw1-inouts__col">
                <span className="sw1-inouts__head sw1-inouts__head--in">
                  In <span className="sw1-inouts__count">{insOuts.ins.length}</span>
                </span>
                {insOuts.ins.length === 0 ? (
                  <span className="sw1-inouts__empty">No changes in</span>
                ) : (
                  insOuts.ins.map((p, i) => (
                    <span key={`in-${i}`} className="sw1-inouts__chip sw1-inouts__chip--in">
                      {p.number && <b>{p.number}</b>} {p.name}
                    </span>
                  ))
                )}
              </div>
              <div className="sw1-inouts__col">
                <span className="sw1-inouts__head sw1-inouts__head--out">
                  Out <span className="sw1-inouts__count">{insOuts.outs.length}</span>
                </span>
                {insOuts.outs.length === 0 ? (
                  <span className="sw1-inouts__empty">No changes out</span>
                ) : (
                  insOuts.outs.map((p, i) => (
                    <span key={`out-${i}`} className="sw1-inouts__chip sw1-inouts__chip--out">
                      {p.number && <b>{p.number}</b>} {p.name}
                    </span>
                  ))
                )}
              </div>
            </div>
            {onRefreshInsOuts && (
              <button type="button" className="sw1-btn sw1-inouts__refresh" onClick={onRefreshInsOuts}>
                Refresh
              </button>
            )}
          </div>
        )}
      </details>

      {/* Team Squad */}

    </aside>
  );
}
