// City / postal-code search for location fields (Open-Meteo geocoding: free, no key).
import { request } from './http.js';

const US = { AL: 'Alabama', AK: 'Alaska', AZ: 'Arizona', AR: 'Arkansas', CA: 'California', CO: 'Colorado', CT: 'Connecticut', DE: 'Delaware', FL: 'Florida', GA: 'Georgia', HI: 'Hawaii', ID: 'Idaho', IL: 'Illinois', IN: 'Indiana', IA: 'Iowa', KS: 'Kansas', KY: 'Kentucky', LA: 'Louisiana', ME: 'Maine', MD: 'Maryland', MA: 'Massachusetts', MI: 'Michigan', MN: 'Minnesota', MS: 'Mississippi', MO: 'Missouri', MT: 'Montana', NE: 'Nebraska', NV: 'Nevada', NH: 'New Hampshire', NJ: 'New Jersey', NM: 'New Mexico', NY: 'New York', NC: 'North Carolina', ND: 'North Dakota', OH: 'Ohio', OK: 'Oklahoma', OR: 'Oregon', PA: 'Pennsylvania', RI: 'Rhode Island', SC: 'South Carolina', SD: 'South Dakota', TN: 'Tennessee', TX: 'Texas', UT: 'Utah', VT: 'Vermont', VA: 'Virginia', WA: 'Washington', WV: 'West Virginia', WI: 'Wisconsin', WY: 'Wyoming', DC: 'District of Columbia' };
const CA = { AB: 'Alberta', BC: 'British Columbia', MB: 'Manitoba', NB: 'New Brunswick', NL: 'Newfoundland and Labrador', NS: 'Nova Scotia', ON: 'Ontario', PE: 'Prince Edward Island', QC: 'Quebec', SK: 'Saskatchewan' };
const ALIASES = { usa: 'us', 'united states': 'us', america: 'us', uk: 'gb', england: 'gb', britain: 'gb' };

const cache = new Map();

// "springfield, il" → name "springfield" + filters ["il"], each filter must match the state, county, country or its code.
function matches(r, filter) {
  const f = filter.toLowerCase().trim();
  if (!f) return true;
  const code = (ALIASES[f] || f).toUpperCase();
  const fields = [r.admin1, r.admin2, r.admin3, r.country].filter(Boolean).map((x) => x.toLowerCase());
  if (r.country_code === code) return true;
  if (r.country_code === 'US' && US[code] && r.admin1 === US[code]) return true;
  if (r.country_code === 'CA' && CA[code] && r.admin1 === CA[code]) return true;
  return fields.some((x) => x.startsWith(f));
}

export async function geocode(query, { country } = {}) {
  const [name, ...filters] = String(query || '').split(',').map((s) => s.trim());
  if (!name || name.length < 2) return [];
  const key = `${name.toLowerCase()}|${country || ''}`;
  let results = cache.get(key);
  if (!results) {
    const u = new URL('https://geocoding-api.open-meteo.com/v1/search');
    u.search = new URLSearchParams({ name, count: '100', language: 'en', format: 'json', ...(country ? { countryCode: country } : {}) });
    const r = await request(u.toString(), { timeout: 8000 });
    if (!r.ok) throw new Error(`Location search failed (HTTP ${r.status})`);
    results = (r.json?.results || []).map((x) => ({
      name: x.name, admin1: x.admin1, admin2: x.admin2, admin3: x.admin3, country: x.country, country_code: x.country_code,
      latitude: x.latitude, longitude: x.longitude, elevation: x.elevation, timezone: x.timezone, population: x.population, postcodes: x.postcodes,
      feature: x.feature_code,
    }));
    cache.set(key, results);
    if (cache.size > 500) cache.delete(cache.keys().next().value);
  }
  return results.filter((r) => filters.every((f) => matches(r, f)));
}
