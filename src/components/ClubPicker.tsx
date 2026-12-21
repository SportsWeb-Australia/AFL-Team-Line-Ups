import { useState } from 'react';
import { createClub, type MyClub } from '../lib/source';

/**
 * Which club the editor is working on (18 Dec 2026). The list comes from the
 * database (my_clubs()). Shown to SportsWeb staff only, who see every club and can
 * make a new one; a club login has no picker and always opens its home club. Switching reloads the editor for that club,
 * so nothing from one club can be saved into another.
 */
export const LAST_CLUB_KEY = 'lineups-last-club';

export function openClub(clubId: string) {
  try { localStorage.setItem(LAST_CLUB_KEY, clubId); } catch { /* storage unavailable */ }
  const qp = new URLSearchParams(window.location.search);
  qp.delete('fixture');
  qp.delete('sw1club');
  qp.delete('grade');
  qp.set('club', clubId);
  window.location.search = qp.toString(); // "admin=" still counts as ?admin
}

const NEW = '__new__';

export default function ClubPicker({ clubs, current }: { clubs: MyClub[]; current: string | null }) {
  const [busy, setBusy] = useState(false);
  const isStaff = clubs.some((c) => c.role === 'staff');
  // SportsWeb staff only. A club login is locked to its home club and never sees a list.
  if (!isStaff) return null;

  async function onChange(value: string) {
    if (value === NEW) {
      const name = window.prompt('Name of the new club (it will be a separate club, even if another club has the same name):');
      if (!name?.trim()) return;
      setBusy(true);
      try {
        openClub(await createClub(name));
      } catch (e: any) {
        window.alert(`Couldn't create the club. ${e?.message ?? ''}`);
        setBusy(false);
      }
      return;
    }
    if (value && value !== current) openClub(value);
  }

  return (
    <label className="sw1-clubpick" style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 13, fontWeight: 700, color: '#0f172a' }}>
      Club
      <select
        value={current ?? ''}
        disabled={busy}
        onChange={(e) => onChange(e.target.value)}
        style={{ padding: '6px 10px', borderRadius: 999, border: '1px solid #cbd5e1', fontSize: 13, maxWidth: 260 }}
      >
        {!current && <option value="">Choose a club</option>}
        {clubs.map((c) => (
          <option key={c.clubId} value={c.clubId}>
            {c.name}{c.entitled ? '' : ' (no access)'}
          </option>
        ))}
        {isStaff && <option value={NEW}>+ New club…</option>}
      </select>
    </label>
  );
}
