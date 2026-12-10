// "location" form field: search a city / postal code, narrow it down with country and state chips,
// use the device's location, or type exact coordinates.
// Value: { name, region, country, country_code, latitude, longitude, elevation, timezone }
import { h } from './ui.js';
import { get } from './api.js';

const place = (r) => [r.admin1 && r.admin1 !== r.name ? r.admin1 : null, r.country].filter(Boolean).join(', ');
const coords = (v) => `${Number(v.latitude).toFixed(4)}, ${Number(v.longitude).toFixed(4)}`;
const pop = (n) => (n ? n >= 1e6 ? `${(n / 1e6).toFixed(1)}M people` : n >= 1e3 ? `${Math.round(n / 1e3)}k people` : `${n} people` : '');

export function locationControl(f, v) {
  let value = v && v.latitude != null ? v : null;
  let results = [];
  let country = '';
  let region = '';
  let timer = null;
  let seq = 0;

  const chosen = h('div', { class: 'loc-chosen' });
  const search = h('input', { type: 'text', placeholder: f.placeholder || 'Search a city or postal code… e.g. “Springfield, IL” or “10001”', autocomplete: 'off' });
  const chips = h('div', { class: 'loc-chips' });
  const list = h('div', { class: 'loc-results' });
  const note = h('div', { class: 'help' });
  const manual = h('div', { class: 'loc-manual hidden' });
  const lat = h('input', { type: 'number', step: 'any', placeholder: 'Latitude, e.g. 40.7128' });
  const lon = h('input', { type: 'number', step: 'any', placeholder: 'Longitude, e.g. -74.0060 (west is negative)' });

  const pick = (r) => {
    value = {
      name: r.name, region: r.admin1 || '', country: r.country || '', country_code: r.country_code || '',
      latitude: Number(r.latitude), longitude: Number(r.longitude), elevation: r.elevation ?? null, timezone: r.timezone || null,
    };
    results = [];
    search.value = '';
    drawChosen();
    drawResults();
    search.dispatchEvent(new Event('change', { bubbles: true }));
  };

  const drawChosen = () => {
    if (!value) {
      chosen.replaceChildren(h('span', { class: 'muted' }, 'No location chosen yet.'));
      return;
    }
    lat.value = value.latitude;
    lon.value = value.longitude;
    chosen.replaceChildren(
      h('span', {}, '📍 ', h('b', {}, value.name || 'Custom location'), value.region || value.country ? `, ${[value.region, value.country].filter(Boolean).join(', ')}` : ''),
      h('span', { class: 'muted small' }, ` · ${coords(value)}${value.elevation != null ? ` · ${Math.round(value.elevation)} m` : ''}`));
  };

  const filtered = () => results.filter((r) => (!country || r.country_code === country) && (!region || r.admin1 === region));

  const drawResults = () => {
    const rows = filtered();
    // Chips to narrow down: countries first, then states/regions within the chosen country.
    const counts = (key) => {
      const m = new Map();
      for (const r of results.filter((x) => key === 'country_code' || x.country_code === country)) if (r[key]) m.set(r[key], (m.get(r[key]) || 0) + 1);
      return [...m.entries()].sort((a, b) => b[1] - a[1]);
    };
    const chip = (label, n, on, fn) => h('button', { type: 'button', class: 'chip' + (on ? ' on' : ''), onclick: fn }, label, n != null ? h('span', { class: 'chip-n' }, String(n)) : null);
    const c = [];
    if (results.length > 1) {
      const cs = counts('country_code');
      if (cs.length > 1 || country) {
        c.push(h('span', { class: 'small muted' }, 'Country:'));
        c.push(chip('Any', null, !country, () => { country = ''; region = ''; drawResults(); }));
        for (const [cc, n] of cs.slice(0, 12)) c.push(chip(results.find((r) => r.country_code === cc)?.country || cc, n, country === cc, () => { country = cc; region = ''; drawResults(); }));
      }
      if (country) {
        const rs = counts('admin1');
        if (rs.length > 1 || region) {
          c.push(h('span', { class: 'small muted', style: { marginLeft: '.4rem' } }, 'State / region:'));
          c.push(chip('Any', null, !region, () => { region = ''; drawResults(); }));
          for (const [r, n] of rs.slice(0, 20)) c.push(chip(r, n, region === r, () => { region = r; drawResults(); }));
        }
      }
    }
    chips.replaceChildren(...c);
    list.replaceChildren(...rows.slice(0, 12).map((r) => h('button', { type: 'button', class: 'loc-row', onclick: () => pick(r) },
      h('span', {}, h('b', {}, r.name), ` ${place(r)}`, r.admin2 && r.admin2 !== r.name ? h('span', { class: 'muted' }, ` · ${r.admin2}`) : null),
      h('span', { class: 'muted small' }, [pop(r.population), coords(r)].filter(Boolean).join(' · ')))));
    if (!search.value.trim()) note.textContent = '';
    else if (!results.length) note.textContent = search.value.trim().length < 2 ? '' : 'No matches. Try another spelling, a nearby bigger town, or a postal code.';
    else if (rows.length > 12) note.textContent = `${rows.length} matches – pick a country/state above, or add it after a comma (“Paris, TX”).`;
    else note.textContent = `${rows.length} match${rows.length === 1 ? '' : 'es'} – click the right one.`;
  };

  const run = async () => {
    const q = search.value.trim();
    const my = ++seq;
    if (q.length < 2) { results = []; drawResults(); return; }
    note.textContent = 'Searching…';
    try {
      const r = await get(`/geocode?q=${encodeURIComponent(q)}`);
      if (my !== seq) return;
      results = r;
      if (country && !results.some((x) => x.country_code === country)) { country = ''; region = ''; }
      if (region && !results.some((x) => x.admin1 === region)) region = '';
    } catch (e) {
      if (my !== seq) return;
      results = [];
      note.textContent = e.message;
      return;
    }
    drawResults();
  };
  search.addEventListener('input', (e) => {
    e.stopPropagation();
    clearTimeout(timer);
    timer = setTimeout(run, 250);
  });
  search.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      const rows = filtered();
      if (rows.length) pick(rows[0]);
    }
  });

  const useMine = () => {
    if (!navigator.geolocation) return (note.textContent = 'Your browser can’t share its location here (it needs HTTPS or localhost). Search for your city instead.');
    note.textContent = 'Asking your browser for your location…';
    navigator.geolocation.getCurrentPosition(
      (p) => pick({ name: 'My location', latitude: +p.coords.latitude.toFixed(5), longitude: +p.coords.longitude.toFixed(5), elevation: p.coords.altitude ?? null }),
      (err) => (note.textContent = `Couldn’t get your location: ${err.message}. Browsers only allow this over HTTPS.`),
      { enableHighAccuracy: true, timeout: 15000 },
    );
  };
  const applyManual = () => {
    if (lat.value === '' || lon.value === '') return;
    const la = Number(lat.value);
    const lo = Number(lon.value);
    if (Math.abs(la) > 90 || Math.abs(lo) > 180) return (note.textContent = 'Latitude must be between -90 and 90, longitude between -180 and 180.');
    value = { ...(value || {}), name: value?.name || 'Custom location', latitude: la, longitude: lo, elevation: null };
    drawChosen();
  };
  lat.addEventListener('change', applyManual);
  lon.addEventListener('change', applyManual);
  manual.append(h('div', { class: 'loc-latlon' }, lat, lon), h('div', { class: 'help' }, 'Tip: right-click a spot in Google Maps and click the numbers to copy exact coordinates. Places west of Greenwich and south of the equator are negative.'));

  drawChosen();
  const el = h('div', { class: 'loc-field' },
    chosen,
    h('div', { class: 'loc-bar' }, search,
      h('button', { type: 'button', class: 'btn sm', title: 'Use this device’s location', onclick: useMine }, '🎯 My location'),
      h('button', { type: 'button', class: 'btn sm', title: 'Type exact coordinates', onclick: () => manual.classList.toggle('hidden') }, '⌖ Coordinates')),
    chips, list, note, manual);
  return {
    el,
    get: () => (value ? { ...value } : ''),
    set: (x) => { value = x && x.latitude != null ? x : null; drawChosen(); },
  };
}
