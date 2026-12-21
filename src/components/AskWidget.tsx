import { useState } from 'react';
import { ask, type AskChunk, type AskReply, type AskRoute } from '../lib/askEngine';
import { isSupabaseConfigured, supabase } from '../lib/supabase';
import { guideChunks } from '../lib/helpGuide';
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
  /**
   * Editor only (21 Dec 2026): answer with AI from the full help guide (Edge Function ai-help, 60 a
   * club a day). Welfare words never go to the AI. If AI isn't available (not signed in, limit
   * reached, SQL not applied, network), it falls back to the built-in answers above.
   */
  aiClubId?: string | null;
}

export default function AskWidget({ title, placeholder, chunks, none, welfare, routes, floating = true, aiClubId }: Props) {
  const [open, setOpen] = useState(!floating);
  const [q, setQ] = useState('');
  const [log, setLog] = useState<{ q: string; a: AskReply }[]>([]);
  const [busy, setBusy] = useState(false);

  const send = async () => {
    const question = q.trim();
    if (!question || busy) return;
    setQ('');
    const local = ask(question, chunks, { none, welfare, routes });
    const useAi = !!aiClubId && isSupabaseConfigured && !!supabase && local.kind !== 'welfare';
    if (!useAi) {
      setLog((l) => [...l.slice(-5), { q: question, a: local }]);
      return;
    }
    setLog((l) => [...l.slice(-5), { q: question, a: { kind: 'answer', text: 'Thinking…', lines: [] } }]);
    setBusy(true);
    let a: AskReply = local;
    try {
      const history = log
        .filter((m) => m.a.kind === 'answer')
        .slice(-4)
        .map((m) => ({ q: m.q, a: [m.a.text, ...m.a.lines].filter(Boolean).join('\n') }));
      const { data, error } = await supabase!.functions.invoke('ai-help', { body: { clubId: aiClubId, question, history } });
      if (error) {
        let why = '';
        try { why = (await (error as any).context?.json())?.error ?? ''; } catch { /* not JSON */ }
        const status = (error as any).context?.status;
        // Over today's allowance: say so, then still give the built-in answer.
        if (status === 429 && why) a = { ...local, text: [why, local.kind === 'answer' ? 'From the quick help:' : local.text].filter(Boolean).join(' ') };
      } else if (data?.answer) {
        a = { kind: data.covered ? 'answer' : 'none', text: String(data.answer), lines: [] };
      }
    } catch {
      /* network: keep the built-in answer */
    }
    setBusy(false);
    setLog((l) => [...l.slice(0, -1), { q: question, a }]);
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
              {m.a.text && <div style={{ whiteSpace: 'pre-wrap' }}>{m.a.text}</div>}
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
        <button type="submit" className="sw1-btn sw1-btn--primary" disabled={!q.trim() || busy}>
          Ask
        </button>
      </form>
    </div>
  );
}

/* ── What each chat knows ──────────────────────────────────────────────── */

/** The editor's own help: the full guide in src/lib/helpGuide.ts (also what the AI help answers from). */
export const EDITOR_HELP: AskChunk[] = guideChunks();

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
