import { supabase } from './supabase';
import { resultFromRow, resultToRow } from './score';
import { isDataUrl, putImage } from './imageStore';
import type { TeamSheetData, Player, PositionKey, BenchArea, Official, OfficialRole, ArtPosition } from '../types';
import { isCentred, parsePosition } from './artPosition';

/** The database identifiers behind a loaded sheet, so a save updates (not duplicates). */
export interface DbRefs {
  clubId: string | null;
  teamId: string | null;
  fixtureId: string | null;
  lineupId: string | null;
  /** Whether the loaded line-up is the published (live) one. Lets the editor
   *  flag "unpublished changes" so the embed never silently lags the draft. */
  published?: boolean;
}

export interface LoadedSheet {
  data: TeamSheetData;
  refs: DbRefs;
}

export const EMPTY_REFS: DbRefs = { clubId: null, teamId: null, fixtureId: null, lineupId: null, published: false };

/**
 * True when an error is "the lineup_positions.status column isn't there yet" —
 * i.e. add-status.sql hasn't been run. Lets load + save fall back gracefully so
 * the app works before the migration (without status persistence) and lights it
 * up automatically once the column exists. Covers the Postgres undefined-column
 * code, the PostgREST schema-cache code, and the human-readable message.
 */
function isMissingStatusColumn(err: any): boolean {
  const code = err?.code;
  const msg = String(err?.message ?? '').toLowerCase();
  return (
    code === '42703' ||
    code === 'PGRST204' ||
    (msg.includes('status') && (msg.includes('does not exist') || msg.includes('schema cache')))
  );
}

/** True when an error looks like a not-yet-migrated column (so we can fall back). */
function isMissingColumn(err: any): boolean {
  return err?.code === '42703' || err?.code === 'PGRST204';
}

/** Match-day staff are stored as a JSON array on the lineup row. Anything that
 *  isn't a usable {role, name} pair is dropped rather than rendered as a blank
 *  plate, and an unknown role is ignored so an older/newer app version can't put
 *  a stray person on the graphic. */
/** lineups.art_settings → the sheet's picture positions and staff switch. */
/** lineups.art_settings holds the sheet's graphic-only choices: picture
 *  positions, the staff switch, the centre word and the finals plate text. */
function parseArtSettings(
  raw: any,
): Pick<
  TeamSheetData,
  'headshotPosition' | 'staffPosition' | 'showStaff' | 'centreWord' | 'plateTitle' | 'plateSubtitle' | 'showBolt' | 'jumperScale'
> {
  let v = raw;
  if (typeof v === 'string') {
    try {
      v = JSON.parse(v);
    } catch {
      return {};
    }
  }
  if (!v || typeof v !== 'object') return {};
  return {
    headshotPosition: parsePosition(v.headshot),
    staffPosition: parsePosition(v.staff),
    jumperScale: typeof v.jumperScale === 'number' && v.jumperScale !== 1 ? Math.min(1.6, Math.max(0.6, v.jumperScale)) : undefined,
    showStaff: v.showStaff === false ? false : undefined,
    centreWord: v.centreWord === 'vs' ? 'vs' : undefined,
    showBolt: v.showBolt === false ? false : undefined,
    plateTitle: typeof v.plateTitle === 'string' && v.plateTitle.trim() ? v.plateTitle.trim().slice(0, 60) : undefined,
    plateSubtitle:
      typeof v.plateSubtitle === 'string' && v.plateSubtitle.trim() ? v.plateSubtitle.trim().slice(0, 90) : undefined,
  };
}

function artSettingsFor(d: TeamSheetData): Record<string, unknown> | null {
  const out: Record<string, unknown> = {};
  if (!isCentred(d.headshotPosition)) out.headshot = d.headshotPosition;
  if (!isCentred(d.staffPosition)) out.staff = d.staffPosition;
  if (d.jumperScale && d.jumperScale !== 1) out.jumperScale = d.jumperScale;
  if (d.showStaff === false) out.showStaff = false;
  if (d.centreWord === 'vs') out.centreWord = 'vs';
  if (d.showBolt === false) out.showBolt = false;
  if (d.plateTitle?.trim()) out.plateTitle = d.plateTitle.trim().slice(0, 60);
  if (d.plateSubtitle?.trim()) out.plateSubtitle = d.plateSubtitle.trim().slice(0, 90);
  return Object.keys(out).length ? out : null;
}

function parseOfficials(raw: any): Official[] | undefined {
  if (!raw) return undefined;
  let arr: any = raw;
  if (typeof raw === 'string') {
    try {
      arr = JSON.parse(raw);
    } catch {
      return undefined;
    }
  }
  if (!Array.isArray(arr)) return undefined;
  const roles: OfficialRole[] = ['coach', 'assistant-coach', 'team-manager', 'runner'];
  const list = arr
    .filter((o: any) => o && roles.includes(o.role) && typeof o.name === 'string' && o.name.trim())
    .map((o: any) => ({
      role: o.role as OfficialRole,
      name: String(o.name).trim(),
      headshotUrl: typeof o.headshotUrl === 'string' && o.headshotUrl ? o.headshotUrl : undefined,
    }));
  return list.length ? list : undefined;
}

/** competition_logos is stored as a JSON array of image URLs/data-URLs. Be lenient
 *  about what comes back (array, JSON string, or null). */
function parseLogoList(raw: any): string[] | undefined {
  if (!raw) return undefined;
  let arr: any = raw;
  if (typeof raw === 'string') {
    try {
      arr = JSON.parse(raw);
    } catch {
      return undefined;
    }
  }
  if (!Array.isArray(arr)) return undefined;
  const list = arr.filter((x) => typeof x === 'string' && x.length);
  return list.length ? list : undefined;
}

/** Result of a save: the refs plus app-id -> db-id for every persisted player. */
export interface SaveResult {
  refs: DbRefs;
  playerIds: Map<string, string>;
  /** The library ids of the banners selected on this sheet, in order. Lets the
   *  editor write ids back onto freshly-uploaded banners so re-saving updates
   *  them instead of inserting duplicates. */
  bannerIds?: string[];
}

/**
 * Loads a team sheet from the SportsWeb One database and maps it to the app's
 * `TeamSheetData` shape, plus the DB ids so a later save updates the same rows.
 */
export async function loadTeamSheet(
  fixtureId: string,
  opts: { publishedOnly?: boolean } = {},
): Promise<LoadedSheet> {
  if (!supabase) throw new Error('Database is not configured.');

  const sb = supabase;
  const fixtureSelect = (withDateText: boolean, withScore = false) =>
    `id, round, match_date,${withDateText ? ' match_date_text,' : ''} match_time,${
      withScore ? ' show_score, club_goals, club_behinds, opponent_goals, opponent_behinds,' : ''
    }
     team:teams ( id, name, competition, club:clubs (
       id, name, short_name, primary_color, secondary_color, ink_color, logo_url, contact_email
     ) ),
     venue:venues ( name ),
     opponent:clubs!fixtures_opponent_club_id_fkey ( id, name, logo_url ),
     opponent_name, opponent_logo_url`;

  async function fetchFixture() {
    let res = await sb.from('fixtures').select(fixtureSelect(true, true)).eq('id', fixtureId).single();
    // Score columns only exist after add-final-score.sql — fall back without them.
    if (res.error && isMissingColumn(res.error)) {
      res = await sb.from('fixtures').select(fixtureSelect(true)).eq('id', fixtureId).single();
    }
    // The display-date column only exists after enable-writes.sql — fall back.
    if (res.error && /match_date_text/i.test(res.error.message)) {
      res = await sb.from('fixtures').select(fixtureSelect(false)).eq('id', fixtureId).single();
    }
    return res;
  }

  // Public/embed views only ever show a PUBLISHED line-up; the admin editor
  // loads the latest line-up whether it's a draft or live.
  const lineupQuery = (cols: string) => {
    let q = sb.from('lineups').select(cols + ', published').eq('fixture_id', fixtureId);
    if (opts.publishedOnly) q = q.eq('published', true);
    return q.order('published', { ascending: false }).limit(1).maybeSingle();
  };

  const fxPromise = fetchFixture();
  // Try to read saved display settings; fall back column-by-column if not migrated.
  let lnRes = await lineupQuery('id, visual_mode, watermark_source, jumper_image_url, vs_style, watermark_text, watermark_logo_url, competition_logos, banner_ids, showcase, hide_sponsors, match_tier, jumper_offset_x, jumper_offset_y, officials, polo_image_url, runner_image_url, art_settings');
  if (lnRes.error && isMissingColumn(lnRes.error)) lnRes = await lineupQuery('id, visual_mode, watermark_source, jumper_image_url, vs_style, watermark_text, watermark_logo_url, competition_logos, banner_ids, showcase, hide_sponsors, match_tier, jumper_offset_x, jumper_offset_y, officials, polo_image_url, runner_image_url');
  if (lnRes.error && isMissingColumn(lnRes.error)) lnRes = await lineupQuery('id, visual_mode, watermark_source, jumper_image_url, vs_style, watermark_text, watermark_logo_url, competition_logos, banner_ids, showcase, hide_sponsors, match_tier, jumper_offset_x, jumper_offset_y');
  if (lnRes.error && isMissingColumn(lnRes.error)) lnRes = await lineupQuery('id, visual_mode, watermark_source, jumper_image_url, vs_style, watermark_text, watermark_logo_url, competition_logos, banner_ids, showcase, hide_sponsors, match_tier');
  if (lnRes.error && isMissingColumn(lnRes.error)) lnRes = await lineupQuery('id, visual_mode, watermark_source, jumper_image_url, vs_style, watermark_text, watermark_logo_url, competition_logos, banner_ids, showcase, hide_sponsors');
  if (lnRes.error && isMissingColumn(lnRes.error)) lnRes = await lineupQuery('id, visual_mode, watermark_source, jumper_image_url, vs_style, watermark_text, watermark_logo_url, competition_logos, banner_ids');
  if (lnRes.error && isMissingColumn(lnRes.error)) lnRes = await lineupQuery('id, visual_mode, watermark_source, jumper_image_url, vs_style, watermark_text, watermark_logo_url, competition_logos');
  if (lnRes.error && isMissingColumn(lnRes.error)) lnRes = await lineupQuery('id, visual_mode, watermark_source, jumper_image_url, vs_style, watermark_text, watermark_logo_url');
  if (lnRes.error && isMissingColumn(lnRes.error)) lnRes = await lineupQuery('id, visual_mode, watermark_source, jumper_image_url, vs_style');
  if (lnRes.error && isMissingColumn(lnRes.error)) lnRes = await lineupQuery('id, visual_mode, watermark_source, jumper_image_url');
  if (lnRes.error && isMissingColumn(lnRes.error)) lnRes = await lineupQuery('id, visual_mode, watermark_source');
  if (lnRes.error && isMissingColumn(lnRes.error)) lnRes = await lineupQuery('id, visual_mode');
  if (lnRes.error && isMissingColumn(lnRes.error)) lnRes = await lineupQuery('id');
  const { data: fx, error: fxErr } = await fxPromise;
  const { data: lineup, error: lnErr } = lnRes as { data: any; error: any };

  if (fxErr) throw fxErr;
  if (lnErr) throw lnErr;
  if (!fx) throw new Error('Fixture not found.');

  const team = (fx as any).team;
  const club = team.club;

  const positions: Partial<Record<PositionKey, string>> = {};
  const bench: Record<string, string[]> = {
    followers: [],
    interchange: [],
    emergencies: [],
    unavailable: [],
  };
  const players: Player[] = [];

  if (lineup) {
    const selectWith = (withStatus: boolean) =>
      supabase!
        .from('lineup_positions')
        .select(
          `position_key, bench_area, sort_order${withStatus ? ', status' : ''},
           player:players ( id, number, first_name, last_name, display_name,
                            headshot_url, jumper_image_url, headshot_position, profile_url )`,
        )
        .eq('lineup_id', (lineup as any).id)
        .order('sort_order');

    let { data: rows, error: rowsErr } = await selectWith(true);
    if (rowsErr && isMissingStatusColumn(rowsErr)) {
      // add-status.sql not run yet — load everything else and skip status.
      ({ data: rows, error: rowsErr } = await selectWith(false));
    }
    if (rowsErr) throw rowsErr;

    for (const r of (rows as any[]) ?? []) {
      const p = r.player;
      const status = Array.isArray(r.status) && r.status.length ? (r.status as Player['status']) : undefined;
      players.push({
        id: p.id,
        dbId: p.id,
        number: p.number ?? '',
        name: p.display_name ?? `${p.first_name} ${p.last_name}`,
        headshotUrl: p.headshot_url ?? undefined,
        profileUrl: p.profile_url ?? undefined,
        jumperImageUrl: p.jumper_image_url ?? undefined,
        headshotPosition: parsePosition(p.headshot_position),
        sourceType: 'standalone',
        status,
      });
      if (r.position_key) positions[r.position_key as PositionKey] = p.id;
      else if (r.bench_area === 'followers') {
        // Followers are three labelled slots (Ruck/RR/Rover). Restore each to the
        // exact slot it was saved in (sort_order = slot index), leaving gaps empty
        // so a Rover saved with no Ruck doesn't slide up into the Ruck slot.
        bench.followers[r.sort_order ?? bench.followers.length] = p.id;
      } else if (r.bench_area) bench[r.bench_area].push(p.id);
    }
  }

  // Squad for THIS team (grade) — every player who has appeared in any of this
  // team's line-ups stays selectable across rounds, but players from OTHER teams
  // at the same club are NOT merged in. (When all teams share one club, a club-wide
  // merge polluted each team's squad with everyone — the "squad doesn't match the
  // field / adds to the previous team" bug.)
  //
  // [FUTURE — SportsWeb One linked clubs] When a club is SW1-linked, this is
  // where we'd merge players synced from the SportsWeb One club/team database
  // (sourceType 'sportsweb_one'), keyed by their SW1 external id so we never
  // create duplicates. SW1 remains the source of truth for those records.
  // Only the editor needs the rest of the squad — it fills the player picker. A
  // published embed renders the placed players already loaded above, so fetching
  // the remaining squad there is pure waste, and this is the most expensive read
  // in the app. The embed skips it.
  if (!opts.publishedOnly) {
    try {
      // Two steps, deliberately. lineup_positions holds one row per appearance,
      // so joining players straight onto it returned the same player — and the
      // same headshot, a base64 data URL up to ~1MB — once for every round they
      // played. Read the ids first with no image columns, then fetch each player
      // exactly once.
      const { data: appearances } = await supabase
        .from('lineup_positions')
        .select('player_id, lineup:lineups!inner ( fixture:fixtures!inner ( team_id ) )')
        .eq('lineup.fixture.team_id', team.id);

      const have = new Set(players.map((p) => p.id));
      const missing = [
        ...new Set(
          ((appearances as any[]) ?? [])
            .map((r) => r.player_id as string)
            .filter((id) => id && !have.has(id)),
        ),
      ];

      if (missing.length) {
        const { data: roster } = await supabase
          .from('players')
          .select(
            'id, number, first_name, last_name, display_name, headshot_url, jumper_image_url, headshot_position, profile_url',
          )
          .in('id', missing);
        for (const p of (roster as any[]) ?? []) {
          players.push({
            id: p.id,
            dbId: p.id,
            number: p.number ?? '',
            name: p.display_name ?? `${p.first_name ?? ''} ${p.last_name ?? ''}`.trim(),
            headshotUrl: p.headshot_url ?? undefined,
            profileUrl: p.profile_url ?? undefined,
            jumperImageUrl: p.jumper_image_url ?? undefined,
            headshotPosition: parsePosition(p.headshot_position),
            sourceType: 'standalone',
          });
        }
      }
    } catch {
      /* roster fetch is best-effort; placed players above are already loaded */
    }
  }

  // Sponsor banners are base64 data URLs up to ~2.3MB each and the club has 17 of
  // them, so fetching the whole library was ~30MB on every load. A published embed
  // only ever renders `rotating` — the full library exists for the editor's picker
  // — so it reads just the rows it will actually show.
  const sheetBannerIds: string[] | null = (lineup && (lineup as any).banner_ids) ?? null;
  const embedHidesSponsors =
    !!opts.publishedOnly && !!(lineup && (lineup as any).hide_sponsors);
  // A null banner_ids means "rotate the whole library" and still needs every row;
  // an explicit list (most published sheets) needs only those.
  const embedNeedsOnly = opts.publishedOnly && sheetBannerIds != null ? sheetBannerIds : null;

  let sponsorRows: any[] | null = null;
  if (!embedHidesSponsors && embedNeedsOnly?.length !== 0) {
    let sponsorQuery = supabase
      .from('sponsors')
      .select('id, name, tier, logo_url, banner_url, href')
      .eq('club_id', club.id)
      .eq('active', true);
    if (embedNeedsOnly) sponsorQuery = sponsorQuery.in('id', embedNeedsOnly);
    const { data: rows } = await sponsorQuery.order('sort_order');
    sponsorRows = rows as any[] | null;
  }

  const data: TeamSheetData = {
    club: {
      name: club.name,
      shortName: club.short_name ?? undefined,
      primaryColor: club.primary_color,
      secondaryColor: club.secondary_color,
      inkColor: club.ink_color ?? undefined,
      logoUrl: club.logo_url ?? undefined,
      contactEmail: club.contact_email ?? null,
    },
    match: {
      opponent: (fx as any).opponent?.name ?? (fx as any).opponent_name ?? 'TBC',
      opponentLogoUrl:
        (fx as any).opponent?.logo_url ?? (fx as any).opponent_logo_url ?? undefined,
      opponentClubId: (fx as any).opponent?.id ?? null,
      round: (fx as any).round ?? '',
      grade: team.name,
      competition: team.competition ?? undefined,
      date: (fx as any).match_date_text ?? (fx as any).match_date ?? '',
      time: (fx as any).match_time ?? '',
      venue: (fx as any).venue?.name ?? '',
      result: resultFromRow(fx as any),
    },
    players,
    lineup: {
      positions,
      followers: bench.followers,
      interchange: bench.interchange,
      emergencies: bench.emergencies,
      unavailable: bench.unavailable,
    },
    sponsors: (() => {
      const library = ((sponsorRows as any[]) ?? []).map((s) => ({
        id: s.id as string,
        name: s.name,
        tier: s.tier ?? undefined,
        logoUrl: s.logo_url ?? undefined,
        bannerUrl: s.banner_url ?? undefined,
        href: s.href ?? undefined,
      }));
      // banner_ids = the banners THIS sheet rotates. null/absent (old sheets or
      // pre-migration) → rotate the whole library, preserving prior behaviour.
      // An explicit empty array → rotate nothing.
      const sel: string[] | null = (lineup && (lineup as any).banner_ids) ?? null;
      const rotating =
        sel == null
          ? library
          : sel
              .map((id) => library.find((b) => b.id === id))
              .filter((b): b is (typeof library)[number] => !!b);
      return { rotating, library };
    })(),
    watermark: true,
    visualMode: (lineup && (lineup as any).visual_mode) || undefined,
    watermarkSource: (lineup && (lineup as any).watermark_source) || undefined,
    jumperImageUrl: (lineup && (lineup as any).jumper_image_url) || undefined,
    jumperOffset: (() => {
      const x = Number((lineup as any)?.jumper_offset_x) || 0;
      const y = Number((lineup as any)?.jumper_offset_y) || 0;
      return x || y ? { x, y } : undefined;
    })(),
    vsStyle: (lineup && (lineup as any).vs_style) || undefined,
    matchTier: (lineup && (lineup as any).match_tier) || undefined,
    watermarkText: (lineup && (lineup as any).watermark_text) || undefined,
    watermarkLogoUrl: (lineup && (lineup as any).watermark_logo_url) || undefined,
    competitionLogos: parseLogoList(lineup && (lineup as any).competition_logos),
    showcase: !!(lineup && (lineup as any).showcase),
    hideSponsors: !!(lineup && (lineup as any).hide_sponsors),
    officials: parseOfficials(lineup && (lineup as any).officials),
    poloImageUrl: (lineup && (lineup as any).polo_image_url) || undefined,
    runnerImageUrl: (lineup && (lineup as any).runner_image_url) || undefined,
    ...parseArtSettings(lineup && (lineup as any).art_settings),
  };

  return {
    data,
    refs: {
      clubId: club.id,
      teamId: team.id,
      fixtureId: (fx as any).id,
      lineupId: lineup ? (lineup as any).id : null,
      published: lineup ? !!(lineup as any).published : false,
    },
  };
}

/** Load the most recently created fixture's sheet — used by the "Load" button. */
export async function loadLatestTeamSheet(
  opts: { publishedOnly?: boolean } = {},
): Promise<LoadedSheet | null> {
  if (!supabase) throw new Error('Database is not configured.');
  const { data, error } = await supabase
    .from('fixtures')
    .select('id')
    .order('created_at', { ascending: false })
    .limit(1);
  if (error) throw error;
  if (!data || data.length === 0) return null;
  return loadTeamSheet((data[0] as any).id, opts);
}

/**
 * Resolve a SportsWeb One club id to this app's own club id.
 *
 * SportsWeb One links a club by passing `?sw1club=<its uuid>`; that value only
 * means something to SportsWeb One, so it is looked up against the
 * `clubs.sportsweb_club_id` column rather than used directly. Standalone
 * customers have no link and are unaffected.
 *
 * Returns null when the club has not been linked yet. Callers must treat that as
 * "no data for this club" and NOT fall back to the latest sheet from any club —
 * a club arriving from SportsWeb One must never be shown another club's line-up.
 */
export async function resolveClubIdFromSportsWeb(sw1ClubId: string): Promise<string | null> {
  if (!supabase) throw new Error('Database is not configured.');
  const trimmed = sw1ClubId.trim();
  if (!trimmed) return null;
  const { data, error } = await supabase
    .from('clubs')
    .select('id')
    .eq('sportsweb_club_id', trimmed)
    .maybeSingle();
  if (error) {
    console.error('SportsWeb club link lookup failed', error);
    return null;
  }
  return (data as { id: string } | null)?.id ?? null;
}

/**
 * Latest team sheet for a club (optionally a single grade), newest first. This
 * powers the auto-updating embed: a club page embeds by club+grade rather than a
 * pinned fixture, so it always shows whatever is currently published for that
 * grade — no code change needed each round. Walks newest→oldest and returns the
 * first fixture that resolves under the given options (so with publishedOnly it
 * skips drafts and lands on the most recent LIVE team).
 */
/**
 * A club plus the rows merged into it (clubs.merged_into, 18 Dec 2026): one real club
 * that ended up split over several rows - Geelong AFL Masters is four. This replaces
 * matching clubs by NAME, which also swept in any unrelated club sharing the name.
 * Any member's id resolves to the whole family, so every old embed link keeps working.
 */
async function clubFamilyIds(clubId: string): Promise<string[]> {
  if (!supabase) return [clubId];
  const sb = supabase;
  const { data: row, error } = await sb.from('clubs').select('id, merged_into').eq('id', clubId).maybeSingle();
  if (error) {
    // Only before membership-A2 is applied (no merged_into column). Release order puts A2 first.
    console.error('Club family lookup failed; using this club only', error);
    return [clubId];
  }
  const root = ((row as any)?.merged_into as string | null) ?? clubId;
  const { data: family, error: e2 } = await sb
    .from('clubs')
    .select('id')
    .or(`id.eq.${root},merged_into.eq.${root}`);
  if (e2 || !family?.length) return [root];
  return (family as any[]).map((r) => r.id as string);
}

export async function loadLatestForClubGrade(
  clubId: string,
  grade: string | null,
  opts: { publishedOnly?: boolean } = {},
): Promise<LoadedSheet | null> {
  if (!supabase) throw new Error('Database is not configured.');
  const sb = supabase;
  // By club family, not NAME (18 Dec 2026). Name matching could show - and then save
  // into - an unrelated club that shares the name.
  const family = await clubFamilyIds(clubId);
  let q = sb
    .from('fixtures')
    .select('id, created_at, team:teams!inner ( name, club_id )')
    .in('team.club_id', family)
    .order('created_at', { ascending: false })
    .limit(20);
  if (grade) q = q.eq('team.name', grade);
  const { data, error } = await q;
  if (error) throw error;
  if (!data || data.length === 0) return null;
  // Work out WHICH fixture has a side named on it before loading anything heavy.
  // This used to load each candidate's complete sheet in turn — up to 20 full team
  // sheets, every one re-fetching sponsors and player images — purely to discover
  // which fixture to show. Two cheap id-only reads answer the same question.
  const ids = (data as any[]).map((r) => r.id as string);

  let lineupQ = sb.from('lineups').select('id, fixture_id').in('fixture_id', ids);
  if (opts.publishedOnly) lineupQ = lineupQ.eq('published', true);
  const { data: lineupRows } = await lineupQ;
  const lineupIds = ((lineupRows as any[]) ?? []).map((l) => l.id as string);

  // "Has a team" means an on-field position or a follower/interchange spot — the
  // same test the old per-sheet check applied, just asked of the database.
  const filledLineups = new Set<string>();
  if (lineupIds.length) {
    const { data: posRows } = await sb
      .from('lineup_positions')
      .select('lineup_id')
      .in('lineup_id', lineupIds)
      .or('position_key.not.is.null,bench_area.in.(followers,interchange)');
    for (const r of (posRows as any[]) ?? []) filledLineups.add(r.lineup_id as string);
  }

  const fixturesWithTeam = new Set(
    ((lineupRows as any[]) ?? [])
      .filter((l) => filledLineups.has(l.id))
      .map((l) => l.fixture_id as string),
  );
  // `ids` is already newest-first, so the first hit is the newest named side.
  const chosen = ids.find((id) => fixturesWithTeam.has(id));
  if (chosen) return await loadTeamSheet(chosen, opts);

  // Nothing has a side named on it yet — show the newest sheet we can load rather
  // than nothing, as before. Bounded so this fallback can't become the old loop.
  for (const id of ids.slice(0, 3)) {
    try {
      const sheet = await loadTeamSheet(id, opts);
      if (sheet) return sheet;
    } catch {
      /* try the next-newest */
    }
  }
  return null;
}

/** A club's own name, colours and logo - for a club that has no saved team yet,
 *  so the editor starts as that club rather than the sample one (and a first save
 *  lands under it, not under whatever name the sample sheet carried). */
export async function loadClubBasics(clubId: string): Promise<Partial<import('../types').Club> | null> {
  if (!supabase) return null;
  const { data } = await supabase
    .from('clubs')
    .select('name, short_name, primary_color, secondary_color, ink_color, logo_url, contact_email')
    .eq('id', clubId)
    .maybeSingle();
  if (!data) return null;
  const c = data as any;
  const out: Partial<import('../types').Club> = { name: c.name };
  if (c.short_name) out.shortName = c.short_name;
  if (c.primary_color) out.primaryColor = c.primary_color;
  if (c.secondary_color) out.secondaryColor = c.secondary_color;
  if (c.ink_color) out.inkColor = c.ink_color;
  if (c.logo_url) out.logoUrl = c.logo_url;
  out.contactEmail = c.contact_email ?? null;
  return out;
}

export interface OpponentClub {
  id: string;
  name: string;
  logoUrl?: string | null;
  /** 'club' = a real row in the clubs table (links via opponent_club_id FK).
   *  'directory' = a media-officer entry in opponent_clubs (name + logo only). */
  source?: 'club' | 'directory';
}

/**
 * Opponent picker options = this club's OWN opposition list (opponent_clubs rows
 * with its club_id), A-Z. Each club keeps its own list (Carson, 27 Oct 2026: a new
 * club was shown another club's opposition, and every club using the app). No
 * club yet (an unsaved sheet) means an empty list - the free-text opponent field
 * still works. The home club is skipped by name, defensively.
 */
export async function listOpponentClubs(
  homeClubId: string | null,
  homeClubName?: string | null,
): Promise<OpponentClub[]> {
  if (!supabase || !homeClubId) return [];
  const homeLc = (homeClubName ?? '').trim().toLowerCase();
  const { data, error } = await supabase
    .from('opponent_clubs')
    .select('id, name, logo_url')
    .eq('club_id', homeClubId)
    .order('name', { ascending: true });
  if (error) throw error;
  return ((data as any[]) ?? [])
    .filter((c) => !(homeLc && String(c.name ?? '').trim().toLowerCase() === homeLc))
    .map((c) => ({ id: c.id, name: c.name, logoUrl: c.logo_url ?? null, source: 'directory' as const }));
}

/** Add a media-officer opposition club (name + optional logo data URL). */
export async function addOpponentClub(
  name: string,
  logoUrl: string | null | undefined,
  clubId: string | null,
): Promise<OpponentClub | null> {
  if (!supabase) return null;
  const clean = name.trim();
  if (!clean) return null;
  if (!clubId) throw new Error('Save this team once first, so the opposition club is kept in your club\'s own list.');
  const { data, error } = await supabase
    .from('opponent_clubs')
    .insert({ name: clean, logo_url: logoUrl ?? null, club_id: clubId })
    .select('id, name, logo_url')
    .single();
  if (error) throw error;
  return {
    id: (data as any).id,
    name: (data as any).name,
    logoUrl: (data as any).logo_url ?? null,
    source: 'directory',
  };
}

/** Remove a media-officer opposition club from the directory. */
export async function deleteOpponentClub(id: string): Promise<void> {
  if (!supabase) return;
  const { error } = await supabase.from('opponent_clubs').delete().eq('id', id);
  if (error) throw error;
}

/** A saved team in the recall list (one per fixture = round/date/grade). */
export interface SavedSheet {
  fixtureId: string;
  round: string | null;
  dateText: string | null;
  grade: string | null;
  opponent: string | null;
  /** The opponent logo that was used on this past sheet (free-text data URL). */
  opponentLogo: string | null;
  venue: string | null;
}

/**
 * Lists saved team sheets for ONE club (the recall picker), newest first. Each
 * row is one fixture (a round/date under a grade). Scoped by club so clubs never
 * see each other's teams — the first cut of multi-tenant isolation. Read-only.
 */
export async function listSavedSheets(clubId: string | null): Promise<SavedSheet[]> {
  if (!supabase || !clubId) return [];
  const sb = supabase;
  // By club family, not NAME (18 Dec 2026): name matching merged every same-named club.
  const family = await clubFamilyIds(clubId);
  const run = (withDateText: boolean) => {
    const cols = `id, round,${withDateText ? ' match_date_text,' : ''} opponent_name, opponent_logo_url, venue:venues ( name ), created_at, team:teams!inner ( name, club_id )`;
    return sb.from('fixtures').select(cols).in('team.club_id', family).order('created_at', { ascending: false });
  };

  let res = await run(true);
  if (res.error && /match_date_text/i.test(res.error.message)) res = await run(false);
  if (res.error) return [];

  const rows = ((res.data as any[]) ?? []).map((f) => ({
    fixtureId: f.id as string,
    round: f.round ?? null,
    dateText: f.match_date_text ?? null,
    grade: f.team?.name ?? null,
    opponent: f.opponent_name ?? null,
    opponentLogo: f.opponent_logo_url ?? null,
    venue: f.venue?.name ?? null,
  }));
  return rows;
}

/** A player who has appeared for ANY team at the club — for the opt-in
 * cross-team search. Distinct from the current squad. */
export interface ClubPlayer {
  id: string;
  number: string;
  name: string;
  headshotUrl?: string;
  profileUrl?: string;
  jumperImageUrl?: string;
  headshotPosition?: ArtPosition;
}

/**
 * Lists every player who has appeared in a line-up for any team at this club,
 * deduped. Powers the opt-in "add from another team at your club" search in the
 * squad list. Deliberately NOT merged into the squad automatically — that was
 * the old squad-pollution bug. Callers add individual players on demand; the
 * player attaches to this team naturally when the sheet is saved. Best-effort:
 * returns [] on any error so the editor never blocks on it.
 */
export async function listClubPlayers(clubId: string | null): Promise<ClubPlayer[]> {
  if (!supabase || !clubId) return [];
  const sb = supabase;
  try {
    // 1) Every team at this club (and rows merged into it), not matched by name (18 Dec 2026).
    const { data: teams } = await sb.from('teams').select('id').in('club_id', await clubFamilyIds(clubId));
    const teamIds = ((teams as any[]) ?? []).map((t) => t.id).filter(Boolean);
    if (teamIds.length === 0) return [];

    // 2) Players who've appeared for ANY of those teams. Reuses the exact filter
    // path proven by the per-team roster load (lineup.fixture.team_id), just
    // widened from .eq to .in — more reliable than a deep team.club_id filter.
    const { data } = await sb
      .from('lineup_positions')
      .select(
        `player:players ( id, number, first_name, last_name, display_name, headshot_url, jumper_image_url, headshot_position, profile_url ),
         lineup:lineups!inner ( fixture:fixtures!inner ( team_id ) )`,
      )
      .in('lineup.fixture.team_id', teamIds);
    const seen = new Set<string>();
    const out: ClubPlayer[] = [];
    for (const row of (data as any[]) ?? []) {
      const p = row.player;
      if (!p || seen.has(p.id)) continue;
      seen.add(p.id);
      out.push({
        id: p.id,
        number: p.number ?? '',
        name: p.display_name ?? `${p.first_name ?? ''} ${p.last_name ?? ''}`.trim(),
        headshotUrl: p.headshot_url ?? undefined,
        profileUrl: p.profile_url ?? undefined,
        jumperImageUrl: p.jumper_image_url ?? undefined,
        headshotPosition: parsePosition(p.headshot_position),
      });
    }
    return out;
  } catch {
    return [];
  }
}

/** Filesystem-safe key for a Storage path. The content hash appended by putImage
 *  is what actually makes the path unique, so this only has to be tidy. */
function slug(value: string | null | undefined, fallback: string): string {
  const s = (value ?? '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
  return s.slice(0, 40) || fallback;
}

/**
 * Returns a copy of the sheet with every inlined base64 image replaced by a
 * Storage link. Uploads run concurrently; anything already a link is left alone.
 */
async function imagesToStorage(d: TeamSheetData, clubId: string): Promise<TeamSheetData> {
  // Every upload lives under the club's own folder (18 Dec 2026), so storage rules can
  // say "you may add images to your club's folder" and nothing else.
  const jobs: Promise<void>[] = [];
  const move = (
    read: () => string | null | undefined,
    write: (url: string | null | undefined) => void,
    folder: string,
    key: string,
  ) => {
    if (!isDataUrl(read())) return;
    jobs.push(putImage(read(), `${clubId}/${folder}`, key).then(write));
  };

  const next: TeamSheetData = {
    ...d,
    club: { ...d.club },
    match: { ...d.match },
    players: d.players.map((p) => ({ ...p })),
    officials: d.officials?.map((o) => ({ ...o })),
    sponsors: d.sponsors && {
      rotating: (d.sponsors.rotating ?? []).map((s) => ({ ...s })),
      library: (d.sponsors.library ?? []).map((s) => ({ ...s })),
    },
  };

  move(() => next.club.logoUrl, (u) => (next.club.logoUrl = u ?? undefined), 'clubs', slug(next.club.name, 'club'));
  move(
    () => next.match.opponentLogoUrl,
    (u) => (next.match.opponentLogoUrl = u ?? undefined),
    'opponents',
    slug(next.match.opponent, 'opponent'),
  );
  move(() => next.jumperImageUrl, (u) => (next.jumperImageUrl = u ?? undefined), 'jumpers', slug(next.club.name, 'jumper'));
  move(() => next.poloImageUrl, (u) => (next.poloImageUrl = u ?? undefined), 'staff', slug(next.club.name, 'polo'));
  move(
    () => next.runnerImageUrl,
    (u) => (next.runnerImageUrl = u ?? undefined),
    'staff',
    slug(next.club.name, 'runner'),
  );
  for (const o of next.officials ?? []) {
    move(() => o.headshotUrl, (u) => (o.headshotUrl = u ?? undefined), 'staff', slug(o.name || o.role, 'official'));
  }
  move(
    () => next.watermarkLogoUrl,
    (u) => (next.watermarkLogoUrl = u ?? undefined),
    'watermarks',
    slug(next.watermarkText || next.club.name, 'watermark'),
  );

  for (const p of next.players) {
    const key = slug(p.dbId || p.id || p.name, 'player');
    move(() => p.headshotUrl, (u) => (p.headshotUrl = u ?? undefined), 'headshots', key);
    move(() => p.jumperImageUrl, (u) => (p.jumperImageUrl = u ?? undefined), 'jumpers', key);
  }

  // rotating and library overlap; content-addressed paths mean a shared image is
  // uploaded to the same object either way.
  for (const list of [next.sponsors?.rotating ?? [], next.sponsors?.library ?? []]) {
    for (const s of list) {
      const key = slug(s.id || s.name, 'sponsor');
      move(() => s.logoUrl, (u) => (s.logoUrl = u ?? undefined), 'sponsors', key);
      move(() => s.bannerUrl, (u) => (s.bannerUrl = u ?? undefined), 'sponsors', key);
    }
  }

  if (Array.isArray(next.competitionLogos)) {
    const logos = [...next.competitionLogos];
    logos.forEach((logo, i) => {
      if (!isDataUrl(logo)) return;
      jobs.push(
        putImage(logo, `${clubId}/competitions`, `${slug(next.match.competition, 'comp')}-${i}`).then((u) => {
          if (typeof u === 'string') logos[i] = u;
        }),
      );
    });
    next.competitionLogos = logos;
  }

  await Promise.all(jobs);
  return next;
}

/**
 * Saves the current sheet back to the database. Updates the rows in `refs` when
 * present, otherwise creates fresh ones. Returns the (possibly new) refs.
 *
 * Requires the dev write policy from supabase/enable-writes.sql. Writes are
 * sequential (not one transaction) — fine for the editor; production should
 * move this behind a transactional, auth-guarded function.
 */
/** Turn the raw unique-violation on players_club_number_uniq into something a
 *  coach can act on. Reaching this means a number was about to be written onto a
 *  row that belongs to a different player -- refusing is the point. */
function numberConflict(err: any, numbers: string[]): Error {
  if (err?.code === '23505' && /club.*number|players_club_number_uniq/i.test(String(err?.message) + String(err?.details))) {
    return new Error(
      `That guernsey number is already used by another player at this club, so nothing was saved ` +
        `(numbers in this save: ${numbers.join(', ')}). Change the number, or edit the existing player instead.`,
    );
  }
  return err instanceof Error ? err : new Error(String(err?.message ?? err));
}

export async function saveTeamSheet(
  d: TeamSheetData,
  refs: DbRefs,
  opts: { publish?: boolean } = {},
): Promise<SaveResult> {
  const publish = opts.publish ?? true;
  if (!supabase) throw new Error('Database is not configured.');

  // Push any freshly-pasted/cropped images into Storage FIRST, so everything
  // written below saves a short https link instead of a multi-megabyte base64
  // data URL inlined into the row. Done once here rather than at each of the ten
  // write sites. Values that are already links pass through untouched, and an
  // upload that fails falls back to the original, so a save never loses an image.
  // 1. club — ALWAYS the club the editor was opened for, by id (18 Dec 2026). It used
  //    to find-or-create by NAME, which attached a save to whichever club happened to
  //    share the name (four "Geelong" rows; a Dookie draft once saved as "Riverton
  //    Hawks"). No id = no save: the editor must pick a club first.
  const clubId = refs.clubId;
  if (!clubId) {
    throw new Error('Choose your club at the top of the editor first, then save.');
  }
  d = await imagesToStorage(d, clubId);

  const clubFields = {
    name: d.club.name || 'My Club',
    short_name: d.club.shortName ?? null,
    primary_color: d.club.primaryColor,
    secondary_color: d.club.secondaryColor,
    ink_color: d.club.inkColor ?? '#0c2340',
    logo_url: d.club.logoUrl ?? null,
    // Only written when this sheet knows it (loaded from the club or typed in), so an old sheet
    // without it never wipes the club's email.
    ...(d.club.contactEmail !== undefined ? { contact_email: (d.club.contactEmail ?? '').trim() || null } : {}),
  };
  {
    // .select() so a refused update (0 rows, no error under row-level security) is
    // caught here instead of looking like a successful save.
    const { data: updated, error: ue } = await supabase
      .from('clubs')
      .update(clubFields)
      .eq('id', clubId)
      .select('id');
    if (ue) throw ue;
    if (!updated || updated.length === 0) {
      throw Object.assign(new Error('new row violates row-level security policy for table "clubs"'), { code: '42501' });
    }
  }

  // 2. team (find-or-create by club + grade name; the grade IS the identity, so
  //    switching grade targets a different team rather than renaming this one) --
  const gradeName = d.match.grade || 'Seniors';
  let teamId: string;
  {
    const { data: existing, error: te } = await supabase
      .from('teams')
      .select('id')
      .eq('club_id', clubId)
      .eq('name', gradeName)
      .limit(1);
    if (te) throw te;
    if (existing && existing.length) {
      teamId = (existing[0] as any).id;
      await supabase.from('teams').update({ competition: d.match.competition ?? null }).eq('id', teamId);
    } else {
      const { data: t, error: e2 } = await supabase
        .from('teams')
        .insert({ club_id: clubId, name: gradeName, competition: d.match.competition ?? null })
        .select('id')
        .single();
      if (e2) throw e2;
      teamId = (t as any).id;
    }
  }

  // 3. venue (find by name, else create) --------------------------------------
  let venueId: string | null = null;
  const venueName = d.match.venue?.trim();
  if (venueName) {
    // Each club keeps its own grounds (27 Oct 2026) - never another club's row.
    const { data: found } = await supabase.from('venues').select('id').eq('club_id', clubId).eq('name', venueName).limit(1);
    if (found && found.length) {
      venueId = (found[0] as any).id;
    } else {
      const { data: v, error: ev } = await supabase
        .from('venues')
        .insert({ name: venueName, club_id: clubId })
        .select('id')
        .single();
      if (ev) throw ev;
      venueId = (v as any).id;
    }
  }

  // 4. fixture (find-or-create by team + round + date → one saved team each) ---
  const roundVal = d.match.round?.trim() ? d.match.round.trim() : null;
  const dateVal = d.match.date?.trim() ? d.match.date.trim() : null;
  const fixtureFields = {
    team_id: teamId,
    round: roundVal,
    match_date_text: dateVal,
    match_time: d.match.time ?? null,
    venue_id: venueId,
    opponent_name: d.match.opponent ?? null,
    opponent_logo_url: d.match.opponentLogoUrl ?? null,
    opponent_club_id: d.match.opponentClubId ?? null,
  };
  // The final score rides with the fixture. Kept separate so a project that
  // hasn't run add-final-score.sql still saves everything else.
  const fixtureWithScore = { ...fixtureFields, ...resultToRow(d.match.result) };
  let fixtureId: string;
  {
    let q = supabase.from('fixtures').select('id').eq('team_id', teamId);
    q = roundVal === null ? q.is('round', null) : q.eq('round', roundVal);
    q = dateVal === null ? q.is('match_date_text', null) : q.eq('match_date_text', dateVal);
    const { data: existing, error: fe } = await q.limit(1);
    if (fe) throw fe;
    if (existing && existing.length) {
      fixtureId = (existing[0] as any).id;
      let { error: ue } = await supabase.from('fixtures').update(fixtureWithScore).eq('id', fixtureId);
      if (ue && isMissingColumn(ue)) ({ error: ue } = await supabase.from('fixtures').update(fixtureFields).eq('id', fixtureId));
      if (ue) throw ue;
    } else {
      let { data: fx, error: e4 } = await supabase.from('fixtures').insert(fixtureWithScore).select('id').single();
      if (e4 && isMissingColumn(e4)) ({ data: fx, error: e4 } = await supabase.from('fixtures').insert(fixtureFields).select('id').single());
      if (e4) throw e4;
      fixtureId = (fx as any).id;
    }
  }

  // 5. lineup (one per fixture) -----------------------------------------------
  let lineupId: string;
  {
    const { data: existing, error: le } = await supabase
      .from('lineups')
      .select('id')
      .eq('fixture_id', fixtureId)
      // Prefer the PUBLISHED row (and newest) so a save updates the same row the
      // public embed reads. Without this, a fixture with more than one lineup row
      // could have the watermark/jumper written to one row while the embed shows
      // another — exactly the "embed still says Sponsor" symptom.
      .order('published', { ascending: false })
      .order('created_at', { ascending: false })
      .limit(1);
    if (le) throw le;

    const vmode = d.visualMode ?? 'none';
    const wmsrc = d.watermarkSource ?? null;
    const jumper = d.jumperImageUrl ?? null;
    const vstyle = d.vsStyle ?? null;
    const wmtext = d.watermarkText ?? null;
    const wmlogo = d.watermarkLogoUrl ?? null;
    const complogos = JSON.stringify(d.competitionLogos ?? []);
    const showcase = !!(d as any).showcase;
    const hideSponsors = !!(d as any).hideSponsors;
    const tier = d.matchTier ?? null;
    // Null, not 0, when the jumper hasn't been moved: an untouched sheet stays
    // byte-for-byte what it was.
    const jx = d.jumperOffset?.x ? d.jumperOffset.x : null;
    const jy = d.jumperOffset?.y ? d.jumperOffset.y : null;
    // Match-day staff ride on the lineup row as JSON: they are not players, so
    // they never become rows in players/lineup_positions.
    const staff = JSON.stringify(
      (d.officials ?? [])
        .map((o) => ({ ...o, name: o.name.trim() }))
        .filter((o) => o.name),
    );
    const polo = d.poloImageUrl ?? null;
    const runner = d.runnerImageUrl ?? null;
    // Picture positions and the staff on/off switch share one JSON column, so
    // the next setting like them doesn't need another migration. Null when
    // everything is at its default.
    const art = artSettingsFor(d);
    if (existing && existing.length) {
      lineupId = (existing[0] as any).id;
      // Publish marks it live. A draft save updates the data + display settings and
      // leaves the live/offline status untouched (re-editing a live team never blanks it).
      const live = publish ? { published: true } : {};
      // Progressive fallback: keep the CORE display settings (visual mode + jumper)
      // as long as possible, only shedding the newest optional columns if a column
      // is genuinely missing. A real failure (RLS, payload) is thrown, not swallowed —
      // otherwise a failed publish silently leaves the old, jumper-less row live.
      const patches: Record<string, any>[] = [
        { visual_mode: vmode, watermark_source: wmsrc, jumper_image_url: jumper, jumper_offset_x: jx, jumper_offset_y: jy, vs_style: vstyle, watermark_text: wmtext, watermark_logo_url: wmlogo, competition_logos: complogos, showcase, hide_sponsors: hideSponsors, match_tier: tier, officials: staff, polo_image_url: polo, runner_image_url: runner, art_settings: art, ...live },
        { visual_mode: vmode, watermark_source: wmsrc, jumper_image_url: jumper, jumper_offset_x: jx, jumper_offset_y: jy, vs_style: vstyle, watermark_text: wmtext, watermark_logo_url: wmlogo, competition_logos: complogos, showcase, hide_sponsors: hideSponsors, match_tier: tier, officials: staff, polo_image_url: polo, runner_image_url: runner, ...live },
        { visual_mode: vmode, watermark_source: wmsrc, jumper_image_url: jumper, jumper_offset_x: jx, jumper_offset_y: jy, vs_style: vstyle, watermark_text: wmtext, watermark_logo_url: wmlogo, competition_logos: complogos, showcase, hide_sponsors: hideSponsors, match_tier: tier, ...live },
        { visual_mode: vmode, watermark_source: wmsrc, jumper_image_url: jumper, vs_style: vstyle, watermark_text: wmtext, watermark_logo_url: wmlogo, competition_logos: complogos, showcase, hide_sponsors: hideSponsors, match_tier: tier, ...live },
        { visual_mode: vmode, watermark_source: wmsrc, jumper_image_url: jumper, vs_style: vstyle, watermark_text: wmtext, watermark_logo_url: wmlogo, competition_logos: complogos, showcase, hide_sponsors: hideSponsors, ...live },
        { visual_mode: vmode, watermark_source: wmsrc, jumper_image_url: jumper, vs_style: vstyle, watermark_text: wmtext, watermark_logo_url: wmlogo, ...live },
        { visual_mode: vmode, watermark_source: wmsrc, jumper_image_url: jumper, vs_style: vstyle, ...live },
        { visual_mode: vmode, watermark_source: wmsrc, jumper_image_url: jumper, ...live },
        { visual_mode: vmode, watermark_source: wmsrc, ...live },
        { visual_mode: vmode, ...live },
        ...(publish ? [{ published: true }] : []),
      ];
      let ue: any = null;
      for (const p of patches) {
        const r = await supabase.from('lineups').update(p).eq('id', lineupId);
        ue = r.error;
        if (!ue) break;
        if (!isMissingColumn(ue)) break; // real error — stop and surface it below
      }
      if (ue) throw ue;
    } else {
      const live = { published: publish };
      const inserts: Record<string, any>[] = [
        { fixture_id: fixtureId, ...live, visual_mode: vmode, watermark_source: wmsrc, jumper_image_url: jumper, jumper_offset_x: jx, jumper_offset_y: jy, vs_style: vstyle, watermark_text: wmtext, watermark_logo_url: wmlogo, competition_logos: complogos, showcase, hide_sponsors: hideSponsors, match_tier: tier, officials: staff, polo_image_url: polo, runner_image_url: runner, art_settings: art },
        { fixture_id: fixtureId, ...live, visual_mode: vmode, watermark_source: wmsrc, jumper_image_url: jumper, jumper_offset_x: jx, jumper_offset_y: jy, vs_style: vstyle, watermark_text: wmtext, watermark_logo_url: wmlogo, competition_logos: complogos, showcase, hide_sponsors: hideSponsors, match_tier: tier, officials: staff, polo_image_url: polo, runner_image_url: runner },
        { fixture_id: fixtureId, ...live, visual_mode: vmode, watermark_source: wmsrc, jumper_image_url: jumper, jumper_offset_x: jx, jumper_offset_y: jy, vs_style: vstyle, watermark_text: wmtext, watermark_logo_url: wmlogo, competition_logos: complogos, showcase, hide_sponsors: hideSponsors, match_tier: tier },
        { fixture_id: fixtureId, ...live, visual_mode: vmode, watermark_source: wmsrc, jumper_image_url: jumper, vs_style: vstyle, watermark_text: wmtext, watermark_logo_url: wmlogo, competition_logos: complogos, showcase, hide_sponsors: hideSponsors, match_tier: tier },
        { fixture_id: fixtureId, ...live, visual_mode: vmode, watermark_source: wmsrc, jumper_image_url: jumper, vs_style: vstyle, watermark_text: wmtext, watermark_logo_url: wmlogo, competition_logos: complogos, showcase, hide_sponsors: hideSponsors },
        { fixture_id: fixtureId, ...live, visual_mode: vmode, watermark_source: wmsrc, jumper_image_url: jumper, vs_style: vstyle, watermark_text: wmtext, watermark_logo_url: wmlogo },
        { fixture_id: fixtureId, ...live, visual_mode: vmode, watermark_source: wmsrc, jumper_image_url: jumper, vs_style: vstyle },
        { fixture_id: fixtureId, ...live, visual_mode: vmode, watermark_source: wmsrc, jumper_image_url: jumper },
        { fixture_id: fixtureId, ...live, visual_mode: vmode, watermark_source: wmsrc },
        { fixture_id: fixtureId, ...live, visual_mode: vmode },
        { fixture_id: fixtureId, ...live },
      ];
      let ins: any = null;
      for (const payload of inserts) {
        ins = await supabase.from('lineups').insert(payload).select('id').single();
        if (!ins.error) break;
        if (!isMissingColumn(ins.error)) break;
      }
      if (ins.error) throw ins.error;
      lineupId = (ins.data as any).id;
    }
  }

  // 6. players -> map app id -> db id -----------------------------------------
  // [FUTURE — SW1] Once add-source-type.sql is run, include
  //   player_source_type: p.sourceType ?? 'standalone', external_id: p.externalId
  // here, and for sourceType 'sportsweb_one' upsert on (player_source_type,
  // external_id) instead so SW1-owned records are never duplicated.
  const idMap = new Map<string, string>(); // app id -> db id (for lineup_positions)
  const playerIds = new Map<string, string>(); // app id -> db id (returned for dedupe/write-back)

  const splitName = (full: string) => {
    const parts = full.trim().split(/\s+/);
    const first = parts.shift() ?? full;
    return { first: first || full, last: parts.join(' ') };
  };

  // 6a. Numbered players.
  //
  // This used to upsert on (club_id, number), which treats the guernsey number as
  // the player's IDENTITY. It is not -- numbers get reassigned. Giving a player a
  // number that another player already held silently OVERWROTE that player's row
  // with this one's name and headshot. The record stopped being J. Berry and
  // became R. Hoskin everywhere it was referenced, including in already-published
  // line-ups, because lineup_positions point at player_id. It hit about five
  // players before Carson caught it and repaired them by hand.
  //
  // A player we already hold an id for is now written BY ID, so changing a number
  // only ever rewrites that player's own row. A number that genuinely collides
  // trips players_club_number_uniq and is reported, never applied on top of
  // somebody else.
  const numbered = d.players.filter((p) => p.number && p.number.trim());
  if (numbered.length) {
    const numOf = (p: Player) => String(p.number).trim();
    const rowFor = (p: Player) => {
      const { first, last } = splitName(p.name);
      return {
        club_id: clubId,
        number: numOf(p),
        first_name: first,
        last_name: last,
        display_name: p.name,
        headshot_url: p.headshotUrl ?? null,
      profile_url: p.profileUrl ?? null,
        jumper_image_url: p.jumperImageUrl ?? null,
        headshot_position: isCentred(p.headshotPosition) ? null : p.headshotPosition,
      };
    };

    // Two players in the SAME sheet on one number cannot both be saved -- the
    // unique index forbids it. This used to silently keep the last one and drop
    // the other, which quietly rewrote a player. Say so instead.
    const holders = new Map<string, string>();
    const clashes: string[] = [];
    for (const p of numbered) {
      const prev = holders.get(numOf(p));
      if (prev && prev !== p.name) clashes.push(`#${numOf(p)} is on both ${prev} and ${p.name}`);
      else holders.set(numOf(p), p.name);
    }
    if (clashes.length) {
      throw new Error(
        `Two players share a guernsey number, so nothing was saved: ${clashes.join('; ')}. ` +
          `Give one of them a different number and save again.`,
      );
    }

    // Known players: write each to its OWN row, keyed by primary key.
    const known = numbered.filter((p) => p.dbId);
    if (known.length) {
      const { data: saved, error } = await supabase
        .from('players')
        .upsert(
          known.map((p) => ({ id: p.dbId as string, ...rowFor(p) })),
          { onConflict: 'id' },
        )
        .select('id');
      if (error) throw numberConflict(error, known.map(numOf));
      const savedIds = new Set(((saved as any[]) ?? []).map((r) => r.id as string));
      for (const p of known) {
        if (savedIds.has(p.dbId as string)) {
          idMap.set(p.id, p.dbId as string);
          playerIds.set(p.id, p.dbId as string);
        }
      }
    }

    // New players: the number is the only handle we have, so it still doubles as
    // the dedupe key -- but only when the row it lands on is plainly the same
    // person. Otherwise this is the very overwrite that caused the bug.
    for (const p of numbered.filter((x) => !x.dbId)) {
      const fields = rowFor(p);
      const { data: holder, error: findErr } = await supabase
        .from('players')
        .select('id, display_name')
        .eq('club_id', clubId)
        .eq('number', fields.number)
        .maybeSingle();
      if (findErr) throw findErr;

      const tidy = (v: string | null | undefined) =>
        (v ?? '').toLowerCase().replace(/[^a-z0-9]/g, '');
      let dbId: string;
      if (holder) {
        if (tidy((holder as any).display_name) !== tidy(p.name)) {
          throw new Error(
            `#${fields.number} already belongs to ${(holder as any).display_name}, so nothing was saved. ` +
              `Give ${p.name} a different number, or edit ${(holder as any).display_name} in the squad ` +
              `rather than adding a new player.`,
          );
        }
        const { data, error } = await supabase
          .from('players')
          .update(fields)
          .eq('id', (holder as any).id)
          .select('id')
          .single();
        if (error) throw numberConflict(error, [fields.number]);
        dbId = (data as any).id;
      } else {
        const { data, error } = await supabase
          .from('players')
          .insert(fields)
          .select('id')
          .single();
        if (error) throw numberConflict(error, [fields.number]);
        dbId = (data as any).id;
      }
      idMap.set(p.id, dbId);
      playerIds.set(p.id, dbId);
    }
  }

  // 6b. Numberless players: no guernsey number yet, so they can't key off number.
  // Persist by row id instead — update the row we already know, otherwise insert —
  // and report the id back so the app dedupes (rather than duplicates) on re-save.
  const numberless = d.players.filter((p) => !(p.number && p.number.trim()) && p.name.trim());
  for (const p of numberless) {
    const { first, last } = splitName(p.name);
    const row: Record<string, unknown> = {
      club_id: clubId,
      number: null,
      first_name: first,
      last_name: last,
      display_name: p.name,
      headshot_url: p.headshotUrl ?? null,
      profile_url: p.profileUrl ?? null,
      jumper_image_url: p.jumperImageUrl ?? null,
      headshot_position: isCentred(p.headshotPosition) ? null : p.headshotPosition,
    };
    if (p.dbId) row.id = p.dbId; // update the existing row instead of inserting a new one
    const { data: savedOne, error: eN } = await supabase
      .from('players')
      .upsert(row) // conflict target = primary key (id)
      .select('id')
      .single();
    if (eN) throw eN;
    const dbId = (savedOne as any).id as string;
    idMap.set(p.id, dbId);
    playerIds.set(p.id, dbId);
  }

  // 7. lineup_positions (wipe + reinsert) -------------------------------------
  await supabase.from('lineup_positions').delete().eq('lineup_id', lineupId);
  // Role badges (captain/VC/debut/milestone) and availability tags (injured/etc.)
  // live on the player but belong to THIS line-up — a captain one week may not be
  // the next — so they're stored per selection row, keyed by app player id.
  const statusByApp = new Map<string, string[]>();
  for (const p of d.players) {
    if (p.status && p.status.length) statusByApp.set(p.id, p.status as string[]);
  }
  const statusFor = (appId: string) => {
    const s = statusByApp.get(appId);
    return s && s.length ? s : null;
  };
  const posRows: Record<string, unknown>[] = [];
  let fieldOrder = 0;
  for (const [pos, appId] of Object.entries(d.lineup.positions)) {
    const dbId = appId ? idMap.get(appId) : undefined;
    if (dbId)
      posRows.push({
        lineup_id: lineupId,
        player_id: dbId,
        position_key: pos,
        sort_order: fieldOrder++,
        status: statusFor(appId!),
      });
  }
  (['followers', 'interchange', 'emergencies', 'unavailable'] as BenchArea[]).forEach((area) => {
    d.lineup[area].forEach((appId, i) => {
      const dbId = idMap.get(appId);
      if (dbId) posRows.push({ lineup_id: lineupId, player_id: dbId, bench_area: area, sort_order: i, status: statusFor(appId) });
    });
  });
  if (posRows.length) {
    let { error: e7 } = await supabase.from('lineup_positions').insert(posRows);
    if (e7 && isMissingStatusColumn(e7)) {
      // add-status.sql not run yet — save the placements without status so the
      // team still saves (run the migration later to start persisting badges).
      const stripped = posRows.map(({ status, ...rest }) => rest);
      ({ error: e7 } = await supabase.from('lineup_positions').insert(stripped));
    }
    if (e7) throw e7;
  }

  // 8. banner library + this sheet's selection --------------------------------
  // The old behaviour DELETED every club sponsor and re-inserted the current
  // sheet's — so saving a sheet that omitted a banner wiped it from the club.
  // Now the sponsors table is a persistent LIBRARY: existing banners are updated
  // in place, new uploads are inserted, and nothing is deleted here (pruning is
  // an explicit action via deleteLibraryBanner). The sheet records WHICH library
  // banners it rotates in lineups.banner_ids.
  const slots = (d.sponsors?.rotating ?? []).filter((s) => s.name || s.bannerUrl || s.logoUrl);
  const selectedIds: string[] = [];
  for (let i = 0; i < slots.length; i++) {
    const s = slots[i];
    const row = {
      club_id: clubId,
      name: s.name || `Banner ${i + 1}`,
      tier: s.tier ?? null,
      logo_url: s.logoUrl ?? null,
      banner_url: s.bannerUrl ?? null,
      href: s.href ?? null,
      sort_order: i,
      active: true,
    };
    if (s.id) {
      const { error: eU } = await supabase.from('sponsors').update(row).eq('id', s.id);
      if (eU) throw eU;
      selectedIds.push(s.id);
    } else {
      const { data: ins, error: eI } = await supabase
        .from('sponsors')
        .insert(row)
        .select('id')
        .single();
      if (eI) throw eI;
      if ((ins as any)?.id) selectedIds.push((ins as any).id);
    }
  }
  // Record the selection on the sheet. Best-effort: if banner_ids isn't migrated
  // yet, skip silently (every active library banner then rotates, as before).
  {
    const r = await supabase.from('lineups').update({ banner_ids: selectedIds }).eq('id', lineupId);
    if (r.error && !isMissingColumn(r.error)) throw r.error;
  }

  return { refs: { clubId, teamId, fixtureId, lineupId }, playerIds, bannerIds: selectedIds };
}

/**
 * Permanently removes one banner from the club's library (the sponsors table).
 * Sheets that referenced it simply stop showing it (the load filters missing
 * ids out). Best-effort; throws on a real error so the UI can report it.
 */
export async function deleteLibraryBanner(id: string): Promise<void> {
  if (!supabase) throw new Error('Database is not configured.');
  const { error } = await supabase.from('sponsors').delete().eq('id', id);
  if (error) throw error;
}

/**
 * Permanently delete one saved team (fixture) and its line-up.
 *
 * Fixtures cascade to lineups → lineup_positions, so removing the fixture row
 * clears the whole saved team. Players, the club and sponsors are shared club
 * assets and are deliberately left untouched, so deleting Round 7 never wipes
 * your squad or your other rounds.
 */
export async function deleteTeamSheet(fixtureId: string): Promise<void> {
  if (!supabase) throw new Error('Database is not configured.');
  const { error } = await supabase.from('fixtures').delete().eq('id', fixtureId);
  if (error) throw error;
}

/** A player named in a saved round, for "Ins & Outs" comparison. */
export interface PrevSelection {
  number: string;
  name: string;
}
export interface PrevLineup {
  fixtureId: string;
  round: string | null;
  players: PrevSelection[];
}

/**
 * Find the round BEFORE the one in the editor (same club + grade) and return who
 * was named in it — field + bench, excluding Unavailable. Used by the admin-only
 * "Ins & Outs vs last week" panel.
 *
 * "Previous" = the fixture created just before the current one (newest-first by
 * created_at). When building a brand-new/unsaved round, it's simply the most
 * recent saved round for that grade. Returns null when there's nothing to compare
 * against yet (no DB, no club, or only one saved round).
 */
export async function loadPreviousSelections(
  clubId: string | null,
  gradeName: string,
  currentFixtureId: string | null,
): Promise<PrevLineup | null> {
  if (!supabase || !clubId) return null;

  const { data: teamRows } = await supabase
    .from('teams')
    .select('id')
    .eq('club_id', clubId)
    .eq('name', gradeName || 'Seniors')
    .limit(1);
  const teamId = (teamRows as any[])?.[0]?.id;
  if (!teamId) return null;

  const { data: fixtures } = await supabase
    .from('fixtures')
    .select('id, round, created_at')
    .eq('team_id', teamId)
    .order('created_at', { ascending: false });
  const list = (fixtures as any[]) ?? [];
  if (!list.length) return null;

  let prev: any = null;
  if (currentFixtureId) {
    const idx = list.findIndex((f) => f.id === currentFixtureId);
    prev = idx >= 0 ? list[idx + 1] : list[0]; // the round older than the current one
  } else {
    prev = list[0]; // unsaved/new round → compare to the latest saved one
  }
  if (!prev) return null;

  const { data: lu } = await supabase.from('lineups').select('id').eq('fixture_id', prev.id).limit(1);
  const lineupId = (lu as any[])?.[0]?.id;
  if (!lineupId) return { fixtureId: prev.id, round: prev.round ?? null, players: [] };

  const { data: rows } = await supabase
    .from('lineup_positions')
    .select('bench_area, player:players ( number, display_name, first_name, last_name )')
    .eq('lineup_id', lineupId);

  const players: PrevSelection[] = ((rows as any[]) ?? [])
    .filter((r) => r.bench_area !== 'unavailable')
    .map((r) => ({
      number: r.player?.number ?? '',
      name: r.player?.display_name ?? `${r.player?.first_name ?? ''} ${r.player?.last_name ?? ''}`.trim(),
    }))
    .filter((p) => p.name);

  return { fixtureId: prev.id, round: prev.round ?? null, players };
}

/**
 * Why a club can or can't edit, straight from the database.
 *
 * club_entitlement() already returns a human-readable reason ("Free trial has
 * ended.", "…not switched on for this club in SportsWeb One."), so a blocked
 * save can tell the user what actually happened instead of leaking the raw
 * row-level-security error.
 */
export async function getClubEntitlement(
  clubId: string,
): Promise<{ entitled: boolean; source: string; reason: string } | null> {
  if (!supabase) return null;
  const { data, error } = await supabase.rpc('club_entitlement', { p_club: clubId });
  if (error) {
    console.error('Entitlement lookup failed', error);
    return null;
  }
  const row = Array.isArray(data) ? data[0] : data;
  return row ? { entitled: !!row.entitled, source: row.source, reason: row.reason } : null;
}

/** One club the signed-in login may work on. `role` is 'staff' for SportsWeb staff (every club). */
export interface MyClub {
  clubId: string;
  name: string;
  role: 'owner' | 'editor' | 'staff';
  entitled: boolean;
}

/**
 * The clubs this login belongs to (club_members), or every club for SportsWeb staff.
 * Straight from the database's my_clubs() (18 Dec 2026), so the editor never decides
 * which club someone is from a name they typed. Throws if the database refuses, so a
 * caller can't mistake "couldn't check" for "no clubs".
 */
export async function listMyClubs(): Promise<MyClub[]> {
  if (!supabase) return [];
  const { data, error } = await supabase.rpc('my_clubs');
  if (error) throw error;
  return ((data as any[]) ?? []).map((r) => ({
    clubId: r.club_id as string,
    name: (r.name as string) ?? 'Unnamed club',
    role: r.role as MyClub['role'],
    entitled: !!r.entitled,
  }));
}

/**
 * Create a brand-new club, on purpose, by name. Staff only once the membership rules
 * are on (step D). Never matches an existing club by name: two real clubs can share one.
 */
export async function createClub(name: string): Promise<string> {
  if (!supabase) throw new Error('Database is not configured.');
  const clean = name.trim();
  if (!clean) throw new Error('Give the new club a name.');
  const { data, error } = await supabase.from('clubs').insert({ name: clean }).select('id').single();
  if (error) throw error;
  return (data as any).id as string;
}
