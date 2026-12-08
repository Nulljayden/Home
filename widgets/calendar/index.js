// Calendar agenda from ICS feeds (Google, Outlook, iCloud, Nextcloud, Proton, Sonarr/Radarr calendars…).
const DAY = 86400000;

// Wall-clock time in an IANA zone → UTC milliseconds.
function zoned(y, mo, d, hh, mi, ss, tz) {
  const guess = Date.UTC(y, mo, d, hh, mi, ss);
  if (!tz) return guess;
  try {
    const parts = Object.fromEntries(new Intl.DateTimeFormat('en-US', { timeZone: tz, hourCycle: 'h23', year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', minute: 'numeric', second: 'numeric' })
      .formatToParts(new Date(guess)).map((p) => [p.type, Number(p.value)]));
    const asTz = Date.UTC(parts.year, parts.month - 1, parts.day, parts.hour, parts.minute, parts.second);
    return guess - (asTz - guess);
  } catch {
    return guess;
  }
}

function parseDate(value, params = {}, defaultTz) {
  const m = String(value).match(/^(\d{4})(\d{2})(\d{2})(?:T(\d{2})(\d{2})(\d{2})(Z)?)?/);
  if (!m) return null;
  const [, y, mo, d, hh, mi, ss, z] = m;
  if (!hh) return { ts: zoned(+y, +mo - 1, +d, 0, 0, 0, defaultTz), allDay: true };
  if (z) return { ts: Date.UTC(+y, +mo - 1, +d, +hh, +mi, +ss), allDay: false };
  return { ts: zoned(+y, +mo - 1, +d, +hh, +mi, +ss, params.TZID?.replace(/^"|"$/g, '') || defaultTz), allDay: false };
}

const unescape = (s) => s.replace(/\\n/gi, '\n').replace(/\\([,;\\])/g, '$1');

export function parseICS(text, tz) {
  const lines = text.replace(/\r\n[ \t]/g, '').replace(/\n[ \t]/g, '').split(/\r?\n/);
  const events = [];
  let ev = null;
  for (const line of lines) {
    if (line === 'BEGIN:VEVENT') { ev = { exdates: [] }; continue; }
    if (line === 'END:VEVENT') { if (ev?.start) events.push(ev); ev = null; continue; }
    if (!ev) continue;
    const i = line.indexOf(':');
    if (i < 0) continue;
    const [name, ...rawParams] = line.slice(0, i).split(';');
    const params = Object.fromEntries(rawParams.map((p) => p.split('=')));
    const val = line.slice(i + 1);
    switch (name.toUpperCase()) {
      case 'SUMMARY': ev.title = unescape(val); break;
      case 'LOCATION': ev.location = unescape(val); break;
      case 'UID': ev.uid = val; break;
      case 'DTSTART': ev.start = parseDate(val, params, tz); break;
      case 'DTEND': ev.end = parseDate(val, params, tz); break;
      case 'DURATION': ev.duration = val; break;
      case 'RRULE': ev.rrule = Object.fromEntries(val.split(';').map((p) => p.split('='))); break;
      case 'EXDATE': for (const v of val.split(',')) { const d = parseDate(v, params, tz); if (d) ev.exdates.push(d.ts); } break;
      case 'RECURRENCE-ID': ev.recurrenceId = parseDate(val, params, tz)?.ts; break;
      case 'STATUS': ev.status = val; break;
    }
  }
  return events;
}

function durationMs(ev) {
  if (ev.end) return ev.end.ts - ev.start.ts;
  const m = ev.duration?.match(/P(?:(\d+)W)?(?:(\d+)D)?(?:T(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?)?/);
  if (m) return ((+m[1] || 0) * 7 * DAY) + ((+m[2] || 0) * DAY) + ((+m[3] || 0) * 3600e3) + ((+m[4] || 0) * 60e3) + ((+m[5] || 0) * 1e3);
  return ev.start.allDay ? DAY : 0;
}

const WD = { SU: 0, MO: 1, TU: 2, WE: 3, TH: 4, FR: 5, SA: 6 };

// Expand an event into occurrences between from and to (basic RRULE support: FREQ, INTERVAL, COUNT, UNTIL, BYDAY for weekly/monthly).
function occurrences(ev, from, to) {
  const len = durationMs(ev);
  const r = ev.rrule;
  if (!r) return ev.start.ts + len >= from && ev.start.ts <= to ? [ev.start.ts] : [];
  const interval = Math.max(1, Number(r.INTERVAL) || 1);
  const until = r.UNTIL ? parseDate(r.UNTIL)?.ts ?? Infinity : Infinity;
  const max = r.COUNT ? Number(r.COUNT) : Infinity;
  const base = new Date(ev.start.ts);
  const out = [];
  let n = 0;
  const push = (ts) => {
    if (ts < ev.start.ts) return true;
    if (ts > until || n >= max || ts > to) return false;
    n++;
    if (ts + len >= from && !ev.exdates.includes(ts)) out.push(ts);
    return true;
  };
  const byday = r.BYDAY ? r.BYDAY.split(',').map((d) => ({ n: parseInt(d, 10) || 0, wd: WD[d.slice(-2)] })) : null;
  for (let k = 0; k < 5000; k++) {
    const d = new Date(base);
    if (r.FREQ === 'DAILY') d.setUTCDate(d.getUTCDate() + k * interval);
    else if (r.FREQ === 'WEEKLY') d.setUTCDate(d.getUTCDate() + k * interval * 7);
    else if (r.FREQ === 'MONTHLY') d.setUTCMonth(d.getUTCMonth() + k * interval);
    else if (r.FREQ === 'YEARLY') d.setUTCFullYear(d.getUTCFullYear() + k * interval);
    else break;
    if (d.getTime() > to || d.getTime() > until) {
      if (!(r.FREQ === 'WEEKLY' && byday)) break;
    }
    let candidates = [d.getTime()];
    if (r.FREQ === 'WEEKLY' && byday) {
      const weekStart = d.getTime() - d.getUTCDay() * DAY;
      candidates = byday.map((b) => weekStart + b.wd * DAY).sort((a, b) => a - b);
    } else if (r.FREQ === 'MONTHLY' && byday) {
      candidates = byday.map((b) => {
        const first = new Date(d); first.setUTCDate(1);
        const days = [];
        for (let x = new Date(first); x.getUTCMonth() === first.getUTCMonth(); x.setUTCDate(x.getUTCDate() + 1)) if (x.getUTCDay() === b.wd) days.push(x.getTime());
        return b.n > 0 ? days[b.n - 1] : b.n < 0 ? days[days.length + b.n] : null;
      }).filter(Boolean).sort((a, b) => a - b);
    }
    let go = true;
    for (const ts of candidates) if (!(go = push(ts))) break;
    if (!go) break;
  }
  return out;
}

export default {
  type: 'calendar',
  name: 'Calendar',
  icon: '📅',
  category: 'Basics',
  keywords: 'ics ical google outlook icloud nextcloud agenda events schedule',
  description: 'Upcoming events from one or more calendar (ICS) links, as an agenda.',
  defaultSize: { w: 4, h: 4 },
  refresh: 900,
  schema: [
    { key: 'calendars', label: 'Calendars', type: 'list', addLabel: 'Add calendar', help: 'Google: Settings → your calendar → “Secret address in iCal format”. Outlook: Publish calendar → ICS. Nextcloud: ⋯ → Copy subscription link (add ?export).', fields: [
      { key: 'url', label: 'ICS URL', type: 'url', required: true },
      { key: 'name', label: 'Name', type: 'text' },
      { key: 'color', label: 'Color', type: 'color' },
    ] },
    { key: 'days', label: 'Days ahead', type: 'number', default: 14, min: 1, max: 365 },
    { key: 'limit', label: 'Max events', type: 'number', default: 20, min: 1, max: 200 },
    { key: 'timezone', label: 'Time zone', type: 'text', placeholder: 'e.g. America/New_York (blank = server time zone)' },
    { key: 'refresh', label: 'Refresh every (seconds)', type: 'number', default: 900, min: 60 },
  ],
  async fetch(c, { http }) {
    const cals = (c.calendars || []).filter((x) => x.url);
    if (!cals.length) throw new Error('Add at least one calendar link');
    const tz = c.timezone || Intl.DateTimeFormat().resolvedOptions().timeZone;
    const from = new Date(); from.setHours(0, 0, 0, 0);
    const to = from.getTime() + (Number(c.days) || 14) * DAY;
    const errors = [];
    const events = [];
    await Promise.all(cals.map(async (cal) => {
      try {
        const r = await http.request(cal.url.replace(/^webcal:/i, 'https:'), { timeout: 20000 });
        if (!r.ok) throw new Error(`HTTP ${r.status}`);
        const parsed = parseICS(r.text, tz);
        const overrides = new Set(parsed.filter((e) => e.recurrenceId).map((e) => `${e.uid}|${e.recurrenceId}`));
        for (const ev of parsed) {
          if (ev.status === 'CANCELLED') continue;
          const len = durationMs(ev);
          for (const ts of occurrences(ev, Date.now(), to)) {
            if (!ev.recurrenceId && overrides.has(`${ev.uid}|${ts}`)) continue;
            events.push({ title: ev.title || '(busy)', location: ev.location, start: ts, end: ts + len, allDay: ev.start.allDay, calendar: cal.name, color: cal.color });
          }
        }
      } catch (e) {
        errors.push(`${cal.name || cal.url}: ${e.message}`);
      }
    }));
    if (!events.length && errors.length) throw new Error(errors.join('; '));
    events.sort((a, b) => a.start - b.start);
    return { events: events.slice(0, Number(c.limit) || 20), errors, timezone: tz };
  },
};
