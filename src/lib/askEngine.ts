/**
 * "Ask" answer engine (18 Dec 2026), the same approach as the SportsWeb club-site chats: no AI
 * model, no network, nothing stored. It answers ONLY by quoting lines it was given (the app's own
 * help text, or the published team), so it can't invent a fact, a number or a link. When nothing
 * matches well enough it says so. Welfare / safety words always get a fixed "talk to a person" reply.
 */

export interface AskChunk {
  id: string;
  title: string;
  keywords?: string;
  lines: string[];
}

export interface AskReply {
  kind: 'answer' | 'none' | 'welfare';
  text: string;
  lines: string[];
}

const STOP = new Set(
  ('a an the is are am was were be been do does did i we you our your my me to for of in on at and or what whats when where how who ' +
    'which can could would will it its this that there any about with from by as please hi hello hey thanks thank tell know get got have ' +
    'has had if so up out just need want go going like much many some us they them their team teams play plays playing played named ' +
    'selected picked pick make someone somebody set change put use using way should').split(' '),
);

const SYN: Record<string, string[]> = {
  bench: ['interchange'], subs: ['interchange'], emergency: ['emergencies'], emergencies: ['emergency'],
  ground: ['venue'], where: ['venue'], venue: ['venue', 'ground'], time: ['time', 'date'], when: ['date', 'time'],
  captain: ['captain'], skipper: ['captain'], vice: ['vice-captain'],
  add: ['add', 'import', 'type'], players: ['player', 'squad'], squad: ['squad', 'player'], photo: ['headshot', 'photo', 'image'],
  photos: ['headshot', 'photo'], headshots: ['headshot'], picture: ['headshot', 'photo'], jumpers: ['jumper'], guernsey: ['jumper'],
  publish: ['publish', 'live'], save: ['save', 'draft'], embed: ['embed', 'website', 'snippet'], website: ['website', 'embed'],
  sponsors: ['sponsor', 'banner'], sponsor: ['sponsor', 'banner'], banner: ['banner', 'sponsor'], share: ['share', 'download', 'instagram'],
  ai: ['ai', 'photo', 'paste'], voice: ['read', 'voice'], speak: ['read', 'voice'], copy: ['clone', 'copy'], last: ['last', 'clone', 'week'],
};

const WELFARE =
  /\b(hurt(s|ing)? me|hit(s|ting)? me|touch(ed|es|ing)? me|abus(e|ed|ing)|unsafe|scared|bull(y|ied|ying)|groom(ed|ing)?|self[- ]?harm|kill myself|suicid\w*|hurt myself|not safe|racis[mt]|harass\w*|child (safety|abuse|protection))\b/i;

const CALENDAR = /^(mon|tues|wednes|thurs|fri|satur|sun)day$|^(january|february|march|april|may|june|july|august|september|october|november|december|today|tomorrow|tonight)$/;

const stem = (w: string) => w.replace(/['’]s$/, '').replace(/(?<=..)(ing|es)$/, '').replace(/(?<=...)s$/, '');
const tokens = (s: string) => String(s || '').toLowerCase().replace(/[’']/g, '').match(/[a-z0-9]+/g) || [];
const content = (s: string) => tokens(s).filter((w) => !STOP.has(w));

/** A question shape that should go straight to one chunk when no line matched by its words. */
export interface AskRoute {
  re: RegExp;
  chunkId: string;
}

export function ask(question: string, chunks: AskChunk[], opts: { none: string; welfare: string[]; routes?: AskRoute[] }): AskReply {
  const q = String(question || '').trim().slice(0, 300);
  if (!q) return { kind: 'none', text: opts.none, lines: [] };
  if (WELFARE.test(q)) return { kind: 'welfare', text: 'This needs a person, not a chatbot.', lines: opts.welfare };

  // Inverse document frequency over every line: rare words count for more.
  const df = new Map<string, number>();
  let n = 0;
  for (const c of chunks)
    for (const l of c.lines) {
      n++;
      for (const w of new Set(content(l).map(stem))) df.set(w, (df.get(w) || 0) + 1);
    }
  const idf = (w: string) => Math.log(1 + n / (1 + (df.get(w) || 0)));

  const want = new Map<string, number>();
  for (const w of content(q)) {
    want.set(stem(w), 1);
    for (const s of SYN[w] || SYN[stem(w)] || []) if (!want.has(stem(s))) want.set(stem(s), 0.6);
  }
  const routed = (): AskReply => {
    // Only when every word that matters fits the route: "is Bob Jones playing" names someone, so no.
    const r = opts.routes?.find((x) => x.re.test(q) && content(q).every((w) => x.re.test(w)));
    const c = r && chunks.find((x) => x.id === r.chunkId);
    return c && c.lines.length ? { kind: 'answer', text: '', lines: c.lines.slice(0, 4) } : { kind: 'none', text: opts.none, lines: [] };
  };
  if (!want.size) return routed();

  const scored: { line: string; score: number; hits: number }[] = [];
  for (const c of chunks) {
    const head = new Set(content(`${c.title} ${c.keywords ?? ''}`).map(stem));
    let headScore = 0;
    for (const [w, wt] of want) if (head.has(w)) headScore += wt * idf(w);
    for (const line of c.lines) {
      const ls = new Set(content(line).map(stem));
      let s = 0;
      let hits = 0;
      for (const [w, wt] of want)
        if (ls.has(w)) {
          s += wt * idf(w);
          if (wt === 1) hits++;
        }
      if (s > 0) scored.push({ line, score: s + 0.6 * headScore, hits });
    }
  }
  scored.sort((a, b) => b.score - a.score);
  const top = scored[0]?.score ?? 0;
  const lines: string[] = [];
  for (const s of scored) {
    if (lines.length >= 4 || s.score < Math.max(1.6, top * 0.6)) break;
    if (s.hits === 0 || lines.includes(s.line)) continue;
    lines.push(s.line);
  }
  if (!lines.length) return routed();

  // A name we don't have ("is Bob Jones playing this round") must not be answered with whatever
  // matched a generic word like "round". If the best line only matched one word and the question
  // carries a capitalised word (not the first) or two-plus words found nowhere, say we don't know.
  const unknown = content(q).filter((w) => !df.has(stem(w)) && !(SYN[w] || []).some((x) => df.has(stem(x))));
  const named = (q.match(/(?<=\s)[A-Z][a-z'’-]+/g) || [])
    .map((w) => w.toLowerCase().replace(/[’']/g, ''))
    .some((w) => !STOP.has(w) && !CALENDAR.test(w) && !SYN[w] && !df.has(stem(w)));
  const best = scored.find((x) => x.line === lines[0]);
  if ((best?.hits ?? 0) <= 1 && (named || unknown.length >= 2)) return { kind: 'none', text: opts.none, lines: [] };
  return { kind: 'answer', text: '', lines };
}
