// Uses Open-Meteo (free, no API key).
const MODELS = [
  ['best_match', 'Best available for your area (recommended)'],
  ['gfs_seamless', 'NOAA GFS + HRRR – USA (3 km for the next hours)'],
  ['gem_seamless', 'Environment Canada GEM – Canada'],
  ['ecmwf_ifs025', 'ECMWF IFS – global'],
  ['icon_seamless', 'DWD ICON – Europe / Germany'],
  ['ukmo_seamless', 'UK Met Office – UK'],
  ['meteofrance_seamless', 'Météo-France AROME – France'],
  ['knmi_seamless', 'KNMI – Netherlands / Belgium'],
  ['dmi_seamless', 'DMI – Denmark / Northern Europe'],
  ['metno_seamless', 'MET Norway – Nordics'],
  ['jma_seamless', 'JMA – Japan'],
  ['bom_access_global', 'Australian Bureau of Meteorology'],
];

const num = (v) => (v === undefined || v === null || v === '' ? null : Number(v));

export default {
  type: 'weather',
  name: 'Weather',
  category: 'Basics',
  icon: '⛅',
  keywords: 'forecast temperature rain city',
  description: 'Current conditions and a forecast for any city (Open-Meteo, no API key needed).',
  defaultSize: { w: 3, h: 3 },
  refresh: 600,
  testable: true,
  schema: [
    { key: 'location', label: 'Location', type: 'location', required: true },
    { key: 'label', label: 'Display name (optional)', type: 'text', placeholder: 'Defaults to the city name' },
    { key: 'units', label: 'Units', type: 'select', default: 'imperial', options: [['imperial', '°F, mph, inches'], ['metric', '°C, km/h, mm']] },
    { key: 'days', label: 'Forecast days', type: 'number', default: 4, min: 0, max: 7 },
    { key: 'details', label: 'Show rain chance, gusts, UV and sunrise/sunset', type: 'checkbox', default: true },
    { key: 'model', label: 'Forecast model', type: 'select', default: 'best_match', options: MODELS, help: 'If the numbers look off, try your national weather service’s model.' },
    { key: 'latitude', type: 'hidden' }, // widgets made before the location picker
    { key: 'longitude', type: 'hidden' },
  ],
  async fetch(c, { http, test }) {
    const loc = c.location && typeof c.location === 'object' ? c.location : null;
    const lat = num(loc?.latitude ?? c.latitude);
    const lon = num(loc?.longitude ?? c.longitude);
    if (lat === null || lon === null || Number.isNaN(lat) || Number.isNaN(lon)) throw new Error('Choose a location in the widget settings');
    const days = Math.min(7, Math.max(0, Number(c.days ?? 4)));
    const u = new URL('https://api.open-meteo.com/v1/forecast');
    u.search = new URLSearchParams({
      latitude: String(lat), longitude: String(lon),
      timezone: loc?.timezone || 'auto',
      forecast_days: String(days + 1),
      current: 'temperature_2m,apparent_temperature,relative_humidity_2m,weather_code,wind_speed_10m,wind_gusts_10m,wind_direction_10m,precipitation,is_day',
      daily: 'weather_code,temperature_2m_max,temperature_2m_min,precipitation_probability_max,uv_index_max,sunrise,sunset',
      ...(loc?.elevation != null ? { elevation: String(loc.elevation) } : {}), // the place's real elevation sharpens temperatures in hilly areas
      ...(c.model && c.model !== 'best_match' ? { models: c.model } : {}),
      ...(c.units !== 'metric' ? { temperature_unit: 'fahrenheit', wind_speed_unit: 'mph', precipitation_unit: 'inch' } : {}),
    });
    const r = await http.request(u.toString(), { timeout: 15000 });
    if (!r.ok || !r.json) throw new Error(`Weather service error (HTTP ${r.status})${r.json?.reason ? ': ' + r.json.reason : ''}`);
    const place = c.label || loc?.name || '';
    const out = { ...r.json, place, model: c.model || 'best_match' };
    if (test) {
      const cur = r.json.current || {};
      out.message = `${place || `${lat}, ${lon}`}: ${Math.round(cur.temperature_2m)}${r.json.current_units?.temperature_2m || '°'} now (feels ${Math.round(cur.apparent_temperature)}°), forecast grid point ${r.json.latitude?.toFixed(3)}, ${r.json.longitude?.toFixed(3)} at ${Math.round(r.json.elevation)} m.`;
    }
    return out;
  },
};
