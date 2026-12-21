import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { toPng } from 'html-to-image';
import type {
  ArtPosition,
  CentreWord,
  BenchArea,
  MatchTier,
  Official,
  Player,
  PlayerStatus,
  PositionKey,
  RenderMode,
  Sponsor,
  TeamSheetData,
  VisualMode,
  WatermarkSource,
} from '../types';
import { FIELD_SLOTS, FIELD_SLOTS_MOBILE, LINE_LABELS, BENCH_TITLES, FOLLOWER_LABELS } from '../lib/field';
import MatchHeader from './MatchHeader';
import MatchDayStaff from './MatchDayStaff';
import RotatingBanner from './RotatingBanner';
import Oval from './Oval';
import { preloadBackgroundRemoval } from '../lib/removeBg';
import PlayerPlate from './PlayerPlate';
import BenchZone from './BenchZone';
import StatusLegend from './StatusLegend';
import PlayingList from './PlayingList';
import AdminPanel from './AdminPanel';
import { CENTRED, isCentred } from './ArtPositioner';
import { ModuleMarquee } from './SportsWebModules';
import sportswebOneLogo from '../assets/sportsweb-one-logo.png';

/** Availability reasons (as opposed to role badges like captain/debut). */
const AVAIL_STATUSES: PlayerStatus[] = ['injured', 'concussion', 'personal', 'suspended'];
import {
  loadLatestTeamSheet,
  loadLatestForClubGrade,
  resolveClubIdFromSportsWeb,
  getClubEntitlement,
  loadTeamSheet,
  listSavedSheets,
  saveTeamSheet,
  deleteTeamSheet,
  loadPreviousSelections,
  listOpponentClubs,
  listClubPlayers,
  deleteLibraryBanner,
  addOpponentClub,
  deleteOpponentClub,
  loadClubBasics,
  EMPTY_REFS,
  type DbRefs,
  type SavedSheet,
  type PrevLineup,
  type PrevSelection,
  type OpponentClub,
  type ClubPlayer,
} from '../lib/source';
import { isSupabaseConfigured } from '../lib/supabase';
import { ADMIN_PARTNER_BANNER, AI_TEAM_ENTRY, PUBLIC_ASK, PUBLISH_TARGET_LABEL } from '../lib/config';
import AskWidget, { EDITOR_HELP, TEAM_ROUTES, teamChunks } from './AskWidget';
import AiKeyBar from './AiKeyBar';
import '../styles/teamsheet.css';

export interface TeamSheetProps {
  data: TeamSheetData;
  /** 'public' = read-only published graphic (default, no buttons — embed-ready). 'admin' = editable. */
  mode?: RenderMode;
  /** Embedded in an iframe — strips outer page chrome so it sits flush. */
  embed?: boolean;
  /** Pull the latest published team sheet from the database on first load. */
  autoLoad?: boolean;
}

let nextId = 1000;
const uid = () => `p${nextId++}`;

/** Increment a trailing number in a round label: "Round 7" → "Round 8". */
function bumpRound(r: string): string {
  const m = /(\d+)\s*$/.exec(r);
  if (!m) return r;
  return r.slice(0, m.index) + String(parseInt(m[1], 10) + 1);
}

/**
 * Pick black or white text for a given fill colour, by WCAG relative luminance.
 * Keeps labels readable on any club primary — including dark inks on dark fills.
 */
function readableOn(hex?: string | null): string {
  if (!hex) return '#ffffff';
  let h = hex.trim().replace('#', '');
  if (h.length === 3) h = h.split('').map((c) => c + c).join('');
  if (h.length !== 6 || /[^0-9a-fA-F]/.test(h)) return '#ffffff';
  const ch = (i: number) => {
    const c = parseInt(h.slice(i, i + 2), 16) / 255;
    return c <= 0.03928 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
  };
  const L = 0.2126 * ch(0) + 0.7152 * ch(2) + 0.0722 * ch(4);
  return L > 0.45 ? '#0b1220' : '#ffffff';
}

/** Relative luminance of a hex colour (or null if unparseable). */
function luminance(hex?: string | null): number | null {
  if (!hex) return null;
  let h = hex.trim().replace('#', '');
  if (h.length === 3) h = h.split('').map((c) => c + c).join('');
  if (h.length !== 6 || /[^0-9a-fA-F]/.test(h)) return null;
  const ch = (i: number) => {
    const c = parseInt(h.slice(i, i + 2), 16) / 255;
    return c <= 0.03928 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
  };
  return 0.2126 * ch(0) + 0.7152 * ch(2) + 0.0722 * ch(4);
}
/** WCAG contrast ratio between two hex colours (1 when either can't be parsed). */
function contrast(a?: string | null, b?: string | null): number {
  const la = luminance(a);
  const lb = luminance(b);
  if (la == null || lb == null) return 1;
  const hi = Math.max(la, lb) + 0.05;
  const lo = Math.min(la, lb) + 0.05;
  return hi / lo;
}
/**
 * Colour for the guernsey number, which sits on the primary-filled number tab.
 * Uses the club's SECONDARY accent (e.g. Richmond yellow on black) when it reads
 * clearly on the primary; otherwise falls back to the guaranteed-readable colour,
 * so clubs whose secondary is close to their primary still get a legible number.
 */
function numberOn(primary?: string | null, secondary?: string | null): string {
  return contrast(primary, secondary) >= 2.4 ? secondary || readableOn(primary) : readableOn(primary);
}

/** Level lines on desktop/tablet, staggered on phones. */
function useIsNarrow(bp = 760) {
  const [narrow, setNarrow] = useState(
    () => typeof window !== 'undefined' && window.innerWidth <= bp,
  );
  useEffect(() => {
    const onResize = () => setNarrow(window.innerWidth <= bp);
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, [bp]);
  return narrow;
}

/**
 * Followers are exactly three labelled slots — Ruck, Ruck Rover, Rover (indexes
 * 0/1/2). We store them as a fixed-length-3 array with '' for an empty slot, so a
 * player can be dropped straight into (say) Rover without first filling Ruck.
 * Older saves may hold a packed array; to3() normalises either shape.
 */
function to3(a?: string[]): string[] {
  return [a?.[0] ?? '', a?.[1] ?? '', a?.[2] ?? ''];
}

/**
 * A stable signature of just the embed-relevant content (line-up, roster,
 * match, sponsors, advertise tag). Compared against the last *published*
 * signature so the editor can warn when the draft is ahead of what the public
 * embed shows. Keys are sorted so equal content always yields an equal string.
 */
function buildSig(p: {
  positions: Record<string, string | undefined>;
  followers: string[];
  interchange: string[];
  emergencies: string[];
  unavailable: string[];
  players: Player[];
  clubName?: string;
  match?: { opponent?: string; grade?: string; round?: string; result?: import('../types').MatchResult };
  sponsors?: TeamSheetData['sponsors'];
  officials?: Official[];
}): string {
  const pos = p.positions || {};
  const posStr = Object.keys(pos).sort().map((k) => `${k}=${pos[k] ?? ''}`).join(',');
  const bench = [
    `f:${to3(p.followers).join('|')}`,
    `i:${(p.interchange || []).join('|')}`,
    `e:${(p.emergencies || []).join('|')}`,
    `u:${(p.unavailable || []).join('|')}`,
  ].join(';');
  const roster = (p.players || [])
    .map((pl) => `${pl.id}:${pl.number}:${pl.name}`)
    .sort()
    .join(',');
  const match = `${p.match?.opponent ?? ''}|${p.match?.grade ?? ''}|${p.match?.round ?? ''}|${p.match?.result?.show ? `${p.match.result.club.goals}.${p.match.result.club.behinds}-${p.match.result.opponent.goals}.${p.match.result.opponent.behinds}` : ''}`;
  const sp = p.sponsors || {};
  const adv = `${sp.advertiseEnabled !== false}|${sp.advertiseHref ?? ''}`;
  const rotating = JSON.stringify(sp.rotating ?? []);
  const staff = (p.officials ?? [])
    .filter((o) => o.name.trim())
    .map((o) => `${o.role}:${o.name.trim()}`)
    .sort()
    .join(',');
  return [posStr, bench, roster, p.clubName ?? '', match, adv, rotating, staff].join('##');
}

export default function TeamSheet({ data, mode = 'public', embed = false, autoLoad = false }: TeamSheetProps) {
  const admin = mode === 'admin';
  const isNarrow = useIsNarrow();
  const slots = isNarrow ? FIELD_SLOTS_MOBILE : FIELD_SLOTS;

  // The roster is stable; selection (the lineup) is the editable state.
  const [players, setPlayers] = useState<Player[]>(data.players);
  const [positions, setPositions] = useState<Partial<Record<PositionKey, string>>>(
    data.lineup.positions,
  );
  const [followers, setFollowers] = useState<string[]>(to3(data.lineup.followers));
  const [interchange, setInterchange] = useState<string[]>(data.lineup.interchange);
  const [emergencies, setEmergencies] = useState<string[]>(data.lineup.emergencies);
  const [unavailable, setUnavailable] = useState<string[]>(data.lineup.unavailable);

  /**
   * Undo for the line-up.
   *
   * Putting a player in the wrong spot is the easiest mistake to make here and,
   * until now, the only way back was to remember where they came from and move
   * them again -- and a swap moved TWO players, so you had to remember both.
   *
   * Only the line-up is tracked: positions, followers, interchange, emergencies
   * and unavailable. Not the squad, the match details or the branding -- those
   * are edited deliberately in their own fields, where an undo button sitting
   * over on the graphic toolbar would be a surprising thing to have reach in
   * and change.
   */
  type LineupSnapshot = {
    positions: Partial<Record<PositionKey, string>>;
    followers: string[];
    interchange: string[];
    emergencies: string[];
    unavailable: string[];
  };
  const [undoStack, setUndoStack] = useState<LineupSnapshot[]>([]);
  /** Capture the state BEFORE a change, so undo restores what was on screen. */
  function pushUndo() {
    setUndoStack((prev) => [
      // Twenty is plenty for "I just did that wrong" and keeps the memory bounded.
      ...prev.slice(-19),
      {
        positions: { ...positions },
        followers: [...followers],
        interchange: [...interchange],
        emergencies: [...emergencies],
        unavailable: [...unavailable],
      },
    ]);
  }
  // Ctrl/Cmd+Z as well as the button. Ignored while a field has focus, so it
  // never steals the browser's own undo from someone typing a player's name.
  // Fetch the background-removal model as soon as the editor opens. Measured
  // cold, the first cut-out took 47s -- ~35 of it just downloading the model --
  // which looked like a frozen button. Starting it here means it is usually in
  // hand before anyone picks a file, and it costs nothing if no one uploads.
  useEffect(() => {
    if (mode !== 'admin') return;
    void preloadBackgroundRemoval();
  }, [mode]);

  useEffect(() => {
    if (!admin) return;
    function onKey(e: KeyboardEvent) {
      if (!(e.key === 'z' || e.key === 'Z') || !(e.metaKey || e.ctrlKey) || e.shiftKey) return;
      const t = e.target as HTMLElement | null;
      if (t && (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName))) return;
      e.preventDefault();
      undoLastMove();
    }
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });

  function undoLastMove() {
    if (undoStack.length === 0) return;
    const last = undoStack[undoStack.length - 1];
    setPositions(last.positions);
    setFollowers(last.followers);
    setInterchange(last.interchange);
    setEmergencies(last.emergencies);
    setUnavailable(last.unavailable);
    // Drop whoever is held: after stepping back, the hand should be empty.
    setSelectedPlayerId(null);
    setUndoStack((prev) => prev.slice(0, -1));
  }

  const [visualMode, setVisualMode] = useState<VisualMode>('none');
  /**
   * Two different jobs, deliberately two states -- they were one, and that was
   * the bug that made placing a player leave them "in hand" so the next tap
   * moved the same player again instead of picking up a new one.
   *
   *  selectedPlayerId : the player currently PICKED UP. Drives placement and the
   *                     on-field highlight. Cleared the moment they are put down.
   *  focusedPlayerId  : the player whose card is pinned to the top of the squad.
   *                     Survives placement so you can keep working on them
   *                     (headshot, number, name) without hunting for them again.
   */
  const [selectedPlayerId, setSelectedPlayerId] = useState<string | null>(null);
  const [focusedPlayerId, setFocusedPlayerId] = useState<string | null>(null);

  /** Pick a player up: held for moving, and pinned for editing. */
  const holdPlayer = useCallback((id: string | null) => {
    setSelectedPlayerId(id);
    if (id) setFocusedPlayerId(id);
  }, []);

  /** Put a player down. They stay pinned, but your hand is empty again. */
  const releasePlayer = useCallback((id: string) => {
    setSelectedPlayerId(null);
    setFocusedPlayerId(id);
  }, []);

  // Branding/match details are editable in admin so a club can be set up live.
  const [club, setClub] = useState(data.club);
  const [match, setMatch] = useState(data.match);
  const [sponsors, setSponsors] = useState(data.sponsors);
  const [jumperImageUrl, setJumperImageUrl] = useState<string | undefined>(data.jumperImageUrl);
  const [jumperOffset, setJumperOffset] = useState<{ x: number; y: number }>(data.jumperOffset ?? { x: 0, y: 0 });
  const [jumperScale, setJumperScale] = useState<number>(data.jumperScale ?? 1);
  // The coaches' box. Staff are not players, so they live beside the line-up
  // rather than in the squad, and an unnamed role simply isn't drawn.
  const [officials, setOfficials] = useState<Official[]>(data.officials ?? []);
  const [poloImageUrl, setPoloImageUrl] = useState<string | undefined>(data.poloImageUrl);
  const [runnerImageUrl, setRunnerImageUrl] = useState<string | undefined>(data.runnerImageUrl);
  // Off hides the band without forgetting who was named.
  const [showStaff, setShowStaff] = useState<boolean>(data.showStaff ?? true);
  // Header: the word between the crests once the score shows, and the club's
  // own wording for the finals plate.
  const [centreWord, setCentreWord] = useState<CentreWord>(data.centreWord ?? 'result');
  const [plateTitle, setPlateTitle] = useState<string>(data.plateTitle ?? '');
  const [plateSubtitle, setPlateSubtitle] = useState<string>(data.plateSubtitle ?? '');
  const [showBolt, setShowBolt] = useState<boolean>(data.showBolt ?? true);
  // Where the pictures sit. The team's headshot position is the default every
  // player inherits; a player's own position (on the player) overrides it.
  const [headshotPosition, setHeadshotPosition] = useState<ArtPosition>(data.headshotPosition ?? CENTRED);
  const [staffPosition, setStaffPosition] = useState<ArtPosition>(data.staffPosition ?? CENTRED);
  const [competitionLogos, setCompetitionLogos] = useState<string[]>(data.competitionLogos ?? []);
  const [vsStyle, setVsStyle] = useState<'chrome' | 'split'>(data.vsStyle ?? 'chrome');
  const [matchTier, setMatchTier] = useState<MatchTier>(data.matchTier ?? 'home');
  const [showcase, setShowcase] = useState<boolean>(data.showcase ?? false);
  const [hideSponsors, setHideSponsors] = useState<boolean>(data.hideSponsors ?? false);
  // Turning showcase on defaults the sponsor banner off; it can be switched back on.
  const setShowcaseMode = (v: boolean) => {
    setShowcase(v);
    if (v) setHideSponsors(true);
  };
  // Opponent store: every other club on file, for the Match & branding dropdown.
  const [opponentClubs, setOpponentClubs] = useState<OpponentClub[]>([]);
  // Players from other teams at this club, for the opt-in cross-team search.
  const [clubPlayers, setClubPlayers] = useState<ClubPlayer[]>([]);

  // Background watermark behind the oval (club/sponsor name or logo).
  const [wmSource, setWmSource] = useState<WatermarkSource>('clubName');
  const [wmSponsorName, setWmSponsorName] = useState('');
  const [wmSponsorLogo, setWmSponsorLogo] = useState<string | null>(null);

  const playerMap = useMemo(() => new Map(players.map((p) => [p.id, p] as const)), [players]);

  const benchByArea: Record<BenchArea, string[]> = {
    followers,
    interchange,
    emergencies,
    unavailable,
  };

  const presentStatuses = useMemo(() => {
    const s = new Set<PlayerStatus>();
    // In public view the Unavailable group is hidden, so don't leak those
    // players' statuses (injured/suspended/…) through the legend either.
    const hidden = admin ? new Set<string>() : new Set(unavailable);
    players.forEach((p) => {
      if (hidden.has(p.id)) return;
      p.status?.forEach((st) => s.add(st));
    });
    return s;
  }, [players, unavailable, admin]);

  // ── selection mutations (admin only) ──────────────────────────────────────
  const setterFor: Record<BenchArea, React.Dispatch<React.SetStateAction<string[]>>> = {
    followers: setFollowers,
    interchange: setInterchange,
    emergencies: setEmergencies,
    unavailable: setUnavailable,
  };

  function clearEverywhere(id: string) {
    setPositions((prev) => {
      const next = { ...prev };
      (Object.keys(next) as PositionKey[]).forEach((k) => {
        if (next[k] === id) delete next[k];
      });
      return next;
    });
    (Object.keys(setterFor) as BenchArea[]).forEach((area) => {
      if (area === 'followers') {
        // Keep the three slots intact — just empty the one this player held.
        setFollowers((prev) => to3(prev).map((x) => (x === id ? '' : x)));
      } else {
        setterFor[area]((prev) => prev.filter((x) => x !== id));
      }
    });
  }

  type Loc =
    | { kind: 'field'; slot: PositionKey }
    | { kind: 'bench'; area: BenchArea }
    | { kind: 'none' };

  function locate(id: string): Loc {
    for (const k of Object.keys(positions) as PositionKey[]) {
      if (positions[k] === id) return { kind: 'field', slot: k };
    }
    for (const area of Object.keys(setterFor) as BenchArea[]) {
      const arr = { followers, interchange, emergencies, unavailable }[area];
      if (arr.includes(id)) return { kind: 'bench', area };
    }
    return { kind: 'none' };
  }

  /** Strip any availability tag (injured/etc.) without touching placement. */
  function clearAvailTag(id: string) {
    setPlayers((prev) =>
      prev.map((p) => {
        if (p.id !== id) return p;
        const roles = (p.status ?? []).filter((s) => !AVAIL_STATUSES.includes(s));
        return { ...p, status: roles.length ? roles : undefined };
      }),
    );
  }

  /**
   * When a flagged player is pulled out of Unavailable into the line-up, ask
   * first, then clear their availability tag. Returns false to cancel the move.
   */
  function confirmLeaveUnavailable(id: string): boolean {
    if (!unavailable.includes(id)) return true;
    const p = players.find((x) => x.id === id);
    const reason = (p?.status ?? []).find((s) => AVAIL_STATUSES.includes(s));
    const label = reason ? reason.charAt(0).toUpperCase() + reason.slice(1) : 'unavailable';
    const ok = window.confirm(
      `${p?.name ?? 'This player'} is marked ${label}. Move them into the line-up and clear that status?`,
    );
    if (ok) clearAvailTag(id);
    return ok;
  }

  /**
   * Move a player into a field slot. If the slot is occupied, the two players
   * SWAP (the occupant moves to the dragged player's old slot) when the dragged
   * player came from another field slot — otherwise the occupant is freed back
   * to the team list. This is the behaviour the index.html prototype used.
   */
  function placeIntoSlot(slot: PositionKey, id: string) {
    if (!confirmLeaveUnavailable(id)) return;
    pushUndo();
    const from = locate(id);
    // Moving a player who is already on the ground is the ordinary act of picking
    // your side, not a mistake to guard against — the swap below already does the
    // right thing, so it needs no confirmation.
    setPositions((prev) => {
      const next = { ...prev };
      const occupant = next[slot] ?? null;
      (Object.keys(next) as PositionKey[]).forEach((k) => {
        if (next[k] === id) delete next[k];
      });
      next[slot] = id;
      if (occupant && occupant !== id && from.kind === 'field' && from.slot !== slot) {
        next[from.slot] = occupant; // swap
      }
      return next;
    });
    if (from.kind === 'bench') {
      if (from.area === 'followers') {
        setFollowers((prev) => to3(prev).map((x) => (x === id ? '' : x)));
      } else {
        setterFor[from.area]((prev) => prev.filter((x) => x !== id));
      }
    }
    releasePlayer(id);
  }

  function assignToArea(area: BenchArea, id: string) {
    // Pulling someone out of Unavailable into a playing group: confirm + clear tag.
    if (area !== 'unavailable' && !confirmLeaveUnavailable(id)) return;
    pushUndo();
    clearEverywhere(id);
    if (area === 'followers') {
      // Generic follower drop with no specific slot → first free of Ruck/RR/Rover.
      setFollowers((prev) => {
        const a = to3(prev);
        const i = a.findIndex((x) => !x);
        if (i >= 0) a[i] = id;
        return a;
      });
    } else {
      setterFor[area]((prev) => [...prev, id]);
    }
    releasePlayer(id);
  }

  /** Place a player into a specific follower slot (0 Ruck / 1 Ruck Rover / 2 Rover). */
  function placeFollower(idx: number, id: string) {
    if (!confirmLeaveUnavailable(id)) return;
    pushUndo();
    clearEverywhere(id);
    setFollowers((prev) => {
      const a = to3(prev).map((x) => (x === id ? '' : x));
      a[idx] = id;
      return a;
    });
    releasePlayer(id);
  }

  /** Quick-place from the squad list dropdown: a field position, a follower slot, or a bench group. */
  function quickPlace(
    id: string,
    target: PositionKey | 'interchange' | 'emergencies' | 'followers' | 'follower0' | 'follower1' | 'follower2',
  ) {
    if (target === 'follower0' || target === 'follower1' || target === 'follower2') {
      placeFollower(Number(target.slice(-1)), id);
    } else if (target === 'interchange' || target === 'emergencies' || target === 'followers') {
      assignToArea(target, id);
    } else {
      placeIntoSlot(target, id);
    }
  }

  function loadBlank() {
    if (
      lineupFilledCount() > 0 &&
      !window.confirm('Clear all on-field and bench selections? Your squad list stays intact.')
    )
      return;
    pushUndo();
    setPositions({});
    setFollowers([]);
    setInterchange([]);
    setEmergencies([]);
    setUnavailable([]);
  }

  /**
   * Start a fresh team for a new round: clear the selections and the match round /
   * opponent / date, keep the squad and club branding, and reset the DB refs so the
   * next Save creates a new saved team instead of overwriting the last one.
   */
  function startNewTeam() {
    if (
      (lineupFilledCount() > 0 || players.length > 0) &&
      !window.confirm('Start a new team? This clears the current squad, selections and match round so you can build the next one from scratch — your club branding stays. (Saved teams in the database are not touched.)')
    )
      return;
    setPlayers([]);
    setPositions({});
    setFollowers([]);
    setInterchange([]);
    setEmergencies([]);
    setUnavailable([]);
    setMatch((m) => ({ ...m, round: '', opponent: '', date: '', result: undefined }));
    setSelectedPlayerId(null);
    // Same club, new team: keep the club id so the save lands under this club (18 Dec 2026).
    setDbRefs((r) => ({ ...EMPTY_REFS, clubId: r.clubId }));
    setDbState('idle');
    setDbMsg('');
  }

  function lineupFilledCount() {
    return (
      Object.values(positions).filter(Boolean).length +
      followers.filter(Boolean).length +
      interchange.length +
      emergencies.length +
      unavailable.length
    );
  }

  // The on-field 18 = 15 field positions + 3 followers (ruck/ruck-rover/rover).
  function startersPlaced(): number {
    return Object.values(positions).filter(Boolean).length + followers.filter(Boolean).length;
  }
  // Warn once before producing/sharing/publishing an under-strength sheet.
  // Returns true to proceed, false if the user backs out.
  function confirmStarters(): boolean {
    const n = startersPlaced();
    if (n >= 18) return true;
    return window.confirm(
      `Heads up — only ${n} of the 18 on-field spots are filled (15 field positions + 3 followers). Are you sure you want to continue?`,
    );
  }

  function loadDemo() {
    if (
      lineupFilledCount() > 0 &&
      !window.confirm(
        'Load the built-in example team? This replaces the current squad, match details and selections with the demo — it does NOT touch your saved teams in the database.',
      )
    )
      return;
    // Load the whole bundled example (players, club, match, sponsors, line-up) so
    // it's self-consistent — and treat it as a fresh, unsaved team so a later Save
    // creates a new record rather than overwriting whatever was last loaded.
    // The example's players and match, but THIS club's name, colours and logo: a save
    // goes to the open club by id, so it must not rename it to the demo club (18 Dec 2026;
    // on 27 Oct a Dookie draft was saved as "Riverton Hawks").
    applyData(dbRefs.clubId ? { ...data, club } : data);
    setDbRefs((r) => ({ ...EMPTY_REFS, clubId: r.clubId }));
    setDbState('idle');
    setDbMsg('');
  }

  // ── SportsWeb One database (Supabase) ─────────────────────────────────────
  const [linkError, setLinkError] = useState<string | null>(null);
  const [dbState, setDbState] = useState<'idle' | 'loading' | 'saving' | 'ok' | 'error'>('idle');
  // Public/embed views shouldn't flash the bundled sample before the real team
  // loads — hold rendering until the first DB load settles.
  const gateRender = autoLoad && mode !== 'admin';
  const [booted, setBooted] = useState(!gateRender);
  const [dbMsg, setDbMsg] = useState('');
  // Save and publish results shown right under the buttons (Carson, 27 Oct 2026: a publish was refused and the only
  // message sat in the folded "New & Saved teams" panel, so it looked saved).
  const [saveNote, setSaveNote] = useState<{ tone: 'ok' | 'err'; text: string } | null>(null);
  // Restore offer for a sheet kept on this device that never reached the database.
  const [unsaved, setUnsaved] = useState<{ at: number; data: TeamSheetData } | null>(null);
  const localKey = useMemo(() => {
    const qp = new URLSearchParams(window.location.search);
    return `sw1-lineups-unsaved:${qp.get('sw1club') || qp.get('club') || 'local'}`;
  }, []);
  const [dbRefs, setDbRefs] = useState<DbRefs>(EMPTY_REFS);
  // Signature of the currently *published* team; null = nothing published yet.
  const [publishedSig, setPublishedSig] = useState<string | null>(null);
  // Live signature of the editor's embed-relevant content (updates as you edit).
  const currentSig = useMemo(
    () =>
      buildSig({
        positions,
        followers,
        interchange,
        emergencies,
        unavailable,
        players,
        clubName: club?.name,
        match,
        sponsors,
        officials,
      }),
    [positions, followers, interchange, emergencies, unavailable, players, club, match, sponsors, officials],
  );
  // Draft-vs-live status for the toolbar flag. 'none' = nothing to publish to.
  const publishStatus: 'none' | 'never' | 'stale' | 'live' = !(
    isSupabaseConfigured && !!dbRefs.fixtureId
  )
    ? 'none'
    : publishedSig === null
    ? 'never'
    : currentSig !== publishedSig
    ? 'stale'
    : 'live';

  // "Progress you can feel": the five things that make a team ready. Each ticks
  // only when genuinely satisfied, so the checklist never lies.
  const [noSponsors, setNoSponsors] = useState(false);
  // A club whose real colours ARE the starting navy and gold says so with a tick
  // box (the database starts every club on those colours, so "saved" can't tell
  // them apart). Remembered per club on this device.
  const coloursOkKey = `sw1-colours-ok:${dbRefs.clubId ?? club.name}`;
  const [coloursConfirmed, setColoursConfirmedState] = useState(false);
  useEffect(() => {
    try { setColoursConfirmedState(localStorage.getItem(coloursOkKey) === '1'); } catch { /* private mode */ }
  }, [coloursOkKey]);
  const setColoursConfirmed = (v: boolean) => {
    setColoursConfirmedState(v);
    try { v ? localStorage.setItem(coloursOkKey, '1') : localStorage.removeItem(coloursOkKey); } catch { /* private mode */ }
  };
  const progress = (() => {
    const DEF_P = '#0c2340'; // sample default navy
    const DEF_S = '#f5b301'; // sample default gold
    const coloursDefault =
      (club.primaryColor || '').toLowerCase() === DEF_P &&
      (club.secondaryColor || '').toLowerCase() === DEF_S;
    const coloursSet = !coloursDefault || coloursConfirmed;
    const realBanners = (sponsors?.rotating ?? []).filter(
      (s) => s.bannerUrl || s.logoUrl || (s.name && !/^banner \d+$/i.test(s.name.trim())),
    ).length;
    const step1 = showcase
      ? !!club.name.trim() && !!match.grade.trim() && coloursSet
      : !!club.name.trim() && !!match.opponent.trim() && !!match.round.trim() && coloursSet;
    const step2 = players.length > 0;
    const step3 = startersPlaced() >= 18;
    const step4 = realBanners > 0 || noSponsors || hideSponsors;
    // Publish is the culmination: it only counts when everything before it is
    // done AND the live page matches the current team. Editing a published team
    // (status 'stale') correctly un-ticks it until you re-publish — so the bar
    // never shows the impossible "published but no side picked" state.
    const step5 = publishStatus === 'live' && step1 && step2 && step3 && step4;
    const done = [step1, step2, step3, step4, step5].filter(Boolean).length;
    return { step1, step2, step3, step4, step5, done, total: 5, coloursDefault };
  })();
  const [savedSheets, setSavedSheets] = useState<SavedSheet[]>([]);
  const [copyMsg, setCopyMsg] = useState('');
  const [shareOpen, setShareOpen] = useState(false);
  // "Ins & Outs vs last week" — a snapshot of the previous round's named side.
  // The live diff against the current selections is computed in a useMemo below.
  const [prevWeek, setPrevWeek] = useState<PrevLineup | null>(null);

  function refreshPrevWeek(clubId: string | null, grade: string, fixtureId: string | null) {
    // Admin-only — the Ins & Outs panel lives in AdminPanel, so a public embed was
    // paying for this read and rendering none of it.
    if (mode !== 'admin' || !clubId) {
      setPrevWeek(null);
      return;
    }
    loadPreviousSelections(clubId, grade, fixtureId)
      .then(setPrevWeek)
      .catch(() => {
        /* best-effort; comparison panel simply stays empty */
      });
  }

  function refreshSavedSheets(clubId: string | null) {
    // Admin-only — the recall picker lives in AdminPanel. A public embed was
    // downloading the club's whole fixture list on boot, and every row carries an
    // opponent logo stored as a base64 data URL (~31MB for Geelong), to show none
    // of it.
    if (mode !== 'admin' || !clubId) {
      setSavedSheets([]);
      return;
    }
    listSavedSheets(clubId)
      .then(setSavedSheets)
      .catch(() => {
        /* best-effort; recall list stays as-is */
      });
  }

  function applyData(d: TeamSheetData) {
    setPlayers(d.players);
    setPositions(d.lineup.positions);
    setFollowers(to3(d.lineup.followers));
    setInterchange(d.lineup.interchange);
    setEmergencies(d.lineup.emergencies);
    setUnavailable(d.lineup.unavailable);
    setClub(d.club);
    setMatch(d.match);
    setSponsors(d.sponsors);
    if (d.visualMode) setVisualMode(d.visualMode);
    if (d.watermarkSource) setWmSource(d.watermarkSource);
    setWmSponsorName(d.watermarkText ?? '');
    setWmSponsorLogo(d.watermarkLogoUrl ?? null);
    setJumperImageUrl(d.jumperImageUrl);
    setJumperOffset(d.jumperOffset ?? { x: 0, y: 0 });
    setJumperScale(d.jumperScale ?? 1);
    setOfficials(d.officials ?? []);
    setPoloImageUrl(d.poloImageUrl);
    setRunnerImageUrl(d.runnerImageUrl);
    setShowStaff(d.showStaff ?? true);
    setCentreWord(d.centreWord ?? 'result');
    setPlateTitle(d.plateTitle ?? '');
    setPlateSubtitle(d.plateSubtitle ?? '');
    setShowBolt(d.showBolt ?? true);
    setHeadshotPosition(d.headshotPosition ?? CENTRED);
    setStaffPosition(d.staffPosition ?? CENTRED);
    setCompetitionLogos(d.competitionLogos ?? []);
    if (d.vsStyle) setVsStyle(d.vsStyle);
    setMatchTier(d.matchTier ?? 'home');
    setShowcase(d.showcase ?? false);
    setHideSponsors(d.hideSponsors ?? false);
    setSelectedPlayerId(null);
  }

  function currentData(): TeamSheetData {
    return {
      club,
      match,
      sponsors,
      players,
      lineup: { positions, followers, interchange, emergencies, unavailable },
      watermark: data.watermark,
      visualMode,
      watermarkSource: wmSource,
      watermarkText: wmSponsorName || undefined,
      watermarkLogoUrl: wmSponsorLogo || undefined,
      jumperImageUrl,
      jumperOffset: jumperOffset.x || jumperOffset.y ? jumperOffset : undefined,
      jumperScale: jumperScale !== 1 ? jumperScale : undefined,
      officials,
      poloImageUrl,
      runnerImageUrl,
      showStaff: showStaff ? undefined : false,
      centreWord: centreWord === 'vs' ? 'vs' : undefined,
      plateTitle: plateTitle.trim() || undefined,
      plateSubtitle: plateSubtitle.trim() || undefined,
      showBolt: showBolt ? undefined : false,
      headshotPosition: isCentred(headshotPosition) ? undefined : headshotPosition,
      staffPosition: isCentred(staffPosition) ? undefined : staffPosition,
      vsStyle,
      matchTier,
      showcase,
      hideSponsors,
      competitionLogos,
    };
  }

  // Keep the sheet on this device as it changes, so a refresh or a refused save never loses it (Carson, 27 Oct 2026:
  // "the line up most recently entered should hold"). Cleared once a save succeeds.
  const loadedOnce = useRef(false);
  const baselineSig = useRef<string | null>(null);
  useEffect(() => {
    if (mode !== 'admin') return;
    if (!loadedOnce.current) { baselineSig.current = currentSig; return; }
    if (currentSig === baselineSig.current) return;
    const t = window.setTimeout(() => {
      try { localStorage.setItem(localKey, JSON.stringify({ at: Date.now(), sig: currentSig, data: currentData() })); }
      catch { /* too big for this device's storage (photos) - the database save still works */ }
    }, 800);
    return () => window.clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [currentSig, mode]);

  async function loadFromDatabase() {
    setDbState('loading');
    setDbMsg('');
    try {
      // Public + embed views only ever show a published team; the editor sees drafts.
      const publishedOnly = mode !== 'admin';
      const qp = new URLSearchParams(window.location.search);
      const fixtureParam = qp.get('fixture');
      const gradeParam = qp.get('grade');
      // ?sw1club is a SportsWeb One club id, meaningless to this app until it has
      // been linked, so it resolves to our own club id first.
      const sw1Param = qp.get('sw1club');
      let clubParam = qp.get('club');
      if (!clubParam && sw1Param) {
        clubParam = await resolveClubIdFromSportsWeb(sw1Param);
        if (!clubParam) {
          // Deliberately not falling through to "latest from any club": a club
          // arriving from SportsWeb One must never be shown someone else's team.
          const msg =
            "This club isn't linked to Team Line-Ups yet, so there's nothing to show. " +
            'Create the club here first, then link it from SportsWeb One.';
          setDbState('error');
          setDbMsg(msg);
          // dbMsg only renders inside the admin panel, so the public and embed
          // views need their own signal or they keep showing the demo team.
          setLinkError(msg);
          return;
        }
      }
      // Embed-by-club+grade auto-updates each round; ?fixture pins one team; else latest.
      const res = clubParam
        ? await loadLatestForClubGrade(clubParam, gradeParam, { publishedOnly })
        : fixtureParam
        ? await loadTeamSheet(fixtureParam, { publishedOnly })
        : await loadLatestTeamSheet({ publishedOnly });
      if (!res) {
        setDbState('ok'); // an empty club is not an error - no red box
        // A known club with no saved team yet: start as that club (its name, colours, logo) and
        // remember its id, so the first save lands under it - not under the sample sheet's club
        // name (27 Oct 2026: a Dookie test draft was saved as "Riverton Hawks").
        if (clubParam) {
          const basics = await loadClubBasics(clubParam);
          if (basics) setClub((c) => ({ ...c, ...basics }));
          setDbRefs({ ...EMPTY_REFS, clubId: clubParam });
        }
        // Plain words for the club (Carson, 27 Oct 2026): "Run seed.sql" meant nothing to a team manager.
        setDbMsg(
          clubParam
            ? 'No teams saved for this club yet. Build one below and press Save draft - it will be here next time.'
            : 'No teams saved yet. Build one below and press Save draft - it will be here next time.',
        );
        return;
      }
      applyData(res.data);
      setDbRefs(res.refs);
      // Baseline the published signature: if the loaded line-up is the live one,
      // the draft starts in sync; if it's a draft (or none), flag as unpublished.
      setPublishedSig(
        res.refs.published
          ? buildSig({
              positions: res.data.lineup.positions as Record<string, string | undefined>,
              followers: res.data.lineup.followers,
              interchange: res.data.lineup.interchange,
              emergencies: res.data.lineup.emergencies,
              unavailable: res.data.lineup.unavailable,
              players: res.data.players,
              clubName: res.data.club?.name,
              match: res.data.match,
              sponsors: res.data.sponsors,
              officials: res.data.officials,
            })
          : null,
      );
      refreshSavedSheets(res.refs.clubId);
      refreshPrevWeek(res.refs.clubId, res.data.match.grade, res.refs.fixtureId);
      setDbState('ok');
      setDbMsg(`Loaded ${res.data.club.name} vs ${res.data.match.opponent} from the database.`);
    } catch (err: any) {
      console.error('Database load failed', err);
      setDbState('error');
      setDbMsg(err?.message ?? 'Could not reach the database.');
    } finally {
      setBooted(true);
      // A sheet kept on this device that never reached the database: offer it back.
      if (mode === 'admin') {
        try {
          const raw = localStorage.getItem(localKey);
          const kept = raw ? (JSON.parse(raw) as { at: number; data: TeamSheetData }) : null;
          if (kept?.data) setUnsaved({ at: kept.at, data: kept.data });
        } catch { /* nothing kept, or unreadable */ }
        // Start keeping copies only once what was loaded has settled, so loading itself never counts as a change.
        window.setTimeout(() => { loadedOnce.current = true; }, 1200);
      }
    }
  }

  // Recall a specific saved team (round/date) from the picker.
  async function loadSheet(fixtureId: string) {
    if (
      lineupFilledCount() > 0 &&
      !window.confirm('Load this saved team? It replaces your current on-field and bench selections.')
    )
      return;
    setDbState('loading');
    setDbMsg('');
    try {
      const res = await loadTeamSheet(fixtureId);
      applyData(res.data);
      setDbRefs(res.refs);
      refreshSavedSheets(res.refs.clubId);
      refreshPrevWeek(res.refs.clubId, res.data.match.grade, res.refs.fixtureId);
      setDbState('ok');
      setDbMsg(`Loaded ${res.data.match.round || 'team'} · ${res.data.match.grade}.`);
    } catch (err: any) {
      console.error('Database load failed', err);
      setDbState('error');
      setDbMsg(err?.message ?? 'Could not load that team.');
    }
  }

  // Copy a ready-to-paste embed snippet for the currently loaded/saved team.
  // A "Custom HTML" block needs real markup, not a bare URL (a bare URL just
  // shows as text — which is exactly what was happening). So we hand over a full
  // <iframe> plus a tiny listener that resizes it to the line-up's height, with
  // a sensible fallback height in case the host strips the script.
  function copyEmbedCode() {
    const clubId = dbRefs.clubId;
    if (!clubId) {
      setDbMsg('Save this team first — then you can copy its embed code.');
      return;
    }
    // Embed by club + grade so the page auto-updates each round: it always shows
    // whatever is currently PUBLISHED for this grade, with no code change weekly.
    const grade = match.grade?.trim();
    const params = new URLSearchParams({ embed: '1', client: 'sportsweb', club: clubId });
    if (grade) params.set('grade', grade);
    const src = `${window.location.origin}/?${params.toString()}`;
    const frameId = `sw1-lineup-${clubId.slice(0, 8)}${grade ? '-' + grade.toLowerCase().replace(/\s+/g, '') : ''}`;
    const code =
      `<iframe id="${frameId}" src="${src}" title="Team line-up" loading="lazy" ` +
      `scrolling="no" height="900" style="width:100%;border:0;display:block;overflow:hidden"></iframe>\n` +
      // e.source check is load-bearing: postMessage reaches EVERY listener on the
      // page, so with several line-ups embedded together each script used to
      // resize ITS iframe to whatever height the last one happened to report.
      // All four on geelongaflmasters.com.au sat at an identical 1596px, and the
      // tallest team had its emergencies cut off. Only act on our own frame.
      `<script>(function(){var id="${frameId}";window.addEventListener("message",function(e){` +
      `var f=document.getElementById(id);if(!f||e.source!==f.contentWindow)return;` +
      `if(e&&e.data&&e.data.type==="sw1-embed-height"){f.style.height=e.data.height+"px";}});})();</script>`;
    navigator.clipboard?.writeText(code).then(
      () => setDbMsg('Embed code copied — it auto-updates each round when you Publish. Paste it into a Custom HTML block.'),
      () => setDbMsg(code),
    );
  }

  // Per-team embed: pinned to THIS fixture, so each published team gets its own
  // code (what you want when embedding specific teams on a sample site tonight).
  function copyTeamEmbedCode() {
    const id = dbRefs.fixtureId;
    if (!id) {
      setDbMsg('Save this team first — then you can copy its embed code.');
      return;
    }
    const src = `${window.location.origin}/?embed=1&client=sportsweb&fixture=${id}`;
    const frameId = `sw1-lineup-${id.slice(0, 8)}`;
    const code =
      `<iframe id="${frameId}" src="${src}" title="Team line-up" loading="lazy" ` +
      `scrolling="no" height="900" style="width:100%;border:0;display:block;overflow:hidden"></iframe>\n` +
      // e.source check is load-bearing: postMessage reaches EVERY listener on the
      // page, so with several line-ups embedded together each script used to
      // resize ITS iframe to whatever height the last one happened to report.
      // All four on geelongaflmasters.com.au sat at an identical 1596px, and the
      // tallest team had its emergencies cut off. Only act on our own frame.
      `<script>(function(){var id="${frameId}";window.addEventListener("message",function(e){` +
      `var f=document.getElementById(id);if(!f||e.source!==f.contentWindow)return;` +
      `if(e&&e.data&&e.data.type==="sw1-embed-height"){f.style.height=e.data.height+"px";}});})();</script>`;
    navigator.clipboard?.writeText(code).then(
      () => setDbMsg('This team\u2019s embed code copied — it shows THIS published team only. Publish first, then paste into a Custom HTML block.'),
      () => setDbMsg(code),
    );
  }

  // Permanently delete a saved team (fixture) after confirming. The squad, club
  // and your other saved rounds are untouched.
  async function deleteSheet(fixtureId: string) {
    const target = savedSheets.find((s) => s.fixtureId === fixtureId);
    const label = target ? `${target.round ?? 'this team'} · ${target.grade ?? ''}`.trim() : 'this saved team';
    if (!window.confirm(`Delete ${label}? This removes the saved team and its line-up for good. Your squad and other rounds stay put.`)) {
      return;
    }
    setDbState('saving');
    setDbMsg('');
    try {
      await deleteTeamSheet(fixtureId);
      setSavedSheets((prev) => prev.filter((s) => s.fixtureId !== fixtureId));
      // If we just deleted the team that's open, drop the fixture ref so the next
      // Save creates a fresh record rather than trying to update a deleted row.
      if (dbRefs.fixtureId === fixtureId) {
        setDbRefs((cur) => ({ ...cur, fixtureId: null, lineupId: null }));
      }
      setDbState('ok');
      setDbMsg('Saved team deleted.');
    } catch (err: any) {
      console.error('Delete failed', err);
      setDbState('error');
      setDbMsg(err?.message ?? 'Could not delete that team.');
    }
  }

  // Clone the loaded team into a new round: keep players + line-up, but retarget
  // the fixture so the next Save creates a fresh record instead of overwriting
  // the source round.
  function cloneToNewRound() {
    const next = window.prompt(
      'Clone this team into a new round. Enter the new round:',
      bumpRound(match.round || 'Round 1'),
    );
    if (next === null) return;
    const r = next.trim();
    // Next round hasn't been played: last week's score must not come with it.
    setMatch((m) => ({ ...m, round: r, result: undefined }));
    setDbRefs((cur) => ({ ...cur, fixtureId: null, lineupId: null }));
    setDbState('idle');
    setDbMsg(`Cloned to ${r || 'a new round'} — update the date/opponent, then Save to create it.`);
  }

  // Build a shareable plain-text team list grouped by line (for socials/chat).
  function buildTeamListText(): string {
    const byId = new Map(players.map((p) => [p.id, p]));
    const nm = (id?: string) => {
      const p = id ? byId.get(id) : undefined;
      if (!p) return null;
      return p.number?.trim() ? `${p.number} ${p.name}` : p.name;
    };
    const groups: [string, PositionKey[]][] = [
      ['Backs', ['BPL', 'FB', 'BPR']],
      ['Half-backs', ['HBL', 'CHB', 'HBR']],
      ['Centre', ['WL', 'C', 'WR']],
      ['Half-forwards', ['HFL', 'CHF', 'HFR']],
      ['Forwards', ['FPL', 'FF', 'FPR']],
    ];
    const out: string[] = [];
    const head = [club.name, match.grade, match.round].filter(Boolean).join(' — ');
    if (head) out.push(head);
    const sub = [match.opponent ? `vs ${match.opponent}` : null, match.date, match.venue]
      .filter(Boolean)
      .join(' · ');
    if (sub) out.push(sub);
    out.push('');
    for (const [label, keys] of groups) {
      const names = keys.map((k) => nm(positions[k])).filter(Boolean);
      if (names.length) out.push(`${label}: ${names.join(', ')}`);
    }
    const foll = followers
      .map((id, idx) => {
        const n = nm(id);
        return n ? `${FOLLOWER_LABELS[idx] ?? 'Follower'} ${n}` : null;
      })
      .filter(Boolean);
    if (foll.length) out.push(`Followers: ${foll.join(', ')}`);
    const ic = interchange.map((id) => nm(id)).filter(Boolean);
    if (ic.length) out.push(`Interchange: ${ic.join(', ')}`);
    const em = emergencies.map((id) => nm(id)).filter(Boolean);
    if (em.length) out.push(`Emergencies: ${em.join(', ')}`);
    return out.join('\n');
  }

  function copyTeamList() {
    const text = buildTeamListText();
    const done = () => {
      setCopyMsg('Team list copied!');
      window.setTimeout(() => setCopyMsg(''), 2500);
    };
    if (navigator.clipboard?.writeText) {
      navigator.clipboard.writeText(text).then(done, () => window.prompt('Copy your team list:', text));
    } else {
      window.prompt('Copy your team list:', text);
    }
  }

  /**
   * Share to socials. On mobile this opens the native share sheet (Facebook,
   * Instagram, Messenger, WhatsApp, etc.) with the team list and, if the team has
   * been saved, a link to its live embed. On desktop browsers without the Web
   * Share API it falls back to copying the team list.
   */
  async function shareTeam() {
    if (!confirmStarters()) return;
    const text = buildTeamListText();
    const url = dbRefs.fixtureId
      ? `${window.location.origin}/?embed=1&fixture=${dbRefs.fixtureId}`
      : undefined;
    const title = [club.name, match.round].filter(Boolean).join(' — ') || 'Team line-up';
    const nav = navigator as Navigator & { share?: (d: ShareData) => Promise<void> };
    if (nav.share) {
      try {
        await nav.share({ title, text, url });
      } catch {
        /* user cancelled or share failed — no fallback so we don't surprise-copy */
      }
      return;
    }
    copyTeamList(); // desktop without Web Share → copy the list instead
  }

  /** The public, shareable URL for this team (once it's been saved/published). */
  function shareUrl(): string | null {
    return dbRefs.fixtureId ? `${window.location.origin}/?fixture=${dbRefs.fixtureId}` : null;
  }
  function shareTitle(): string {
    return [club.name, match.opponent && `v ${match.opponent}`, match.round]
      .filter(Boolean)
      .join(' ') || 'Team line-up';
  }
  function copyShareLink() {
    const url = shareUrl();
    if (!url) {
      setDbMsg('Publish this team first to get a shareable link.');
      setShareOpen(false);
      return;
    }
    navigator.clipboard?.writeText(url).then(
      () => setDbMsg('Public link copied — paste it anywhere.'),
      () => window.prompt('Copy this link:', url),
    );
    setShareOpen(false);
  }

  // Embeds / deep links pull the published sheet from the DB on first paint.
  useEffect(() => {
    if (autoLoad) loadFromDatabase();
    // The recall picker is populated by loadFromDatabase once the club is known.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  async function persist(publish: boolean) {
    setDbState('saving');
    setDbMsg('');
    setSaveNote(null);
    try {
      const { refs, playerIds, bannerIds } = await saveTeamSheet(currentData(), dbRefs, { publish });
      setDbRefs(refs);
      // Write library ids back onto freshly-uploaded banners (and merge them into
      // the library) so re-saving updates them instead of inserting duplicates.
      if (bannerIds) {
        setSponsors((s) => {
          let k = 0;
          const rotating = (s?.rotating ?? []).map((slot) => {
            if (!(slot.name || slot.bannerUrl || slot.logoUrl)) return slot;
            const id = bannerIds[k++];
            return id ? { ...slot, id } : slot;
          });
          const lib = [...(s?.library ?? [])];
          for (const slot of rotating) {
            if (!slot.id) continue;
            const entry = {
              id: slot.id,
              name: slot.name,
              bannerUrl: slot.bannerUrl,
              logoUrl: slot.logoUrl,
              href: slot.href,
              tier: slot.tier,
            };
            const idx = lib.findIndex((b) => b.id === slot.id);
            if (idx >= 0) lib[idx] = entry;
            else lib.push(entry);
          }
          return { ...s, rotating, library: lib };
        });
      }
      // Write DB ids back onto players so the next save updates them (rather than
      // duplicating) — this is what keeps numberless players stable across saves.
      if (playerIds.size) {
        setPlayers((prev) =>
          prev.map((p) => {
            const db = playerIds.get(p.id);
            return db ? { ...p, dbId: db } : p;
          }),
        );
      }
      setDbState('ok');
      if (publish) setPublishedSig(currentSig);
      const okText = publish
        ? `Published — your team is now live on ${PUBLISH_TARGET_LABEL}.`
        : 'Draft saved. It won\u2019t go live until you hit Publish.';
      setDbMsg(okText);
      setSaveNote({ tone: 'ok', text: okText });
      // Saved for real, so the copy kept on this device is no longer needed.
      try { localStorage.removeItem(localKey); } catch { /* storage unavailable */ }
      setUnsaved(null);
      refreshSavedSheets(refs.clubId);
      refreshPrevWeek(refs.clubId, match.grade, refs.fixtureId);
    } catch (err: any) {
      console.error('Database save failed', err);
      setDbState('error');
      // A row-level-security refusal now means the club isn't entitled (expired
      // trial, or the module switched off in SportsWeb One) — not a setup step.
      // club_entitlement() already phrases the reason for a human, so ask it
      // rather than showing the raw Postgres error.
      const blocked = err?.message?.includes('row-level security') || err?.code === '42501';
      if (blocked && dbRefs.clubId) {
        const ent = await getClubEntitlement(dbRefs.clubId).catch(() => null);
        if (ent && !ent.entitled) {
          setDbMsg(`Can't save — ${ent.reason}`);
          setSaveNote({ tone: 'err', text: `Not saved — ${ent.reason} Your team is kept on this device; nothing is lost.` });
          return;
        }
      }
      // Entitled (or couldn't tell) but still refused: this login isn't one of the club's
      // people (18 Dec 2026, club membership).
      const errText = blocked
        ? "Can't save — this login isn't connected to this club. Choose your own club at the top, or ask SportsWeb to connect you."
        : err?.message ?? 'Could not save to the database.';
      setDbMsg(errText);
      setSaveNote({ tone: 'err', text: `Not saved. ${errText} Your team is kept on this device; nothing is lost - tell SportsWeb if it keeps happening.` });
    }
  }

  const saveDraft = () => persist(false);
  const publishLive = () => {
    const n = startersPlaced();
    const warn =
      n < 18
        ? `Only ${n} of the 18 on-field spots are filled (15 field + 3 followers).\n\n`
        : '';
    if (!window.confirm(`${warn}Publish this team live to ${PUBLISH_TARGET_LABEL}?`)) return;
    persist(true);
  };

  function addPlayer(number: string, name: string): string {
    // Manual add = a record this app owns. Reusable across future line-ups.
    // Returns the new id so voice selection can place a player it just added.
    const id = uid();
    setPlayers((prev) => [...prev, { id, number, name, sourceType: 'standalone' }]);
    return id;
  }

  // Pull a player from another team at this club into the current squad. Keeps
  // their db id so they de-dupe and attach to this team naturally on save.
  function addClubPlayer(cp: ClubPlayer) {
    setPlayers((prev) => {
      if (prev.some((p) => p.id === cp.id || p.dbId === cp.id)) return prev;
      return [
        ...prev,
        {
          id: cp.id,
          dbId: cp.id,
          number: cp.number ?? '',
          name: cp.name,
          headshotUrl: cp.headshotUrl,
          jumperImageUrl: cp.jumperImageUrl,
          headshotPosition: cp.headshotPosition,
          sourceType: 'standalone',
        },
      ];
    });
  }

  function importPlayers(rows: { number: string; name: string; headshotUrl?: string; profileUrl?: string }[]) {
    setPlayers((prev) => [
      ...prev,
      ...rows.map((r) => ({
        id: uid(),
        sourceType: 'standalone' as const,
        number: r.number,
        name: r.name,
        headshotUrl: r.headshotUrl || undefined,
        profileUrl: r.profileUrl || undefined,
      })),
    ]);
  }

  /** Fill in a player's photo / website profile link (AI website import, 18 Dec 2026). */
  function patchPlayer(id: string, patch: { headshotUrl?: string; profileUrl?: string }) {
    setPlayers((prev) => prev.map((p) => (p.id === id ? { ...p, ...patch } : p)));
  }

  /** Players from SportsWeb One: linked by their SW1 id so they can be recognised if brought in again. */
  function importSW1Players(rows: { number: string; name: string; headshotUrl?: string; externalId: string }[]) {
    setPlayers((prev) => [
      ...prev,
      ...rows.map((r) => ({
        id: uid(),
        sourceType: 'sportsweb_one' as const,
        externalId: r.externalId,
        number: r.number,
        name: r.name,
        headshotUrl: r.headshotUrl || undefined,
      })),
    ]);
  }

  function removePlayer(id: string) {
    clearEverywhere(id);
    setPlayers((prev) => prev.filter((p) => p.id !== id));
    setSelectedPlayerId((cur) => (cur === id ? null : cur));
  }

  function updatePlayer(id: string, fields: { number?: string; name?: string }) {
    setPlayers((prev) =>
      prev.map((p) => (p.id === id ? { ...p, ...fields } : p)),
    );
  }

  /** Give one player their own headshot position, or null to follow the team's. */
  function setPlayerPosition(id: string, pos: ArtPosition | null) {
    setPlayers((prev) => prev.map((p) => (p.id === id ? { ...p, headshotPosition: pos } : p)));
  }

  /** Set or clear a player's headshot / jumper image (data URL, or null to clear). */
  function setPlayerImage(id: string, kind: 'headshot' | 'jumper', dataUrl: string | null) {
    setPlayers((prev) =>
      prev.map((p) =>
        p.id === id
          ? { ...p, [kind === 'headshot' ? 'headshotUrl' : 'jumperImageUrl']: dataUrl }
          : p,
      ),
    );
  }

  /**
   * Set (or clear) a player's availability. Choosing an unavailable reason
   * tags the player and shifts them straight into the Unavailable group;
   * choosing "available" clears the tag and frees them from that group.
   * Role badges (captain, debut, …) are preserved either way.
   */
  function setAvailability(id: string, reason: PlayerStatus | null) {
    setPlayers((prev) =>
      prev.map((p) => {
        if (p.id !== id) return p;
        const roles = (p.status ?? []).filter((s) => !AVAIL_STATUSES.includes(s));
        const next = reason ? [...roles, reason] : roles;
        return { ...p, status: next.length ? next : undefined };
      }),
    );
    if (reason) {
      assignToArea('unavailable', id); // clears them elsewhere, drops into Unavailable
    } else {
      setUnavailable((prev) => prev.filter((x) => x !== id));
    }
  }

  /**
   * Toggle a role badge (captain / vice-captain / debut / milestone) on a player.
   * Captain and vice-captain are one-per-team, so turning one on for a player
   * strips it from everyone else, and a single player can't hold both at once.
   * Debut and milestone are free to apply to as many players as needed.
   * Availability tags (injured/etc.) are left untouched.
   */
  function setRole(id: string, role: PlayerStatus, on: boolean) {
    const isUnique = role === 'captain' || role === 'vice-captain';
    setPlayers((prev) =>
      prev.map((p) => {
        if (p.id === id) {
          let next = (p.status ?? []).filter((s) => s !== role);
          if (on) {
            // C and VC are mutually exclusive on the same player.
            if (role === 'captain') next = next.filter((s) => s !== 'vice-captain');
            if (role === 'vice-captain') next = next.filter((s) => s !== 'captain');
            next = [...next, role];
          }
          return { ...p, status: next.length ? next : undefined };
        }
        // Hand a unique role to one player → take it off whoever held it before.
        if (on && isUnique && (p.status ?? []).includes(role)) {
          const next = (p.status ?? []).filter((s) => s !== role);
          return { ...p, status: next.length ? next : undefined };
        }
        return p;
      }),
    );
  }

  /** Where each player currently sits, for the squad list chips. */
  const playerLocation = useMemo(() => {
    const m = new Map<string, string>();
    (Object.keys(positions) as PositionKey[]).forEach((k) => {
      const id = positions[k];
      if (id) m.set(id, k);
    });
    followers.forEach((id) => id && m.set(id, 'Ruck/Rov'));
    interchange.forEach((id) => m.set(id, 'Interch'));
    emergencies.forEach((id) => m.set(id, 'Emerg'));
    unavailable.forEach((id) => m.set(id, 'Unavail'));
    return m;
  }, [positions, followers, interchange, emergencies, unavailable]);

  /**
   * Ins & Outs vs last week (admin reference). Compares the side named THIS round
   * (field + bench, excluding Unavailable) against the previous saved round's
   * named side, matching on guernsey number when present and on name otherwise.
   * Recomputes live as you change the selections. Null until there's a prior
   * round to compare against.
   */
  const insOuts = useMemo(() => {
    if (!prevWeek) return null;
    const byId = new Map(players.map((p) => [p.id, p]));
    const thisSide: PrevLineup['players'] = [
      ...(Object.values(positions).filter(Boolean) as string[]),
      ...followers,
      ...interchange,
      ...emergencies,
    ]
      .map((id) => byId.get(id))
      .filter((p): p is NonNullable<typeof p> => !!p)
      .map((p) => ({ number: p.number, name: p.name }));

    const keyOf = (number: string, name: string) =>
      number && number.trim() ? `#${number.trim()}` : name.trim().toLowerCase();
    const thisKeys = new Map(thisSide.map((p) => [keyOf(p.number, p.name), p]));
    const prevKeys = new Map(prevWeek.players.map((p) => [keyOf(p.number, p.name), p]));

    const ins = [...thisKeys].filter(([k]) => !prevKeys.has(k)).map(([, p]) => p);
    const outs = [...prevKeys].filter(([k]) => !thisKeys.has(k)).map(([, p]) => p);
    const byNo = (a: PrevSelection, b: PrevSelection) =>
      (parseInt(a.number, 10) || 999) - (parseInt(b.number, 10) || 999);
    return { round: prevWeek.round, ins: ins.sort(byNo), outs: outs.sort(byNo) };
  }, [prevWeek, players, positions, followers, interchange, emergencies]);

  // Club colours flow into the stylesheet as custom properties.
  const themeVars = {
    '--club-primary': club.primaryColor,
    '--club-secondary': club.secondaryColor,
    '--club-ink': club.inkColor ?? '#ffffff',
    // Guaranteed-readable text colour for anything filled with --club-primary
    // (buttons, number tabs, follower pills). Derived from the fill's luminance
    // so it works even when a club's ink colour matches its primary (e.g. navy).
    '--club-on-primary': readableOn(club.primaryColor),
    // Number colour on the (primary-filled) tab — secondary accent when legible.
    '--club-number': numberOn(club.primaryColor, club.secondaryColor),
    // Where the club dragged its jumper to. Percent of the jumper image's own
    // size, applied to every team-jumper image on the sheet (see teamsheet.css).
    '--jumper-x': `${jumperOffset.x}%`,
    '--jumper-y': `${jumperOffset.y}%`,
    '--jumper-scale': jumperScale,
    // The team's headshot position (each player can override it on their own
    // plate) and the staff pictures'. Same units as the jumper, plus a size.
    '--headshot-x': `${headshotPosition.x}%`,
    '--headshot-y': `${headshotPosition.y}%`,
    '--headshot-scale': headshotPosition.scale ?? 1,
    '--staff-x': `${staffPosition.x}%`,
    '--staff-y': `${staffPosition.y}%`,
    '--staff-scale': staffPosition.scale ?? 1,
  } as React.CSSProperties;

  const fieldName = club.shortName ?? club.name;

  // Resolve what the background watermark shows.
  const wmIsLogo = wmSource === 'clubLogo' || wmSource === 'sponsorLogo';
  const wmLogo =
    wmSource === 'clubLogo' ? club.logoUrl : wmSource === 'sponsorLogo' ? wmSponsorLogo : null;
  const wmText =
    wmSource === 'specialRound'
      ? wmSponsorName || 'Special round'
      : wmSource === 'sponsorName' || wmSource === 'sponsorLogo'
      ? wmSponsorName || 'Sponsor'
      : fieldName;

  const renderBench = (area: BenchArea) => {
    const ids = benchByArea[area];
    if (!admin && ids.length === 0) return null;
    return (
      <BenchZone
        title={BENCH_TITLES[area]}
        area={area}
        players={ids.map((id) => playerMap.get(id)).filter(Boolean) as Player[]}
        visualMode={visualMode}
        teamJumperUrl={jumperImageUrl}
        enabled={admin}
        selectedPlayerId={selectedPlayerId}
        onAssign={assignToArea}
        onSelect={(id) => holdPlayer(selectedPlayerId === id ? null : id)}
        rowLayout={area === 'unavailable'}
      />
    );
  };

  const updateClub = (patch: Partial<typeof club>) =>
    setClub((c) => {
      const next = { ...c, ...patch };
      // Renaming the club shouldn't leave a stale short name (e.g. the demo's
      // "HAWKS") driving the watermark — let it follow the new name.
      if (patch.name !== undefined && patch.shortName === undefined) next.shortName = undefined;
      return next;
    });
  const updateMatch = (patch: Partial<typeof match>) => setMatch((m) => ({ ...m, ...patch }));

  type LogoTarget = 'home' | 'away';
  function setLogo(target: LogoTarget, dataUrl: string) {
    if (target === 'home') updateClub({ logoUrl: dataUrl });
    else updateMatch({ opponentLogoUrl: dataUrl });
  }

  function setTeamJumper(url: string) {
    setJumperImageUrl(url || undefined);
    // A different image (or none) has its own framing, so a position tuned for
    // the old one would be wrong for it. Start the new jumper from centre.
    setJumperOffset({ x: 0, y: 0 });
    setJumperScale(1);
  }

  /** Name (or rename) one match-day role. Blanking the name drops the person,
   *  which is also how a club removes a role from the band. */
  function setOfficial(role: Official['role'], name: string) {
    setOfficials((list) => {
      const rest = list.filter((o) => o.role !== role);
      if (!name.trim()) return rest;
      const existing = list.find((o) => o.role === role);
      // Keep what was typed, spaces and all. This value feeds the input box, so
      // trimming here ate the space the moment it was typed: "Dean Mackey"
      // came out as "DeanMackey". Names are trimmed where they're drawn and
      // where they're saved instead.
      return [...rest, { ...(existing ?? { role }), role, name }];
    });
  }

  function setStaffShirt(kind: 'polo' | 'runner', url: string) {
    if (kind === 'polo') setPoloImageUrl(url || undefined);
    else setRunnerImageUrl(url || undefined);
  }

  function addCompetitionLogo(dataUrl: string) {
    if (dataUrl) setCompetitionLogos((list) => [...list, dataUrl]);
  }
  function removeCompetitionLogo(index: number) {
    setCompetitionLogos((list) => list.filter((_, i) => i !== index));
  }

  function setSponsorLogo(index: number, dataUrl: string) {
    setSponsors((s) => {
      const rotating = [...(s?.rotating ?? [])];
      if (!rotating[index]) rotating[index] = { name: `Banner ${index + 1}` };
      // an uploaded image is the full banner for that slot
      rotating[index] = { ...rotating[index], bannerUrl: dataUrl };
      return { ...s, rotating };
    });
  }

  function setSponsorHref(index: number, href: string) {
    setSponsors((s) => {
      const rotating = [...(s?.rotating ?? [])];
      if (!rotating[index]) rotating[index] = { name: `Banner ${index + 1}` };
      rotating[index] = { ...rotating[index], href: href.trim() || undefined };
      return { ...s, rotating };
    });
  }

  function addSponsorSlot() {
    setSponsors((s) => {
      const rotating = [...(s?.rotating ?? [])];
      if (rotating.length >= 5) return s; // cap at 5
      rotating.push({ name: `Banner ${rotating.length + 1}` });
      return { ...s, rotating };
    });
  }

  // Bring a saved banner from the club library onto THIS sheet's rotation.
  function addSavedBanner(b: Sponsor) {
    setSponsors((s) => {
      const rotating = [...(s?.rotating ?? [])];
      if (rotating.length >= 5) return s;
      if (b.id && rotating.some((r) => r.id === b.id)) return s; // already on the sheet
      rotating.push({
        id: b.id,
        name: b.name,
        bannerUrl: b.bannerUrl,
        logoUrl: b.logoUrl,
        href: b.href,
        tier: b.tier,
      });
      return { ...s, rotating };
    });
  }

  // Permanently remove a banner from the club library (and from this sheet).
  async function removeLibraryBanner(id: string) {
    try {
      await deleteLibraryBanner(id);
    } catch {
      /* leave state as-is if the delete failed; the UI can be retried */
      return;
    }
    setSponsors((s) => ({
      ...s,
      library: (s?.library ?? []).filter((b) => b.id !== id),
      rotating: (s?.rotating ?? []).filter((b) => b.id !== id),
    }));
  }

  function removeSponsorSlot(index: number) {
    setSponsors((s) => {
      const rotating = (s?.rotating ?? []).filter((_, i) => i !== index);
      return { ...s, rotating };
    });
  }

  function setRotationMs(ms: number) {
    setSponsors((s) => ({ ...s, rotationMs: ms }));
  }

  function setAdvertiseHref(href: string) {
    // Saved on the club (clubs.contact_email), so it's the same on every team and on the public view.
    setClub((c) => ({ ...c, contactEmail: href }));
  }

  function setAdvertiseEnabled(on: boolean) {
    setSponsors((s) => ({ ...s, advertiseEnabled: on }));
  }

  // Load the opponent store (every other club on file) for the Match dropdown.
  // Re-runs when the home club identity changes so it never lists the home club.
  useEffect(() => {
    if (!isSupabaseConfigured || mode !== 'admin') return;
    let cancelled = false;
    listOpponentClubs(dbRefs.clubId, club.name)
      .then((rows) => {
        if (!cancelled) setOpponentClubs(rows);
      })
      .catch(() => {
        /* dropdown stays empty; the free-text opponent field still works */
      });
    return () => {
      cancelled = true;
    };
  }, [dbRefs.clubId, club.name, mode]);

  // Load the club-wide player pool (other teams at this club) for the opt-in
  // cross-team search. Best-effort; the squad still works if it stays empty.
  useEffect(() => {
    if (!isSupabaseConfigured || mode !== 'admin' || !dbRefs.clubId) return;
    let cancelled = false;
    listClubPlayers(dbRefs.clubId)
      .then((rows) => {
        if (!cancelled) setClubPlayers(rows);
      })
      .catch(() => {
        /* cross-team search simply offers nothing */
      });
    return () => {
      cancelled = true;
    };
  }, [dbRefs.clubId, mode]);

  // Media-officer opposition directory: add/remove, then refresh the picker list.
  const refreshOpponentClubs = useCallback(async () => {
    try {
      const rows = await listOpponentClubs(dbRefs.clubId, club.name);
      setOpponentClubs(rows);
    } catch {
      /* leave the existing list in place */
    }
  }, [dbRefs.clubId, club.name]);

  const handleAddOpponentClub = useCallback(
    async (name: string, logoUrl: string | null) => {
      await addOpponentClub(name, logoUrl, dbRefs.clubId);
      await refreshOpponentClubs();
    },
    [refreshOpponentClubs, dbRefs.clubId],
  );

  const handleDeleteOpponentClub = useCallback(
    async (id: string) => {
      await deleteOpponentClub(id);
      await refreshOpponentClubs();
    },
    [refreshOpponentClubs],
  );

  // ── PNG export ─────────────────────────────────────────────────────────────
  // Captures the graphic region only (the toolbar sits outside it). html-to-image
  // freezes computed styles, so clip-paths, container units and color-mix all
  // export exactly as rendered.
  const captureRef = useRef<HTMLDivElement>(null);
  const previewWrapRef = useRef<HTMLDivElement>(null);
  const [downloading, setDownloading] = useState(false);
  // Mobile editing: let the coach collapse the big preview to reach the editor.
  const [previewOpen, setPreviewOpen] = useState(true);

  function slugify(s: string) {
    return s.trim().replace(/[^\w]+/g, '-').replace(/^-+|-+$/g, '');
  }

  function downloadDataUrl(dataUrl: string, filename: string) {
    const a = document.createElement('a');
    a.download = filename;
    a.href = dataUrl;
    a.click();
  }

  // Capture the public graphic region to a PNG data URL at a fixed, generous
  // width (so it's consistent regardless of the on-screen editor width).
  async function captureGraphicPng(bg?: string): Promise<string | null> {
    const node = captureRef.current;
    if (!node) return null;
    node.classList.add('sw1-exporting');
    const wrap = previewWrapRef.current;
    const wasCollapsed = !!wrap?.classList.contains('is-collapsed');
    if (wasCollapsed) wrap!.classList.add('is-capturing');
    const EXPORT_WIDTH = 1180;
    const prevWidth = node.style.width;
    const prevMax = node.style.maxWidth;
    node.style.width = `${EXPORT_WIDTH}px`;
    node.style.maxWidth = 'none';
    node.getBoundingClientRect(); // force a synchronous reflow at the export width
    try {
      return await toPng(node, {
        pixelRatio: 2,
        ...(bg ? { backgroundColor: bg } : {}),
        cacheBust: true,
        width: EXPORT_WIDTH,
        height: Math.ceil(node.scrollHeight),
        style: { margin: '0', transform: 'none' },
        // The "Advertise with us" tag is a live-web CTA only — never bake it into
        // the downloaded/printed graphic, regardless of the editor's toggle state.
        filter: (domNode) => {
          const cl = (domNode as HTMLElement)?.classList;
          return !(cl && cl.contains('sw1-banner__advertise'));
        },
      });
    } finally {
      node.style.width = prevWidth;
      node.style.maxWidth = prevMax;
      node.classList.remove('sw1-exporting');
      if (wasCollapsed) wrap?.classList.remove('is-capturing');
    }
  }

  // Fit a captured graphic onto a fixed-ratio canvas — 'contain' letterboxes the
  // whole graphic; 'cover' fills the frame and crops the overflow (top/bottom).
  function composeToRatio(
    src: string,
    targetW: number,
    targetH: number,
    bg: string,
    mode: 'contain' | 'cover' = 'contain',
  ): Promise<string> {
    return new Promise((resolve, reject) => {
      const im = new Image();
      im.onload = () => {
        const canvas = document.createElement('canvas');
        canvas.width = targetW;
        canvas.height = targetH;
        const ctx = canvas.getContext('2d');
        if (!ctx) return reject(new Error('no 2d context'));
        ctx.fillStyle = bg;
        ctx.fillRect(0, 0, targetW, targetH);
        const scale =
          mode === 'cover'
            ? Math.max(targetW / im.width, targetH / im.height)
            : Math.min(targetW / im.width, targetH / im.height);
        const w = im.width * scale;
        const h = im.height * scale;
        // Cover: anchor to the top so the header/crests are always kept; trims the
        // bottom of a tall sheet rather than slicing the match graphic.
        const y = mode === 'cover' ? 0 : (targetH - h) / 2;
        ctx.drawImage(im, (targetW - w) / 2, y, w, h);
        resolve(canvas.toDataURL('image/png'));
      };
      im.onerror = () => reject(new Error('image load failed'));
      im.src = src;
    });
  }

  async function downloadPng() {
    if (!confirmStarters()) return;
    setDownloading(true);
    try {
      const dataUrl = await captureGraphicPng();
      if (!dataUrl) return;
      downloadDataUrl(
        dataUrl,
        `${slugify(club.name)}-v-${slugify(match.opponent)}-${slugify(match.round)}.png`,
      );
    } catch (err) {
      console.error('PNG export failed', err);
      alert('Could not export the image here. As a fallback, take a screenshot of the graphic.');
    } finally {
      setDownloading(false);
    }
  }

  // Instagram feed-ready: the whole graphic fitted onto a 1080×1350 (4:5) canvas
  // — Instagram's tallest feed ratio — so nothing is cropped when posted.
  async function downloadInstagram() {
    setShareOpen(false);
    if (!confirmStarters()) return;
    setDownloading(true);
    try {
      const shot = await captureGraphicPng();
      if (!shot) return;
      const ig = await composeToRatio(shot, 1080, 1350, '#eef2f6', 'cover');
      const filename = `${slugify(club.name)}-v-${slugify(match.opponent)}-${slugify(match.round)}-instagram.png`;
      // On a phone, open the native share sheet first — that's the one-tap path to
      // Instagram (web pages can't post to IG directly the way Facebook allows).
      const nav = navigator as Navigator & {
        canShare?: (d: ShareData) => boolean;
        share?: (d: ShareData) => Promise<void>;
      };
      try {
        const blob = await (await fetch(ig)).blob();
        const file = new File([blob], filename, { type: 'image/png' });
        if (nav.canShare && nav.canShare({ files: [file] }) && nav.share) {
          await nav.share({ files: [file], title: shareTitle() });
          return; // shared via the sheet (pick Instagram) — no need to also download
        }
      } catch {
        /* share sheet unavailable or cancelled — fall back to a download */
      }
      // Desktop / no share sheet: save the image to post.
      downloadDataUrl(ig, filename);
    } catch (err) {
      console.error('Instagram export failed', err);
      alert('Could not export the image here. As a fallback, take a screenshot of the graphic.');
    } finally {
      setDownloading(false);
    }
  }

  // Hold the public/embed render until the first DB load settles (no sample flash).
  if (!booted) {
    return <div className={`sw1-root ${embed ? 'sw1-root--embed' : ''}`} style={themeVars} aria-busy="true" />;
  }

  // Where the "Upgrade" button points. Swap this one line for the exact
  // marketing upgrade-plan URL when it's live.
  const UPGRADE_URL = 'https://sportsweb.com.au';

  // A club arrived from SportsWeb One that isn't linked here yet. dbMsg only
  // reaches the admin panel, so without this the public/embed view would sit on
  // the bundled demo team — which reads as a real, wrong line-up for that club.
  if (linkError) {
    return (
      <div className={`sw1-root ${embed ? 'sw1-root--embed' : ''}`} style={themeVars}>
        <div className="sw1-linkerror" role="status">
          <h2>Team Line-Ups isn&apos;t set up for this club yet</h2>
          <p>{linkError}</p>
        </div>
      </div>
    );
  }

  return (
    <div
      className={`sw1-root ${admin ? 'sw1-root--admin' : ''} ${embed ? 'sw1-root--embed' : ''} ${
        matchTier !== 'home' ? `sw1-root--${matchTier}` : ''
      }`}
      style={themeVars}
      /**
       * Click away to put a player down.
       *
       * Picking someone up used to be a one-way door: the only way out was to
       * click that exact player again, so a mis-tap left you holding them with
       * nowhere obvious to let go. Clicking any empty space now releases.
       *
       * The guard matters. Clicks on a slot, a bench, the squad list or any
       * control bubble up to here, and a pick-up would otherwise be cancelled by
       * its own click on the way past. So this only fires when the click landed
       * on nothing interactive.
       */
      onClick={(e) => {
        if (!admin || !selectedPlayerId) return;
        const el = e.target as HTMLElement | null;
        if (
          el?.closest(
            '.sw1-slot, .sw1-follower__slot, .sw1-bench, .sw1-squad, .sw1-plate, button, input, select, textarea, label, a, details, summary',
          )
        ) {
          return;
        }
        holdPlayer(null);
      }}
    >
      {admin && ADMIN_PARTNER_BANNER && (
        <div className="sw1-swhead">
          <a
            className="sw1-swhead__brand"
            href="https://sportsweb.com.au"
            target="_blank"
            rel="noopener noreferrer"
            aria-label="SportsWeb One"
          >
            <img className="sw1-swhead__logo" src={sportswebOneLogo} alt="SportsWeb One" />
            <span className="sw1-swhead__tag">
              The One Operating System for grassroots sport — one platform, every club function.
            </span>
          </a>
          <a
            className="sw1-swhead__marquee"
            href="https://sportsweb.com.au"
            target="_blank"
            rel="noopener noreferrer"
            aria-label="Explore the SportsWeb One platform"
          >
            <ModuleMarquee />
          </a>
        </div>
      )}
      {admin && isSupabaseConfigured && <AiKeyBar />}
      {admin && (
        <div className="sw1-toolbar">
          {/* First in the bar on purpose: the thing you reach for in a hurry
              should not be hiding behind Share or down in a panel. */}
          <button
            className="sw1-btn sw1-btn--undo"
            onClick={undoLastMove}
            disabled={undoStack.length === 0}
            title={undoStack.length === 0 ? 'Nothing to undo' : 'Undo the last move (Ctrl+Z)'}
          >
            &#8630; Undo{undoStack.length > 1 ? ` (${undoStack.length})` : ''}
          </button>
          <button className="sw1-btn sw1-btn--wide" onClick={copyTeamList}>
            {copyMsg || 'Copy team list to text'}
          </button>
          <div className="sw1-share">
            <button className="sw1-btn" onClick={() => setShareOpen((o) => !o)} aria-haspopup="true" aria-expanded={shareOpen}>
              Share ▾
            </button>
            {shareOpen && (
              <>
                <div className="sw1-share__backdrop" onClick={() => setShareOpen(false)} />
                <div className="sw1-share__menu" role="menu">
                  <button role="menuitem" onClick={copyShareLink}>Copy public link</button>
                  <div className="sw1-share__sep" />
                  <button role="menuitem" onClick={() => { setShareOpen(false); copyTeamList(); }}>Copy team list (text)</button>
                  <button role="menuitem" onClick={downloadInstagram}>Instagram (share / save 1080×1350)</button>
                  <button role="menuitem" onClick={() => { setShareOpen(false); downloadPng(); }}>Download full graphic (PNG)</button>
                  <button role="menuitem" onClick={() => { setShareOpen(false); shareTeam(); }}>Share to Facebook, WhatsApp, more…</button>
                  <p className="sw1-share__tip">Tip: cast the public link to club TV screens — more eyes on your sponsors.</p>
                </div>
              </>
            )}
          </div>
          {isSupabaseConfigured && (
            <>
              {(publishStatus === 'stale' || publishStatus === 'never') && (
                <span
                  className="sw1-pubflag"
                  title="Your draft is ahead of the public embed — Publish to update it."
                >
                  {publishStatus === 'never'
                    ? 'Not published yet'
                    : 'Unpublished changes'}
                </span>
              )}
              <button
                className="sw1-btn"
                onClick={saveDraft}
                disabled={dbState === 'saving' || dbState === 'loading'}
                title="Save your work without going live"
              >
                {dbState === 'saving' ? 'Saving…' : 'Save draft'}
              </button>
              <button
                className="sw1-btn sw1-btn--publish"
                onClick={publishLive}
                disabled={dbState === 'saving' || dbState === 'loading'}
                title={`Make this team live on ${PUBLISH_TARGET_LABEL}`}
              >
                Publish
              </button>
            </>
          )}
          <button className="sw1-btn sw1-btn--primary sw1-btn--wide" onClick={downloadPng} disabled={downloading}>
            {downloading ? 'Preparing…' : 'Download graphic'}
          </button>
        </div>
      )}
      {admin && saveNote && (
        <p className={`sw1-savenote sw1-savenote--${saveNote.tone}`} role={saveNote.tone === 'err' ? 'alert' : 'status'}>
          {saveNote.text}
          <button type="button" onClick={() => setSaveNote(null)} aria-label="Close">×</button>
        </p>
      )}
      {admin && unsaved && (
        <div className="sw1-savenote sw1-savenote--keep" role="status">
          <span>You have a team on this device that wasn&apos;t saved ({new Date(unsaved.at).toLocaleString('en-AU', { weekday: 'short', hour: 'numeric', minute: '2-digit' })}).</span>
          <button type="button" className="sw1-btn" onClick={() => { applyData(unsaved.data); setUnsaved(null); setSaveNote({ tone: 'ok', text: 'Restored. Press Save draft or Publish to keep it.' }); }}>Restore it</button>
          <button type="button" className="sw1-btn" onClick={() => { try { localStorage.removeItem(localKey); } catch { /* ignore */ } setUnsaved(null); }}>Discard</button>
        </div>
      )}

      <div className={admin ? 'sw1-workspace' : undefined}>
        {admin && (
          <div className="sw1-adminbar">
          <AdminPanel
            clubId={dbRefs.clubId}
            players={players}
            squadLocation={playerLocation}
            fieldSlots={slots}
            positions={positions}
            followers={followers}
            onQuickPlace={quickPlace}
            onTakeOff={(id: string) => (pushUndo(), clearEverywhere(id))}
            onPatchPlayer={patchPlayer}
            visualMode={visualMode}
            selectedPlayerId={focusedPlayerId}
            onVisualMode={setVisualMode}
            teamJumperUrl={jumperImageUrl}
            jumperOffset={jumperOffset}
            onJumperOffset={setJumperOffset}
            jumperScale={jumperScale}
            onJumperScale={setJumperScale}
            officials={officials}
            onOfficial={setOfficial}
            poloImageUrl={poloImageUrl}
            runnerImageUrl={runnerImageUrl}
            onStaffShirt={setStaffShirt}
            showStaff={showStaff}
            onShowStaff={setShowStaff}
            staffPosition={staffPosition}
            onStaffPosition={setStaffPosition}
            headshotPosition={headshotPosition}
            onHeadshotPosition={setHeadshotPosition}
            onSetPlayerPosition={setPlayerPosition}
            competitionLogos={competitionLogos}
            onAddCompetitionLogo={addCompetitionLogo}
            onRemoveCompetitionLogo={removeCompetitionLogo}
            onTeamJumper={setTeamJumper}
            vsStyle={vsStyle}
            onVsStyle={setVsStyle}
            matchTier={matchTier}
            onMatchTier={setMatchTier}
            centreWord={centreWord}
            onCentreWord={setCentreWord}
            showBolt={showBolt}
            onShowBolt={setShowBolt}
            plateTitle={plateTitle}
            plateSubtitle={plateSubtitle}
            onPlateText={(t, sub) => {
              setPlateTitle(t);
              setPlateSubtitle(sub);
            }}
            showcase={showcase}
            onShowcase={setShowcaseMode}
            hideSponsors={hideSponsors}
            onHideSponsors={setHideSponsors}
            onSelect={(id) => holdPlayer(selectedPlayerId === id ? null : id)}
            onAddPlayer={addPlayer}
            onImport={importPlayers}
            onImportSW1={importSW1Players}
            onSetAvailability={setAvailability}
            onSetRole={setRole}
            onRemovePlayer={removePlayer}
            onSetPlayerImage={setPlayerImage}
            onUpdatePlayer={updatePlayer}
            onLoadBlank={loadBlank}
            onLoadDemo={loadDemo}
            club={club}
            match={match}
            sponsors={sponsors}
            onClub={updateClub}
            onMatch={updateMatch}
            onLogo={setLogo}
            onSponsorLogo={setSponsorLogo}
            onSponsorHref={setSponsorHref}
            onAddSponsor={addSponsorSlot}
            onRemoveSponsor={removeSponsorSlot}
            bannerLibrary={sponsors?.library ?? []}
            onAddSavedBanner={addSavedBanner}
            onRemoveLibraryBanner={removeLibraryBanner}
            progress={progress}
            noSponsors={noSponsors}
            onNoSponsors={setNoSponsors}
            coloursConfirmed={coloursConfirmed}
            onColoursConfirmed={setColoursConfirmed}
            liveUrl={shareUrl()}
            onRotationMs={setRotationMs}
            rotationMs={sponsors?.rotationMs ?? 3800}
            advertiseHref={club.contactEmail ?? ''}
            onAdvertiseHref={setAdvertiseHref}
            advertiseEnabled={sponsors?.advertiseEnabled !== false}
            onAdvertiseEnabled={setAdvertiseEnabled}
            dbConfigured={isSupabaseConfigured}
            dbState={dbState}
            dbMsg={dbMsg}
            onNewTeam={startNewTeam}
            savedSheets={savedSheets}
            currentFixtureId={dbRefs.fixtureId}
            onLoadSheet={loadSheet}
            onDeleteSheet={deleteSheet}
            onCopyEmbed={copyEmbedCode}
            onCopyTeamEmbed={copyTeamEmbedCode}
            opponentClubs={opponentClubs}
            onAddOpponentClub={handleAddOpponentClub}
            onDeleteOpponentClub={handleDeleteOpponentClub}
            clubPlayers={clubPlayers}
            onAddClubPlayer={addClubPlayer}
            onClone={cloneToNewRound}
            insOuts={insOuts}
            onRefreshInsOuts={() => refreshPrevWeek(dbRefs.clubId, match.grade, dbRefs.fixtureId)}
            wmSource={wmSource}
            onWmSource={setWmSource}
            wmSponsorName={wmSponsorName}
            onWmSponsorName={setWmSponsorName}
            onWmSponsorLogo={setWmSponsorLogo}
            wmHasSponsorLogo={!!wmSponsorLogo}
            playingList={
              <PlayingList
                positions={positions}
                playerMap={playerMap}
                followers={followers}
                interchange={interchange}
                unavailable={players.filter((p) =>
                  (p.status ?? []).some((s) => AVAIL_STATUSES.includes(s)),
                )}
              />
            }
          />
        </div>
      )}

      <div
        className={`sw1-previewwrap ${admin && !previewOpen ? 'is-collapsed' : ''}`}
        ref={previewWrapRef}
      >
        {admin && (
          <button
            type="button"
            className="sw1-previewtoggle"
            onClick={() => setPreviewOpen((o) => !o)}
            aria-expanded={previewOpen}
          >
            <span>{previewOpen ? 'Hide preview' : 'Show preview'}</span>
            <span className="sw1-previewtoggle__chev" aria-hidden>{previewOpen ? '▲' : '▼'}</span>
          </button>
        )}

      <div className="sw1-frame" ref={captureRef}>
        <MatchHeader
          club={club}
          match={match}
          vsStyle={vsStyle}
          showcase={showcase}
          matchTier={matchTier}
          centreWord={centreWord}
          showBolt={showBolt}
          plateTitle={plateTitle}
          plateSubtitle={plateSubtitle}
        />

        {!hideSponsors && (
          <RotatingBanner
            sponsors={sponsors?.rotating}
            interval={sponsors?.rotationMs ?? 3800}
            showAdvertise={sponsors?.advertiseEnabled !== false}
            advertiseHref={club.contactEmail ?? ''}
          />
        )}

        <div className="sw1-stage">
          {competitionLogos.length > 0 && (
            <div className="sw1-stage__complogos" aria-hidden>
              {competitionLogos.map((src, i) => (
                <img key={i} className="sw1-stage__complogo" src={src} alt="" />
              ))}
            </div>
          )}
          {data.watermark && (
            <div className={`sw1-stage-watermark ${wmIsLogo && wmLogo ? 'is-logo' : ''}`} aria-hidden>
              {Array.from({ length: 16 }).map((_, r) => (
                <div key={r} className="sw1-watermark__row">
                  {Array.from({ length: 10 }).map((__, c) =>
                    wmIsLogo && wmLogo ? (
                      <img key={c} src={wmLogo} alt="" />
                    ) : (
                      <span key={c}>{wmText}</span>
                    ),
                  )}
                </div>
              ))}
            </div>
          )}

          <div className="sw1-pitchwrap">
            <div className="sw1-pitch">
              <Oval />

              {/* line labels hang off the left edge, over the field */}
              <div className="sw1-lines" aria-hidden>
                {LINE_LABELS.map((l) => (
                  <div key={l.text} className="sw1-lines__label" style={{ top: `${l.top}%` }}>
                    <span className="sw1-lines__full">{l.text}</span>
                    <span className="sw1-lines__abbr">{l.abbr}</span>
                  </div>
                ))}
              </div>

              {slots.map((slot) => {
                const id = positions[slot.key];
                const player = id ? playerMap.get(id) : null;
                const picked = admin && !!id && selectedPlayerId === id;
                return (
                  <div
                    key={slot.key}
                    className={`sw1-slot ${picked ? 'is-picked' : ''}`}
                    style={{ left: `${slot.x}%`, top: `${slot.y}%` }}
                    data-slot={slot.key}
                    onClick={() => {
                      if (!admin) return;
                      // Clicking the player who is already selected, in the slot they
                      // already hold, puts them down rather than re-placing them.
                      if (selectedPlayerId && selectedPlayerId === id) holdPlayer(null);
                      else if (selectedPlayerId) placeIntoSlot(slot.key, selectedPlayerId);
                      else if (id) holdPlayer(id); // pick up a placed player
                    }}
                    onDragOver={(e) => admin && e.preventDefault()}
                    onDrop={(e) => {
                      if (!admin) return;
                      e.preventDefault();
                      const dropped = e.dataTransfer.getData('text/plain') || selectedPlayerId;
                      if (dropped) placeIntoSlot(slot.key, dropped);
                    }}
                  >
                    {player ? (
                      <div
                        draggable={admin}
                        onDragStart={(e) => e.dataTransfer.setData('text/plain', player.id)}
                      >
                        <PlayerPlate player={player} visualMode={visualMode} teamJumperUrl={jumperImageUrl} compact />
                      </div>
                    ) : admin ? (
                      <div className="sw1-slot__empty">{slot.label}</div>
                    ) : null}
                  </div>
                );
              })}
            </div>
          </div>

          {/* Followers (ruck division) sit centred directly under the oval */}
          {(admin || benchByArea.followers.some(Boolean)) && (
            <div className="sw1-followers-wrap">
              <div className="sw1-grouplabel">Followers</div>
              <div className="sw1-followers">
              {[0, 1, 2].map((idx) => {
                const id = benchByArea.followers[idx];
                const player = id ? playerMap.get(id) : null;
                const picked = admin && !!id && selectedPlayerId === id;
                return (
                  <div key={idx} className="sw1-follower">
                    <div
                      className={`sw1-follower__slot ${picked ? 'is-picked' : ''} ${
                        player ? 'is-filled' : ''
                      }`}
                      onClick={() => {
                        if (!admin) return;
                        if (selectedPlayerId && selectedPlayerId === id) holdPlayer(null);
                        else if (selectedPlayerId) placeFollower(idx, selectedPlayerId);
                        else if (id) holdPlayer(id);
                      }}
                      onDragOver={(e) => admin && e.preventDefault()}
                      onDrop={(e) => {
                        if (!admin) return;
                        e.preventDefault();
                        const dropped = e.dataTransfer.getData('text/plain') || selectedPlayerId;
                        if (dropped) placeFollower(idx, dropped);
                      }}
                    >
                      {player ? (
                        <div
                          draggable={admin}
                          onDragStart={(e) => e.dataTransfer.setData('text/plain', player.id)}
                        >
                          <PlayerPlate player={player} visualMode={visualMode} teamJumperUrl={jumperImageUrl} compact />
                        </div>
                      ) : (
                        <div className="sw1-follower__empty">{FOLLOWER_LABELS[idx]}</div>
                      )}
                    </div>
                    <div className="sw1-follower__label">{FOLLOWER_LABELS[idx]}</div>
                  </div>
                );
              })}
              </div>
            </div>
          )}

          {/* Interchange — corner-floats on a wide graphic, but stacks under the
              followers when it's heavy (>6) so it never rides up over the oval. */}
          {renderBench('interchange') && (
            <div className={`sw1-interchange ${benchByArea.interchange.length === 0 ? 'sw1-zone--empty' : ''} ${benchByArea.interchange.length > 6 ? 'sw1-zone--stack' : ''}`}>
              {renderBench('interchange')}
            </div>
          )}

          {/* Emergencies last in the bench order */}
          {renderBench('emergencies') && (
            <div className={`sw1-emergencies ${benchByArea.emergencies.length === 0 ? 'sw1-zone--empty' : ''} ${benchByArea.emergencies.length > 6 ? 'sw1-zone--stack' : ''}`}>
              {renderBench('emergencies')}
            </div>
          )}
        </div>

        {/* The coaches' box. Outside .sw1-stage on purpose — Interchange and
            Emergencies float against the stage, so adding height inside it drags
            them off the oval. */}
        {showStaff && (
        <MatchDayStaff
          officials={officials}
          club={club}
          visualMode={visualMode}
          poloImageUrl={poloImageUrl}
          runnerImageUrl={runnerImageUrl}
          watermark={data.watermark ? (wmIsLogo && wmLogo ? { logo: wmLogo } : { text: wmText }) : null}
        />
        )}

        {/* Unavailable: admin-only — never shown on the public/embedded graphic */}
        {admin && renderBench('unavailable') && (
          <div className="sw1-unavailable-wrap">{renderBench('unavailable')}</div>
        )}

        <StatusLegend present={presentStatuses} />

        {/* The credit belongs on the week-to-week sheet, not on a keepsake. A
            grand final (premiership) sheet and a Team of the Century get framed
            and hung, so they carry no branding but the club's own. The download
            drops it too (see .sw1-exporting in the stylesheet): that file is
            what goes to the printer. */}
        {matchTier !== 'grand-final' && !showcase && (
          <footer className="sw1-footer">
            Powered by{' '}
            <a href="https://sportsweb.com.au" target="_blank" rel="noopener noreferrer">
              <strong>SportsWeb One</strong>
            </a>
          </footer>
        )}
      </div>
      </div>
      </div>

      {admin && (
        <div className="sw1-upgrade">
          <div className="sw1-upgrade__head">
            <strong>Upgrade to the full Match Centre</strong>
            <span>Your line-ups are just the start — add live match coverage your supporters check every week, all embedded on your site.</span>
          </div>
          <ul className="sw1-upgrade__list">
            <li><strong>Live Scores + Match Report</strong> — a live scoreboard through the game, then an auto-drafted match report to publish.</li>
            <li><strong>Fixtures &amp; Ladders</strong> — your draw and ladder, embedded and always up to date.</li>
          </ul>
          <a className="sw1-upgrade__btn" href={UPGRADE_URL} target="_blank" rel="noopener noreferrer">
            See upgrade plans &rarr;
          </a>
        </div>
      )}

      {admin && AI_TEAM_ENTRY && (
        <AskWidget
          title="Ask for help"
          placeholder="e.g. how do I add sponsors?"
          chunks={EDITOR_HELP}
          aiClubId={dbRefs.clubId}
          none="I couldn't find that in the help. Try other words, or use Chat with the SportsWeb team in the Quick Start guide."
          welfare={['If anyone is in danger right now, call 000.', 'For a safeguarding concern, speak to your club’s safeguarding officer or president.']}
        />
      )}
      {!admin && PUBLIC_ASK && (
        <AskWidget
          floating={false}
          title="Ask about this team"
          placeholder="e.g. is Smith playing? where's the game?"
          chunks={teamChunks({ clubName: club?.name ?? '', match, players, positions, followers, interchange, emergencies })}
          routes={TEAM_ROUTES}
          none="I can only answer about this team and game: who's named, where they're playing, and when and where the game is. That name or question isn't in this team."
          welfare={['If anyone is in danger right now, call 000.', 'For a safeguarding concern, please contact the club directly.']}
        />
      )}
    </div>
  );
}
