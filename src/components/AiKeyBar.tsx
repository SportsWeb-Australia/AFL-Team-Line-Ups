import { useEffect, useState } from 'react';
import { supabase } from '../lib/supabase';

/**
 * AI key health, for SportsWeb staff only (Carson, 18 Dec 2026). The database answers
 * ai_key_status() only for platform staff, so club logins get nothing back and this renders nothing.
 *
 *   - Red, straight away: the last AI call failed because the key was rejected (expired / deleted)
 *     or the Anthropic account ran out of credit. The next AI call that works clears it.
 *   - Yellow, from 30 days before the key's expiry date.
 *
 * After renewing, staff enter the new key's expiry date here and the bar goes away.
 * supabase/ai-key-health-2026-12-18.sql
 */
type Status = { expires_on: string | null; days_left: number | null; problem: 'key_rejected' | 'no_credit' | null; problem_at: string | null };

const WARN_DAYS = 30;

export default function AiKeyBar() {
  const [s, setS] = useState<Status | null>(null);
  const [date, setDate] = useState('');
  const [msg, setMsg] = useState('');
  const [busy, setBusy] = useState(false);

  async function load() {
    if (!supabase) return;
    const { data, error } = await supabase.rpc('ai_key_status');
    if (error || !Array.isArray(data) || !data.length) return setS(null);
    setS(data[0] as Status);
  }
  useEffect(() => {
    load();
  }, []);

  if (!s) return null;
  const days = s.days_left ?? null;
  const expiring = days !== null && days <= WARN_DAYS;
  if (!s.problem && !expiring) return null;

  const when = s.expires_on
    ? new Date(`${s.expires_on}T00:00:00`).toLocaleDateString('en-AU', { day: 'numeric', month: 'short', year: 'numeric' })
    : '';
  const red = !!s.problem || (days !== null && days <= 0);
  const headline =
    s.problem === 'key_rejected'
      ? 'AI is down: the Anthropic key was rejected. Clubs can’t use AI team entry or website import until it’s replaced.'
      : s.problem === 'no_credit'
        ? 'AI is down: the Anthropic account is out of credit. Top it up under Settings → Billing in the Console.'
        : days !== null && days <= 0
          ? 'The AI key has expired. Clubs can’t use AI until it’s replaced.'
          : `The AI key expires in ${days} day${days === 1 ? '' : 's'} (${when}). Renew it before then.`;

  async function save() {
    if (!supabase || !date) return;
    setBusy(true);
    setMsg('');
    const { error } = await supabase.rpc('ai_key_set_expiry', { p_expires_on: date });
    setBusy(false);
    if (error) return setMsg(error.message);
    setMsg('Saved.');
    setDate('');
    load();
  }

  return (
    <div className={`sw1-aikey ${red ? 'is-red' : ''}`} role="status">
      <strong>{headline}</strong>
      {s.problem !== 'no_credit' && (
        <details>
          <summary>How to renew (2 minutes)</summary>
          <ol>
            <li>platform.claude.com → API keys → Create key. Name it team-line-ups, expiry 1 year, “Somewhere else”. Copy it.</li>
            <li>Supabase → Team Line-Ups project → Edge Functions → Secrets → replace the value of ANTHROPIC_API_KEY.</li>
            <li>Enter the new key’s expiry date below and save.</li>
            <li>Back in the Console, delete the old key.</li>
          </ol>
          <div className="sw1-aikey__row">
            <input type="date" value={date} onChange={(e) => setDate(e.target.value)} aria-label="New key expiry date" />
            <button type="button" className="sw1-btn" disabled={!date || busy} onClick={save}>
              {busy ? 'Saving…' : 'Save new expiry'}
            </button>
            {msg && <span>{msg}</span>}
          </div>
        </details>
      )}
    </div>
  );
}
