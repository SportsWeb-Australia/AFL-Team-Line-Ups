import { useEffect, useMemo, useRef, useState } from 'react';
import type { Player, PlayerStatus } from '../types';
import { supabase } from '../lib/supabase';
import { TARGET_LABEL, type VoiceTarget } from '../lib/voiceParse';
import { getRecognizer, type SR } from './VoiceSelection';
import WebsiteSquadImport from './WebsiteSquadImport';

/**
 * AI team entry (Carson, 18 Dec 2026). Paste a list, type notes, or add a photo of the
 * selection board / a handwritten sheet. The ai-team-entry server function reads it against
 * the club's squad and suggests, per player, who and where. Nothing touches the sheet until
 * the person has checked the list: unsure names must be picked by hand, never guessed.
 * Switched on by ?ai=1 (or VITE_AI_TEAM_ENTRY=true) - off for clubs until Carson says.
 */

type Match = 'existing' | 'new' | 'unsure';
interface AiItem {
  heard: string;
  match: Match;
  player_id: string;
  candidate_ids: string[];
  number: string;
  name: string;
  target: VoiceTarget | 'none' | 'out';
  roles: PlayerStatus[];
  status: PlayerStatus | 'none';
}

const ROLE_LABEL: Partial<Record<PlayerStatus, string>> = {
  captain: 'Captain', 'vice-captain': 'Vice-captain', debut: 'Debut', milestone: 'Milestone',
  injured: 'Injured', concussion: 'Concussion', suspended: 'Suspended', personal: 'Unavailable',
};

const NEW = '__new__';

interface Props {
  clubId: string | null;
  players: Player[];
  /** Where each player is on the sheet now (position key, Interch, Emerg, …). */
  location?: Map<string, string>;
  onTakeOff?: (id: string) => void;
  onImport: (rows: { number: string; name: string; headshotUrl?: string; profileUrl?: string }[]) => void;
  onPatchPlayer?: (id: string, patch: { headshotUrl?: string; profileUrl?: string }) => void;
  onAddPlayer: (number: string, name: string) => string | void;
  onQuickPlace: (id: string, target: VoiceTarget) => void;
  onSetRole: (id: string, role: PlayerStatus, on: boolean) => void;
  onSetAvailability: (id: string, reason: PlayerStatus | null) => void;
}

/** Shrink a photo to at most 1600px on its longest side, as JPEG: smaller upload, fewer tokens. */
async function photoToBase64(file: File): Promise<{ mediaType: string; data: string }> {
  const url = URL.createObjectURL(file);
  try {
    const img = await new Promise<HTMLImageElement>((res, rej) => {
      const i = new Image();
      i.onload = () => res(i);
      i.onerror = () => rej(new Error('That file is not a photo this browser can open.'));
      i.src = url;
    });
    const scale = Math.min(1, 1600 / Math.max(img.naturalWidth, img.naturalHeight));
    const c = document.createElement('canvas');
    c.width = Math.round(img.naturalWidth * scale);
    c.height = Math.round(img.naturalHeight * scale);
    c.getContext('2d')!.drawImage(img, 0, 0, c.width, c.height);
    const dataUrl = c.toDataURL('image/jpeg', 0.85);
    return { mediaType: 'image/jpeg', data: dataUrl.split(',')[1] };
  } finally {
    URL.revokeObjectURL(url);
  }
}

export default function AiTeamEntry({ clubId, players, location, onTakeOff, onImport, onPatchPlayer, onAddPlayer, onQuickPlace, onSetRole, onSetAvailability }: Props) {
  const [text, setText] = useState('');
  const [photo, setPhoto] = useState<File | null>(null);
  const [busy, setBusy] = useState(false);
  const [items, setItems] = useState<AiItem[]>([]);
  const [notes, setNotes] = useState('');
  const [skip, setSkip] = useState<Set<number>>(new Set());
  const [choice, setChoice] = useState<Record<number, string>>({});
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  // Read it out: the browser's own speech recogniser (no audio leaves the device here);
  // what it hears lands in the box, where a misheard name can be fixed before Read team.
  const Recognizer = useMemo(getRecognizer, []);
  const rec = useRef<SR | null>(null);
  const [listening, setListening] = useState(false);
  useEffect(() => () => rec.current?.stop(), []);
  const listen = () => {
    if (listening) return rec.current?.stop();
    if (!Recognizer) return;
    const r = new Recognizer();
    r.lang = 'en-AU';
    r.continuous = true;
    r.interimResults = false;
    r.onresult = (e: any) => {
      for (let i = e.resultIndex; i < e.results.length; i++) {
        const said = String(e.results[i][0].transcript).trim();
        if (e.results[i].isFinal && said) setText((t) => (t.trim() ? `${t.trim()}\n${said}` : said));
      }
    };
    r.onerror = (e: any) =>
      setMsg({ ok: false, text: e?.error === 'not-allowed' ? 'Microphone access is blocked. Allow it in the browser’s site settings, or type instead.' : 'Listening stopped.' });
    r.onend = () => setListening(false);
    rec.current = r;
    setMsg(null);
    r.start();
    setListening(true);
  };

  const byId = useMemo(() => new Map(players.map((p) => [p.id, p])), [players]);
  const label = (p?: Player) => (p ? `${p.number ? `#${p.number} ` : ''}${p.name}` : 'Unknown player');

  /** Who an item is about once the person's choice is applied: an existing id, 'new', or null (still to pick). */
  const whoOf = (it: AiItem, i: number): string | null => {
    if (it.match === 'existing') return it.player_id;
    if (it.match === 'new') return NEW;
    return choice[i] || null;
  };
  const ready = items.filter((it, i) => !skip.has(i) && whoOf(it, i));
  const waiting = items.filter((it, i) => !skip.has(i) && !whoOf(it, i)).length;

  async function read() {
    if (!supabase) return setMsg({ ok: false, text: 'Not connected to the database.' });
    if (!clubId) return setMsg({ ok: false, text: 'Open your club first.' });
    setBusy(true);
    setMsg(null);
    try {
      const image = photo ? await photoToBase64(photo) : undefined;
      const { data, error } = await supabase.functions.invoke('ai-team-entry', {
        body: {
          clubId,
          text,
          image,
          squad: players.filter((p) => p.name.trim()).map((p) => ({ id: p.id, number: p.number ?? '', name: p.name, now: location?.get(p.id) ?? '' })),
        },
      });
      if (error) {
        let why = '';
        try { why = (await (error as any).context?.json())?.error ?? ''; } catch { /* not JSON */ }
        throw new Error(why || 'The AI service could not be reached.');
      }
      setItems((data?.items ?? []) as AiItem[]);
      setNotes(String(data?.notes ?? ''));
      setSkip(new Set());
      setChoice({});
      if (!data?.items?.length) setMsg({ ok: false, text: 'No players found in that. Try a clearer photo or type the list.' });
    } catch (e: any) {
      setMsg({ ok: false, text: e?.message ?? 'Something went wrong.' });
    } finally {
      setBusy(false);
    }
  }

  function apply() {
    let done = 0;
    items.forEach((it, i) => {
      if (skip.has(i)) return;
      let id = whoOf(it, i);
      if (!id) return;
      if (id === NEW) {
        const made = onAddPlayer(it.number, it.name);
        if (!made) return;
        id = made;
        done++;
      }
      if (it.target === 'out') { if (onTakeOff) (onTakeOff(id), done++); }
      else if (it.target !== 'none') (onQuickPlace(id, it.target), done++);
      for (const r of it.roles) (onSetRole(id, r, true), done++);
      if (it.status !== 'none') (onSetAvailability(id, it.status), done++);
    });
    setMsg({ ok: true, text: `Applied ${done} ${done === 1 ? 'change' : 'changes'}. Check the ground, then Save.` });
    setItems([]);
    setNotes('');
    setText('');
    setPhoto(null);
  }

  const where = (it: AiItem) =>
    [
      it.target === 'out' ? 'Out of the team' : it.target !== 'none' ? TARGET_LABEL[it.target] : '',
      ...it.roles.map((r) => ROLE_LABEL[r]),
      it.status !== 'none' ? ROLE_LABEL[it.status] : '',
    ].filter(Boolean).join(' · ') || 'Squad';

  return (
    <div className="sw1-voice">
      <div className="sw1-voice__head">
        <span className="sw1-voice__title">✨ Fill team with AI</span>
        <span className="sw1-voice__badge">Trial</span>
      </div>
      <p className="sw1-admin__hint">
        Paste the team from a message, read it out, type notes (&ldquo;same as last week but Smith out, Jones in at CHF&rdquo;),
        or add a photo of the selection board or sheet. For a new round from last week&rsquo;s team, open last week and use
        Clone to new round first. You check every player before anything changes. The list or photo is sent to our AI provider to be read, and isn&rsquo;t kept.
      </p>
      <label className="sw1-voice__box">
        <span>Team list or notes</span>
        <textarea
          rows={4}
          value={text}
          maxLength={6000}
          onChange={(e) => setText(e.target.value)}
          placeholder={'B: 4 Smith, 12 Jones, 7 Brown\nHB: …\nInt: …\nCaptain Jones'}
        />
      </label>
      <label className="sw1-admin__hint" style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
        Photo:
        <input type="file" accept="image/*" capture="environment" onChange={(e) => setPhoto(e.target.files?.[0] ?? null)} />
      </label>
      <div className="sw1-voice__actions">
        {Recognizer && (
          <button type="button" className={`sw1-voice__mic${listening ? ' is-on' : ''}`} onClick={listen} aria-pressed={listening}>
            🎤 {listening ? 'Stop' : 'Read it out'}
          </button>
        )}
        <button type="button" className="sw1-btn sw1-btn--primary" disabled={busy || listening || (!text.trim() && !photo)} onClick={read}>
          {busy ? 'Reading…' : 'Read team'}
        </button>
      </div>

      {items.length > 0 && (
        <ul className="sw1-voice__list">
          {items.map((it, i) => {
            const who = whoOf(it, i);
            return (
              <li key={i} className={skip.has(i) ? 'is-skipped' : !who ? 'is-unknown' : ''}>
                <input
                  type="checkbox"
                  checked={!skip.has(i)}
                  aria-label={`Include ${it.name}`}
                  onChange={() =>
                    setSkip((s) => {
                      const n = new Set(s);
                      if (n.has(i)) n.delete(i);
                      else n.add(i);
                      return n;
                    })
                  }
                />
                <span className="sw1-voice__what">
                  <strong>
                    {it.match === 'unsure' ? (
                      <select value={choice[i] ?? ''} onChange={(e) => setChoice((c) => ({ ...c, [i]: e.target.value }))}>
                        <option value="">Which player? (“{it.name}”)</option>
                        {it.candidate_ids.map((id) => (
                          <option key={id} value={id}>{label(byId.get(id))}</option>
                        ))}
                        <option value={NEW}>Add as new: {it.number ? `#${it.number} ` : ''}{it.name}</option>
                      </select>
                    ) : it.match === 'new' ? (
                      `New: ${it.number ? `#${it.number} ` : ''}${it.name}`
                    ) : (
                      label(byId.get(it.player_id))
                    )}{' '}
                    → {where(it)}
                  </strong>
                  <small>&ldquo;{it.heard}&rdquo;</small>
                </span>
              </li>
            );
          })}
        </ul>
      )}
      {notes && <p className="sw1-admin__hint">{notes}</p>}

      {items.length > 0 && (
        <div className="sw1-voice__actions">
          <button type="button" className="sw1-btn sw1-btn--primary" disabled={!ready.length || waiting > 0} onClick={apply}>
            Apply {ready.length} {ready.length === 1 ? 'player' : 'players'}
          </button>
          <button type="button" className="sw1-btn" onClick={() => (setItems([]), setNotes(''))}>
            Clear
          </button>
          {waiting > 0 && <span className="sw1-admin__hint">Pick the player for {waiting} unsure {waiting === 1 ? 'name' : 'names'}, or untick {waiting === 1 ? 'it' : 'them'}.</span>}
        </div>
      )}
      {msg && <p className={`sw1-addmsg ${msg.ok ? 'is-ok' : 'is-err'}`}>{msg.text}</p>}
      <WebsiteSquadImport clubId={clubId} players={players} onImport={onImport} onPatchPlayer={onPatchPlayer} />
    </div>
  );
}
