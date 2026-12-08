// RSS / Atom feed reader.
const decode = (s = '') => s
  .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')
  .replace(/<[^>]+>/g, '')
  .replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;|&apos;/g, "'")
  .replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Number(n))).replace(/&#x([0-9a-f]+);/gi, (_, n) => String.fromCodePoint(parseInt(n, 16)))
  .replace(/&amp;/g, '&').replace(/\s+/g, ' ').trim();
const tag = (xml, name) => xml.match(new RegExp(`<${name}(?:\\s[^>]*)?>([\\s\\S]*?)</${name}>`, 'i'))?.[1];

export function parseFeed(xml) {
  const title = decode(tag(xml.replace(/<(item|entry)[\s>][\s\S]*$/i, ''), 'title') || '');
  const blocks = xml.match(/<(item|entry)[\s>][\s\S]*?<\/\1>/gi) || [];
  return {
    title,
    items: blocks.map((b) => {
      const link = b.match(/<link[^>]*href=["']([^"']+)["'][^>]*rel=["']alternate["']/i)?.[1]
        || b.match(/<link[^>]*rel=["']alternate["'][^>]*href=["']([^"']+)["']/i)?.[1]
        || b.match(/<link[^>]*href=["']([^"']+)["']/i)?.[1]
        || decode(tag(b, 'link') || '') || decode(tag(b, 'guid') || '');
      const date = tag(b, 'pubDate') || tag(b, 'published') || tag(b, 'updated') || tag(b, 'dc:date');
      return { title: decode(tag(b, 'title') || '(untitled)'), link, date: date ? new Date(decode(date)).getTime() || null : null, summary: decode(tag(b, 'description') || tag(b, 'summary') || tag(b, 'content') || '').slice(0, 240) };
    }),
  };
}

export default {
  type: 'rss',
  name: 'RSS / news feed',
  icon: '📰',
  category: 'Basics',
  keywords: 'atom news blog reddit youtube feed headlines',
  description: 'Headlines from one or more RSS or Atom feeds, newest first.',
  defaultSize: { w: 4, h: 4 },
  refresh: 900,
  schema: [
    { key: 'feeds', label: 'Feeds', type: 'list', addLabel: 'Add feed', help: 'Works with blogs, news sites, Reddit (…/r/selfhosted/.rss), YouTube channels and GitHub releases (…/releases.atom).', fields: [
      { key: 'url', label: 'Feed URL', type: 'url', required: true },
      { key: 'name', label: 'Name (optional)', type: 'text' },
    ] },
    { key: 'limit', label: 'Number of headlines', type: 'number', default: 15, min: 1, max: 100 },
    { key: 'summary', label: 'Show summaries', type: 'checkbox' },
    { key: 'refresh', label: 'Refresh every (seconds)', type: 'number', default: 900, min: 60 },
  ],
  async fetch(c, { http }) {
    const feeds = (c.feeds || []).filter((f) => f.url);
    if (!feeds.length) throw new Error('Add at least one feed');
    const errors = [];
    const all = (await Promise.all(feeds.map(async (f) => {
      try {
        const r = await http.request(f.url, { headers: { Accept: 'application/rss+xml, application/atom+xml, application/xml, text/xml' }, timeout: 15000 });
        if (!r.ok) throw new Error(`HTTP ${r.status}`);
        const p = parseFeed(r.text);
        return p.items.map((i) => ({ ...i, source: f.name || p.title }));
      } catch (e) {
        errors.push(`${f.name || f.url}: ${e.message}`);
        return [];
      }
    }))).flat();
    if (!all.length && errors.length) throw new Error(errors.join('; '));
    all.sort((a, b) => (b.date || 0) - (a.date || 0));
    return { items: all.slice(0, Number(c.limit) || 15).map((i) => ({ ...i, summary: c.summary ? i.summary : undefined })), errors, multi: feeds.length > 1 };
  },
};
