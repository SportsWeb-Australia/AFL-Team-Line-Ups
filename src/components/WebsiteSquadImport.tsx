import { useMemo, useState } from 'react';
import { shrinkImage } from '../lib/shrinkImage';
import type { Player } from '../types';
import { supabase } from '../lib/supabase';

/**
 * Bring players in from the club's own website (Carson, 18 Dec 2026): start of a season, a new
 * club, or one new player. Paste the address of the squad page (or one player's profile page);
 * the ai-squad-import server function reads it and returns each player's number, name, photo and
 * profile link. Players already in the squad are matched by number + name and only get the photo /
 * link they're missing; new players are added. Every row has a tick: nothing changes until Add.
 */

interface Found {
  number: string;
  name: string;
  team: string;
  profileUrl: string;
  headshot: string; // data URL, saved into the club's storage on Save
}

const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();

interface Props {
  clubId: string | null;
  players: Player[];
  onImport: (rows: { number: string; name: string; headshotUrl?: string; profileUrl?: string }[]) => void;
  onPatchPlayer?: (id: string, patch: { headshotUrl?: string; profileUrl?: string }) => void;
}

export default function WebsiteSquadImport({ clubId, players, onImport, onPatchPlayer }: Props) {
  const [url, setUrl] = useState('');
  const [busy, setBusy] = useState(false);
  const [found, setFound] = useState<Found[]>([]);
  const [notes, setNotes] = useState('');
  const [skip, setSkip] = useState<Set<number>>(new Set());
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);

  /** The squad player each found row matches: same name, and same number when both have one. */
  const matchOf = useMemo(() => {
    return (f: Found): Player | undefined =>
      players.find((p) => norm(p.name) === norm(f.name) && (!p.number || !f.number || p.number.trim() === f.number));
  }, [players]);

  const rows = found.map((f, i) => {
    const existing = matchOf(f);
    const addsPhoto = !!f.headshot && !existing?.headshotUrl;
    const addsLink = !!f.profileUrl && !existing?.profileUrl;
    return { f, i, existing, useful: !existing || addsPhoto || addsLink, addsPhoto, addsLink };
  });
  const chosen = rows.filter((r) => r.useful && !skip.has(r.i));

  async function find() {
    if (!supabase) return setMsg({ ok: false, text: 'Not connected to the database.' });
    if (!clubId) return setMsg({ ok: false, text: 'Open your club first.' });
    setBusy(true);
    setMsg(null);
    setFound([]);
    setNotes('');
    try {
      const { data, error } = await supabase.functions.invoke('ai-squad-import', { body: { clubId, url } });
      if (error) {
        let why = '';
        try { why = (await (error as any).context?.json())?.error ?? ''; } catch { /* not JSON */ }
        throw new Error(why || 'The import service could not be reached.');
      }
      // Scale oversized headshots down before they reach the sheet (see shrinkImage).
      const players = await Promise.all(
        ((data?.players ?? []) as Found[]).map(async (f) => (f.headshot ? { ...f, headshot: await shrinkImage(f.headshot) } : f)),
      );
      setFound(players);
      setNotes(String(data?.notes ?? ''));
      setSkip(new Set());
      if (!data?.players?.length) setMsg({ ok: false, text: 'No players found on that page.' });
    } catch (e: any) {
      setMsg({ ok: false, text: e?.message ?? 'Something went wrong.' });
    } finally {
      setBusy(false);
    }
  }

  function add() {
    const fresh = chosen.filter((r) => !r.existing);
    onImport(fresh.map(({ f }) => ({ number: f.number, name: f.name, headshotUrl: f.headshot || undefined, profileUrl: f.profileUrl || undefined })));
    let updated = 0;
    for (const r of chosen) {
      if (!r.existing || !onPatchPlayer) continue;
      onPatchPlayer(r.existing.id, {
        ...(r.addsPhoto ? { headshotUrl: r.f.headshot } : {}),
        ...(r.addsLink ? { profileUrl: r.f.profileUrl } : {}),
      });
      updated++;
    }
    setMsg({
      ok: true,
      text: `Added ${fresh.length} new ${fresh.length === 1 ? 'player' : 'players'}${updated ? `, updated ${updated}` : ''}. Save to keep them.`,
    });
    setFound([]);
    setNotes('');
  }

  return (
    <div style={{ display: 'grid', gap: 8, borderTop: '1px solid #e2e8f0', paddingTop: 10 }}>
      <strong style={{ fontSize: 13 }}>Bring in players from your website</strong>
      <p className="sw1-admin__hint" style={{ margin: 0 }}>
        New season or new club? Paste the address of your website&rsquo;s players page (or one player&rsquo;s profile page). We bring in
        names, numbers, headshots and profile links; players already here only get what they&rsquo;re missing.
      </p>
      <div style={{ display: 'flex', gap: 8 }}>
        <input
          type="url"
          value={url}
          onChange={(e) => setUrl(e.target.value)}
          placeholder="https://yourclub.com.au/players"
          style={{ flex: 1, minWidth: 0, padding: '8px 10px', borderRadius: 8, border: '1px solid #cbd5e1', fontSize: 16 }}
        />
        <button type="button" className="sw1-btn" disabled={busy || !url.trim()} onClick={find}>
          {busy ? 'Reading…' : 'Find players'}
        </button>
      </div>

      {rows.length > 0 && (
        <ul className="sw1-voice__list sw1-voice__list--import">
          {rows.map(({ f, i, existing, useful, addsPhoto, addsLink }) => (
            <li key={i} className={!useful || skip.has(i) ? 'is-skipped' : ''}>
              <input
                type="checkbox"
                disabled={!useful}
                checked={useful && !skip.has(i)}
                aria-label={`Include ${f.name}`}
                onChange={() =>
                  setSkip((s) => {
                    const n = new Set(s);
                    if (n.has(i)) n.delete(i);
                    else n.add(i);
                    return n;
                  })
                }
              />
              {f.headshot ? (
                <img src={f.headshot} alt="" width={32} height={32} style={{ borderRadius: 999, objectFit: 'cover' }} />
              ) : (
                <span style={{ width: 32, height: 32, borderRadius: 999, background: '#e2e8f0', display: 'inline-block' }} />
              )}
              <span className="sw1-voice__what">
                <strong>
                  {f.number ? `#${f.number} ` : ''}
                  {f.name}
                </strong>
                <small>
                  {!existing
                    ? 'New player'
                    : useful
                      ? `Already here: add ${[addsPhoto && 'photo', addsLink && 'profile link'].filter(Boolean).join(' and ')}`
                      : 'Already here, nothing new'}
                  {f.team ? ` · ${f.team}` : ''}
                  {f.profileUrl ? (
                    <>
                      {' · '}
                      <a href={f.profileUrl} target="_blank" rel="noopener noreferrer">profile</a>
                    </>
                  ) : null}
                </small>
              </span>
            </li>
          ))}
        </ul>
      )}
      {notes && <p className="sw1-admin__hint">{notes}</p>}
      {rows.length > 0 && (
        <div className="sw1-voice__actions">
          <button type="button" className="sw1-btn sw1-btn--primary" disabled={!chosen.length} onClick={add}>
            Add {chosen.length} {chosen.length === 1 ? 'player' : 'players'}
          </button>
          <button type="button" className="sw1-btn" onClick={() => (setFound([]), setNotes(''))}>
            Clear
          </button>
        </div>
      )}
      {msg && <p className={`sw1-addmsg ${msg.ok ? 'is-ok' : 'is-err'}`}>{msg.text}</p>}
    </div>
  );
}
