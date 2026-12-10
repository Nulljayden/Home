const CODES = {
  0: ['☀️', 'Clear'], 1: ['🌤️', 'Mostly clear'], 2: ['⛅', 'Partly cloudy'], 3: ['☁️', 'Overcast'], 45: ['🌫️', 'Fog'], 48: ['🌫️', 'Fog'],
  51: ['🌦️', 'Drizzle'], 53: ['🌦️', 'Drizzle'], 55: ['🌧️', 'Drizzle'], 56: ['🌧️', 'Freezing drizzle'], 57: ['🌧️', 'Freezing drizzle'],
  61: ['🌧️', 'Rain'], 63: ['🌧️', 'Rain'], 65: ['🌧️', 'Heavy rain'],
  66: ['🌧️', 'Freezing rain'], 67: ['🌧️', 'Freezing rain'], 71: ['🌨️', 'Snow'], 73: ['🌨️', 'Snow'], 75: ['❄️', 'Heavy snow'], 77: ['🌨️', 'Snow grains'],
  80: ['🌦️', 'Showers'], 81: ['🌧️', 'Showers'], 82: ['⛈️', 'Heavy showers'], 85: ['🌨️', 'Snow showers'], 86: ['🌨️', 'Snow showers'],
  95: ['⛈️', 'Thunderstorm'], 96: ['⛈️', 'Thunderstorm'], 99: ['⛈️', 'Thunderstorm'],
};
const code = (c, day = 1) => { const v = CODES[c] || ['🌡️', '']; return day || c > 2 ? v : ['🌙', v[1]]; };
const DIRS = ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW'];
const dir = (deg) => (typeof deg === 'number' ? DIRS[Math.round(deg / 45) % 8] : '');
const hm = (iso) => (iso ? new Date(iso).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' }) : '');

export function render(el, { config, data, h }) {
  if (!data?.current) return;
  const c = data.current;
  const u = data.current_units || {};
  const d = data.daily;
  const [ico, desc] = code(c.weather_code, c.is_day);
  const wind = `${Math.round(c.wind_speed_10m)}${c.wind_gusts_10m > c.wind_speed_10m + 5 ? `–${Math.round(c.wind_gusts_10m)}` : ''} ${u.wind_speed_10m || ''} ${dir(c.wind_direction_10m)}`;
  el.append(
    h('div', { class: 'wx-now' },
      h('div', { class: 'wx-ico' }, ico),
      h('div', {},
        h('div', { class: 'wx-temp' }, `${Math.round(c.temperature_2m)}${u.temperature_2m || '°'}`),
        h('div', { class: 'wx-desc' }, `${desc}${data.place ? ' · ' + data.place : ''}`),
        h('div', { class: 'wx-meta' },
          `Feels ${Math.round(c.apparent_temperature)}°`,
          d ? ` · ↑${Math.round(d.temperature_2m_max[0])}° ↓${Math.round(d.temperature_2m_min[0])}°` : '',
          ` · 💧${c.relative_humidity_2m}% · 💨${wind}`),
        config.details !== false && d ? h('div', { class: 'wx-meta' },
          d.precipitation_probability_max?.[0] != null ? `☔ ${d.precipitation_probability_max[0]}%` : '',
          c.precipitation > 0 ? ` (${c.precipitation} ${u.precipitation || ''} now)` : '',
          d.uv_index_max?.[0] != null ? ` · UV ${Math.round(d.uv_index_max[0])}` : '',
          d.sunrise?.[0] ? ` · 🌅 ${hm(d.sunrise[0])} 🌇 ${hm(d.sunset[0])}` : '') : null,
      ),
    ),
  );
  const days = Number(config.days ?? 4);
  if (days > 0 && d) {
    el.append(h('div', { class: 'wx-days' }, d.time.slice(1, days + 1).map((t, i) =>
      h('div', { class: 'wx-day' },
        h('div', { class: 'wx-dname' }, new Date(t + 'T12:00').toLocaleDateString([], { weekday: 'short' })),
        h('div', {}, code(d.weather_code[i + 1])[0]),
        h('div', { class: 'wx-range' }, `${Math.round(d.temperature_2m_max[i + 1])}° / ${Math.round(d.temperature_2m_min[i + 1])}°`),
        config.details !== false && d.precipitation_probability_max?.[i + 1] ? h('div', { class: 'wx-pop' }, `☔ ${d.precipitation_probability_max[i + 1]}%`) : null,
      ))));
  }
}
