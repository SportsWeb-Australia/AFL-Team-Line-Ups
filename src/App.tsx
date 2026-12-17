import { useState, useEffect } from 'react';
import TeamSheet from './components/TeamSheet';
import Splash from './components/Splash';
import InstallPrompt from './components/InstallPrompt';
import LoginGate from './components/LoginGate';
import ClubPicker, { LAST_CLUB_KEY } from './components/ClubPicker';
import { listMyClubs, type MyClub } from './lib/source';
import { arrivedFromRecoveryLink } from './lib/recovery';
import { sampleTeam } from './data/sampleTeam';
import { REQUIRE_AUTH } from './lib/config';
import { getSession, onAuthChange, signOut, sessionEmail } from './lib/auth';
import type { Session } from '@supabase/supabase-js';
import type { RenderMode } from './types';

/**
 * Standalone host page.
 *
 * PUBLIC (default) renders a clean, chrome-free graphic — what gets embedded in
 * a club's SportsWeb One site, so NO buttons at all.
 *
 * Add ?admin to the URL to open the editor (http://localhost:5173/?admin).
 * Inside the editor you can preview the public embed WITHOUT losing your edits,
 * because the toggle is in-app state (it never reloads the page).
 */
const params = new URLSearchParams(window.location.search);
const isAdminSession = params.has('admin');
const isEmbed = params.has('embed');
// Embeds, the admin editor, and ?fixture/?load deep links all pull the saved
// sheet from the DB on open. Admin auto-load = your work persists across
// reloads (falls back to the bundled demo when nothing has been saved yet).
const autoLoad =
  isEmbed || isAdminSession || params.has('fixture') || params.has('club') || params.has('sw1club') || params.has('load');

export default function App() {
  // The editor previews public via state so selections persist across the switch.
  const [mode, setMode] = useState<RenderMode>(isAdminSession ? 'admin' : 'public');

  // Login gate — only enforced for the ?admin editor when REQUIRE_AUTH is on.
  // `undefined` = still checking the session; `null` = not signed in.
  const [session, setSession] = useState<Session | null | undefined>(
    isAdminSession && REQUIRE_AUTH ? undefined : null,
  );
  // Cleared once a new password is saved, which hands control back to the editor.
  const [recovering, setRecovering] = useState(arrivedFromRecoveryLink && isAdminSession);
  useEffect(() => {
    if (!isAdminSession || !REQUIRE_AUTH) return;
    let active = true;
    getSession().then((s) => {
      if (active) setSession(s);
    });
    return onAuthChange((s) => setSession(s));
  }, []);

  // Which clubs this login may edit (18 Dec 2026). Asked of the database after sign-in,
  // BEFORE the editor opens, so the editor always opens on one of the login's own
  // clubs - never "the newest team from any club", and never a club found by name.
  // `undefined` = still checking; 'error' = the database couldn't say.
  const [myClubs, setMyClubs] = useState<MyClub[] | 'error' | undefined>(undefined);
  const [clubsError, setClubsError] = useState('');
  const hasTarget = params.has('club') || params.has('sw1club') || params.has('fixture');
  useEffect(() => {
    if (!isAdminSession || !REQUIRE_AUTH || !session) return;
    let active = true;
    listMyClubs()
      .then((list) => {
        if (!active) return;
        // A club login works on its home club only (Carson, 18 Dec 2026: "No club should see
        // any other club"). Whatever the address says, it is put back to the home club, so a
        // pasted or edited link can't open another club in the editor. (Step D enforces the
        // same in the database.) Staff keep the picker and the last-used club.
        const isStaff = list.some((c) => c.role === 'staff');
        const current = params.get('club');
        if (!isStaff && list.length > 0 && !(current && list.some((c) => c.clubId === current) && !params.has('sw1club'))) {
          const qp = new URLSearchParams(window.location.search);
          qp.delete('fixture');
          qp.delete('sw1club');
          qp.delete('grade');
          qp.set('club', list[0].clubId);
          window.history.replaceState({}, '', `${window.location.pathname}?${qp.toString()}${window.location.hash}`);
        } else if (!hasTarget && list.length > 0) {
          // Staff with no club in the address: the last one used here, else the first.
          let last: string | null = null;
          try { last = localStorage.getItem(LAST_CLUB_KEY); } catch { /* storage unavailable */ }
          const pick = list.find((c) => c.clubId === last)?.clubId ?? list[0].clubId;
          const qp = new URLSearchParams(window.location.search);
          qp.set('club', pick);
          window.history.replaceState({}, '', `${window.location.pathname}?${qp.toString()}${window.location.hash}`);
        }
        setMyClubs(list);
      })
      .catch((e) => {
        console.error('Could not list this login\'s clubs', e);
        if (!active) return;
        setClubsError(e?.message ?? '');
        setMyClubs('error');
      });
    return () => {
      active = false;
    };
  }, [session]);

  // Embed background is transparent by default so it blends into any club page.
  // Optionally pin a solid colour with ?bg=ffffff (or ?bg=transparent).
  useEffect(() => {
    if (!isEmbed) return;
    const bg = params.get('bg');
    document.body.style.background =
      bg && bg.toLowerCase() !== 'transparent' ? `#${bg.replace(/^#/, '')}` : 'transparent';
  }, []);

  // Embed auto-height: report our content height to the host page so the iframe
  // can size itself to fit any device (no fixed height / inner scrollbar).
  useEffect(() => {
    if (!isEmbed) return;
    const post = () => {
      // The corner-floated Interchange/Emergencies are absolutely positioned, so
      // they can sit outside documentElement.scrollHeight. Measure the lowest point
      // of the actual content and add a small buffer so nothing is clipped.
      let maxBottom = 0;
      document
        .querySelectorAll('.sw1-frame, .sw1-interchange, .sw1-emergencies, .sw1-stage')
        .forEach((el) => {
          const b = el.getBoundingClientRect().bottom + window.scrollY;
          if (b > maxBottom) maxBottom = b;
        });
      const h =
        Math.ceil(
          Math.max(document.documentElement.scrollHeight, document.body.scrollHeight, maxBottom),
        ) + 4;
      window.parent?.postMessage({ type: 'sw1-embed-height', height: h }, '*');
    };
    post();
    const ro = new ResizeObserver(post);
    ro.observe(document.body);
    window.addEventListener('load', post);
    // Re-post after late layout settles (web-font swap, jumper images decoding).
    const timers = [setTimeout(post, 400), setTimeout(post, 1200)];
    return () => {
      ro.disconnect();
      window.removeEventListener('load', post);
      timers.forEach(clearTimeout);
    };
  }, []);

  // Gate the editor behind login when required.
  if (isAdminSession && REQUIRE_AUTH) {
    // A reset link creates a real session, so this must be checked BEFORE the
    // session test below — otherwise the user is silently signed in with their
    // old password and never gets to choose a new one.
    if (recovering) return <LoginGate recoveryMode onRecovered={() => setRecovering(false)} />;
    if (session === undefined) return null; // brief: checking the saved session
    if (!session) return <LoginGate />;
    if (myClubs === undefined) return null; // brief: checking which clubs this login can edit
    if (myClubs === 'error' || myClubs.length === 0) {
      return (
        <div style={{ maxWidth: 520, margin: '15vh auto', padding: 24, fontFamily: 'system-ui, sans-serif', color: '#0f172a', lineHeight: 1.5 }}>
          <h2 style={{ margin: '0 0 8px' }}>
            {myClubs === 'error' ? "Couldn't check your club" : "This login isn't linked to a club yet"}
          </h2>
          <p style={{ margin: '0 0 16px' }}>
            {myClubs === 'error'
              ? 'Team Line-Ups couldn\u2019t check which club this login belongs to. Reload the page; if it keeps happening, tell SportsWeb.'
              : 'You\u2019re signed in, but no club has been connected to this login. Contact SportsWeb and we\u2019ll connect it.'}
          </p>
          {myClubs === 'error' && clubsError && <p style={{ fontSize: 12, color: '#64748b' }}>{clubsError}</p>}
          <button onClick={() => signOut()} style={{ padding: '7px 14px', borderRadius: 999, fontWeight: 700, border: '1px solid #cbd5e1', background: '#fff', cursor: 'pointer' }}>
            Sign out ({sessionEmail(session)})
          </button>
        </div>
      );
    }
  }

  return (
    <>
      {!isEmbed && <Splash />}
      {isAdminSession && (
        <div
          style={{
            display: 'flex',
            justifyContent: 'flex-end',
            alignItems: 'center',
            gap: 10,
            padding: '12px 16px 0',
            fontFamily: 'system-ui, sans-serif',
          }}
        >
          {REQUIRE_AUTH && Array.isArray(myClubs) && (
            <ClubPicker clubs={myClubs} current={new URLSearchParams(window.location.search).get('club')} />
          )}
          {REQUIRE_AUTH && session && (
            <button
              onClick={() => signOut()}
              title={sessionEmail(session) ?? undefined}
              style={{
                padding: '7px 14px',
                borderRadius: 999,
                fontWeight: 700,
                fontSize: 13,
                cursor: 'pointer',
                border: '1px solid #cbd5e1',
                background: '#fff',
                color: '#0f172a',
              }}
            >
              Sign out
            </button>
          )}
          <button
            onClick={() => setMode((m) => (m === 'admin' ? 'public' : 'admin'))}
            style={{
              padding: '7px 16px',
              borderRadius: 999,
              fontWeight: 700,
              fontSize: 13,
              cursor: 'pointer',
              border: '1px solid #cbd5e1',
              background: mode === 'admin' ? '#fff' : '#0c2340',
              color: mode === 'admin' ? '#0f172a' : '#fff',
            }}
          >
            {mode === 'admin' ? 'Preview public view live →' : '← Back to editor'}
          </button>
        </div>
      )}

      <TeamSheet data={sampleTeam} mode={mode} embed={isEmbed} autoLoad={autoLoad} />
      {!isEmbed && <InstallPrompt />}
    </>
  );
}
