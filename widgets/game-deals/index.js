// Free games on the Epic Games Store and current Steam specials.
// Both stores have public JSON endpoints, so no account or API key is needed.

// Epic serves the same feed from several hostnames; some networks/DNS filters only resolve some of them.
const EPIC_HOSTS = [
  'https://store-site-backend-static-ipv4.ak.epicgames.com',
  'https://store-site-backend-static.ak.epicgames.com',
  'https://store-site-backend-static-ak.epicgames.com',
];
const EPIC_PATH = (country) => `/freeGamesPromotions?locale=en-US&country=${country}&allowCountries=${country}`;
let epicHost = null; // the last host that worked
const STEAM_URL = (country) => `https://store.steampowered.com/api/featuredcategories?cc=${country.toLowerCase()}&l=english`;

const time = (s) => (s ? new Date(s).getTime() || null : null);

// A 100%-off offer (discountPercentage 0 = pay 0% of the price) running at `at`, or starting later.
function freeOffer(groups, at, upcoming) {
  for (const g of groups || []) {
    for (const o of g.promotionalOffers || []) {
      if (o.discountSetting?.discountPercentage !== 0) continue;
      const start = time(o.startDate);
      const end = time(o.endDate);
      if (upcoming ? start > at : (!start || start <= at) && (!end || end > at)) return { start, end };
    }
  }
  return null;
}

function epicLink(e) {
  const slug = e.catalogNs?.mappings?.find((m) => m.pageType === 'productHome')?.pageSlug
    || e.offerMappings?.find((m) => m.pageSlug)?.pageSlug
    || (e.productSlug && e.productSlug !== '[]' ? e.productSlug.replace(/\/home$/, '') : null)
    || e.urlSlug;
  return slug ? `https://store.epicgames.com/en-US/p/${slug}` : 'https://store.epicgames.com/en-US/free-games';
}

function epicImage(e) {
  const imgs = e.keyImages || [];
  for (const t of ['OfferImageWide', 'DieselStoreFrontWide', 'featuredMedia', 'Thumbnail', 'OfferImageTall']) {
    const i = imgs.find((k) => k.type === t && k.url);
    if (i) return i.url;
  }
  return imgs[0]?.url || null;
}

async function fetchEpic(http, c) {
  const hosts = c.epicUrl ? [String(c.epicUrl).replace(/\/+$/, '').replace(/\/freeGamesPromotions.*$/, '')] : [...new Set([epicHost, ...EPIC_HOSTS].filter(Boolean))];
  const errors = [];
  for (const host of hosts) {
    try {
      const r = await http.request(host + EPIC_PATH(c.country), { timeout: 15000 });
      // The feed sometimes carries an "errors" list (e.g. code 1004) next to perfectly good data – only the data matters.
      if (r.ok && r.json?.data?.Catalog) {
        epicHost = host;
        return r.json;
      }
      errors.push(`${new URL(host).hostname}: HTTP ${r.status}`);
    } catch (e) {
      errors.push(`${new URL(host).hostname}: ${e.message.replace(/ – .*$/, '')}`);
    }
  }
  const dns = errors.length && errors.every((e) => /ENOTFOUND|EAI_AGAIN/.test(e));
  throw new Error(dns
    ? 'Epic: none of Epic’s addresses could be looked up. A DNS filter (Pi-hole, AdGuard, NextDNS, router blocklist) is probably blocking *.ak.epicgames.com – allow-list it, or set the container’s DNS (dns: in docker-compose.yml). Details: ' + errors.join('; ')
    : `Epic: ${errors.join('; ')}`);
}

async function epic(http, c) {
  const json = await fetchEpic(http, c);
  const r = { json };
  const now = Date.now();
  const current = [];
  const upcoming = [];
  for (const e of r.json?.data?.Catalog?.searchStore?.elements || []) {
    const p = e.promotions;
    if (!p) continue;
    const base = { title: e.title, link: epicLink(e), image: epicImage(e), price: e.price?.totalPrice?.fmtPrice?.originalPrice || null };
    const now1 = freeOffer(p.promotionalOffers, now, false);
    if (now1) current.push({ ...base, end: now1.end });
    else if (c.upcoming) {
      const next = freeOffer(p.upcomingPromotionalOffers, now, true);
      if (next) upcoming.push({ ...base, start: next.start, end: next.end });
    }
  }
  upcoming.sort((a, b) => a.start - b.start);
  return { current, upcoming };
}

async function steam(http, c) {
  const r = await http.request(STEAM_URL(c.country), { timeout: 15000 });
  if (!r.ok || !r.json) throw new Error(`Steam: HTTP ${r.status}`);
  const min = Number(c.minDiscount) || 0;
  const seen = new Set();
  const money = (cents, cur) => {
    if (cents == null) return null;
    try {
      return new Intl.NumberFormat('en-US', { style: 'currency', currency: cur || 'USD' }).format(cents / 100);
    } catch {
      return (cents / 100).toFixed(2);
    }
  };
  const items = [];
  for (const i of r.json?.specials?.items || []) {
    if (!i?.id || seen.has(i.id) || !i.discounted || (i.discount_percent || 0) < min) continue;
    seen.add(i.id);
    items.push({
      title: i.name,
      link: `https://store.steampowered.com/app/${i.id}/`,
      image: i.header_image || i.large_capsule_image || i.small_capsule_image || null,
      percent: i.discount_percent,
      price: money(i.final_price, i.currency),
      was: money(i.original_price, i.currency),
      end: i.discount_expiration ? i.discount_expiration * 1000 : null,
    });
  }
  if (c.sort === 'discount') items.sort((a, b) => b.percent - a.percent);
  return items.slice(0, Number(c.steamLimit) || 10);
}

export default {
  type: 'game-deals',
  name: 'Free games & game deals',
  icon: '🎮',
  category: 'Web & public data',
  keywords: 'epic games store free weekly steam sale specials deals discount gaming',
  description: "This week's free games on the Epic Games Store and the current Steam specials.",
  defaultSize: { w: 4, h: 5 },
  refresh: 3600,
  testable: true,
  schema: [
    { key: 'sources', label: 'Show', type: 'select', default: 'both', options: [['both', 'Epic free games + Steam specials'], ['epic', 'Epic free games only'], ['steam', 'Steam specials only']] },
    { key: 'country', label: 'Store region', type: 'text', default: 'US', help: 'Two-letter country code (US, GB, DE…). Sets prices and which deals you see.' },
    { key: 'upcoming', label: "Show next week's Epic free games", type: 'checkbox', default: true, showIf: { sources: ['both', 'epic'] } },
    { key: 'steamLimit', label: 'Number of Steam deals', type: 'number', default: 8, min: 1, max: 50, showIf: { sources: ['both', 'steam'] } },
    { key: 'minDiscount', label: 'Minimum Steam discount (%)', type: 'number', default: 0, min: 0, max: 100, showIf: { sources: ['both', 'steam'] } },
    { key: 'sort', label: 'Sort Steam deals by', type: 'select', default: 'steam', options: [['steam', "Steam's order (featured first)"], ['discount', 'Biggest discount first']], showIf: { sources: ['both', 'steam'] } },
    { key: 'epicUrl', label: 'Epic feed address (advanced, optional)', type: 'url', placeholder: 'Blank = try Epic’s known addresses automatically', showIf: { sources: ['both', 'epic'] } },
    { key: 'layout', label: 'Layout', type: 'select', default: 'cards', options: [['cards', 'Cards with pictures'], ['list', 'Compact list']] },
    { key: 'refresh', label: 'Refresh every (seconds)', type: 'number', default: 3600, min: 300 },
  ],
  async fetch(config, { http }) {
    const c = { sources: 'both', upcoming: true, ...config };
    c.country = /^[a-z]{2}$/i.test(c.country || '') ? c.country.toUpperCase() : 'US';
    const out = { errors: [] };
    const jobs = [];
    const label = (name, msg) => (msg.startsWith(name) ? msg : `${name}: ${msg}`);
    if (c.sources !== 'steam') jobs.push(epic(http, c).then((r) => (out.epic = r)).catch((e) => out.errors.push(label('Epic', e.message))));
    if (c.sources !== 'epic') jobs.push(steam(http, c).then((r) => (out.steam = r)).catch((e) => out.errors.push(label('Steam', e.message))));
    await Promise.all(jobs);
    if (!out.epic && !out.steam) throw new Error(out.errors.join('; ') || 'No data');
    return out;
  },
};
