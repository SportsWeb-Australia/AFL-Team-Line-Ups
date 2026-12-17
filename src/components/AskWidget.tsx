import { useState } from 'react';
import { ask, type AskChunk, type AskReply, type AskRoute } from '../lib/askEngine';
import { TARGET_LABEL } from '../lib/voiceParse';
import type { MatchInfo, Player, PlayerStatus, PositionKey } from '../types';

/**
 * A small "Ask" chat (18 Dec 2026, Carson: "add the chatbot for both editor and potential public
 * view"). Same rules as the SportsWeb club-site chats: answers only by quoting the lines it is
 * given, no AI model, nothing sent anywhere or stored, and a fixed reply for welfare words.
 */

interface Props {
  title: string;
  placeholder: string;
  chunks: AskChunk[];
  none: string;
  welfare: string[];
  routes?: AskRoute[];
  /** Pinned bottom-right (editor) or inline under the sheet (public embed: no floating over club sites). */
  floating?: boolean;
}

export default function AskWidget({ title, placeholder, chunks, none, welfare, routes, floating = true }: Props) {
  const [open, setOpen] = useState(!floating);
  const [q, setQ] = useState('');
  const [log, setLog] = useState<{ q: string; a: AskReply }[]>([]);

  const send = () => {
    const question = q.trim();
    if (!question) return;
    setLog((l) => [...l.slice(-5), { q: question, a: ask(question, chunks, { none, welfare, routes }) }]);
    setQ('');
  };

  const box: React.CSSProperties = floating
    ? { position: 'fixed', right: 16, bottom: 16, zIndex: 50, width: 'min(360px, calc(100vw - 32px))' }
    : { margin: '16px auto', maxWidth: 560, width: '100%' };

  if (!open)
    return (
      <button type="button" className="sw1-btn sw1-btn--primary" style={{ position: 'fixed', right: 16, bottom: 16, zIndex: 50, borderRadius: 999 }} onClick={() => setOpen(true)}>
        💬 {title}
      </button>
    );

  return (
    <div style={{ ...box, background: '#fff', border: '1px solid #e2e8f0', borderRadius: 14, boxShadow: floating ? '0 10px 30px rgba(15,23,42,.18)' : 'none', padding: 12, display: 'grid', gap: 8, fontSize: 14, color: '#0f172a' }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
        <strong>💬 {title}</strong>
        {floating && (
          <button type="button" className="sw1-btn" onClick={() => setOpen(false)} aria-label="Close">
            ✕
          </button>
        )}
      </div>
      <div style={{ display: 'grid', gap: 8, maxHeight: 300, overflowY: 'auto' }} aria-live="polite">
        {log.map((m, i) => (
          <div key={i} style={{ display: 'grid', gap: 4 }}>
            <div style={{ justifySelf: 'end', background: '#e2e8f0', borderRadius: 10, padding: '6px 10px' }}>{m.q}</div>
            <div style={{ background: m.a.kind === 'welfare' ? '#fef3c7' : '#f1f5f9', borderRadius: 10, padding: '6px 10px' }}>
              {m.a.text && <div>{m.a.text}</div>}
              {m.a.lines.length > 0 && (
                <ul style={{ margin: '4px 0 0', paddingLeft: 18 }}>
                  {m.a.lines.map((l, j) => (
                    <li key={j}>{l}</li>
                  ))}
                </ul>
              )}
            </div>
          </div>
        ))}
      </div>
      <form
        style={{ display: 'flex', gap: 6 }}
        onSubmit={(e) => {
          e.preventDefault();
          send();
        }}
      >
        <input value={q} onChange={(e) => setQ(e.target.value)} placeholder={placeholder} maxLength={300} aria-label={title} style={{ flex: 1, minWidth: 0, padding: '8px 10px', borderRadius: 8, border: '1px solid #cbd5e1', fontSize: 16 }} />
        <button type="submit" className="sw1-btn sw1-btn--primary" disabled={!q.trim()}>
          Ask
        </button>
      </form>
    </div>
  );
}

/* ── What each chat knows ──────────────────────────────────────────────── */

/** The editor's own help, from the Quick Start guide and the panels' hints. No prices, contacts or promises. */
export const EDITOR_HELP: AskChunk[] = [
  { id: 'match', title: 'Match and branding', keywords: 'opponent round grade venue colours logo vs', lines: [
    'Match & branding: pick the opponent, round, grade and venue from the dropdowns, or choose Add a new… to enter one.',
    'Set your club colours (the graphic is built from them), upload your home and away logos, and pick your VS style.',
  ] },
  { id: 'squad', title: 'Team squad players', keywords: 'add player import bulk jumper headshot', lines: [
    'Team Squad: choose the look (Jumper, Headshot or No image), then add players by typing them in or with Bulk import (one per line: number, name, optional photo URL).',
    'You can pull in a player from another team at your club with the search in Team Squad.',
    'Bring in players from your website: in Fill team with AI, paste your website’s players page address and press Find players. Names, numbers, headshots and profile links come in; players already here only get what they’re missing.',
    'For the best jumper image use a square PNG with a see-through background, about 600×600 px.',
  ] },
  { id: 'side', title: 'Pick the side positions', keywords: 'position ground field followers interchange emergencies captain injured', lines: [
    'Pick the side: tap a player, then tap a spot on the ground. Fill the 15 field spots and the 3 followers, then Interchange and Emergencies.',
    'Use the C / VC / Debut / Milestone chips for roles, and the availability dropdown for ins, outs and injuries.',
    'Undo is the first button in the top bar, or press Ctrl+Z.',
  ] },
  { id: 'ai', title: 'Fill team with AI', keywords: 'ai paste photo read voice same last week', lines: [
    'Fill team with AI (in Team Squad): paste the team from a message, read it out, type notes, or add a photo of the selection board. You tick every player before anything changes.',
    'Unsure names must be picked from a list or added as new before Apply: the AI never guesses who a player is.',
    'Same as last week: open last week’s team, use Clone to new round, then type the changes, e.g. “Smith out, Jones in at CHF”.',
  ] },
  { id: 'sponsors', title: 'Sponsors banners', keywords: 'sponsor banner rotating library', lines: [
    'Sponsors: add rotating banners (design at 6:1, e.g. 1800×300) and paste each sponsor’s link, or re-use a saved banner from your library.',
    'No sponsors this week? Tick No sponsors for this team.',
  ] },
  { id: 'publish', title: 'Save publish share embed', keywords: 'save draft publish live share download instagram embed website tv', lines: [
    'Save draft keeps your progress private; Publish makes this round live.',
    'Share it with Download graphic or the Instagram image for socials, copy the auto-updating embed onto your club site, or cast the public link to club TV screens.',
    'Put the team on your own website: in New & Saved teams press Copy auto-updating embed (or Copy this team’s embed code), then paste it into a Custom HTML block on your site. It updates itself each time you Publish.',
    'Each round saves as its own team. Use + New team for a fresh one, or Clone to new round to start from this one.',
  ] },
];

/** The published team, as lines a visitor can ask about. No availability reasons (injury, personal) on public view. */
export function teamChunks(opts: {
  clubName: string;
  match: MatchInfo;
  players: Player[];
  positions: Partial<Record<PositionKey, string>>;
  followers: string[];
  interchange: string[];
  emergencies: string[];
}): AskChunk[] {
  const byId = new Map(opts.players.map((p) => [p.id, p]));
  const who = (id: string) => {
    const p = byId.get(id);
    if (!p) return null;
    const roles = (p.status ?? []).filter((s: PlayerStatus) => ['captain', 'vice-captain', 'debut', 'milestone'].includes(s));
    const extra = roles.length ? ` (${roles.map((r) => (r === 'vice-captain' ? 'vice-captain' : r)).join(', ')})` : '';
    return `${p.number ? `#${p.number} ` : ''}${p.name}${extra}`;
  };
  const lines: string[] = [];
  (Object.keys(opts.positions) as PositionKey[]).forEach((k) => {
    const n = opts.positions[k] && who(opts.positions[k]!);
    if (n) lines.push(`${n} is named at ${TARGET_LABEL[k].toLowerCase()}.`);
  });
  ['Ruck', 'Ruck rover', 'Rover'].forEach((label, i) => {
    const n = opts.followers[i] && who(opts.followers[i]);
    if (n) lines.push(`${n} is named at ${label.toLowerCase()}.`);
  });
  opts.interchange.forEach((id) => { const n = who(id); if (n) lines.push(`${n} is on the interchange bench.`); });
  opts.emergencies.forEach((id) => { const n = who(id); if (n) lines.push(`${n} is an emergency.`); });
  const m = opts.match;
  const game = [
    m.round && m.grade ? `${m.round}, ${m.grade}` : m.round || m.grade,
    m.opponent ? `${opts.clubName || 'Us'} v ${m.opponent}` : '',
    [m.date, m.time].filter(Boolean).join(' at '),
    m.venue ? `at ${m.venue}` : '',
  ].filter(Boolean).join(' · ');
  return [
    { id: 'game', title: 'The game: when where venue time date opponent round', keywords: 'game match play versus vs', lines: game ? [`${game}.`] : [] },
    { id: 'team', title: 'The team named selected', keywords: 'player named playing selected position', lines },
  ];
}

/** "Where's the game?", "what time?", "who are we playing?" go to the game line. */
export const TEAM_ROUTES: AskRoute[] = [
  { re: /\b(where|when|what time|time|date|day|venue|ground|oval|start\w*|bounce|kick ?off|against|opponent|versus|vs|round|game|match|play\w*|today|tomorrow|saturday|sunday|week)\b/i, chunkId: 'game' },
];
