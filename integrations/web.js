// Public internet data (no self-hosting needed)
export default [
  {
    id: 'github-repo', name: 'GitHub repository', icon: 'github', category: 'Web & public data', keywords: 'stars git',
    description: 'Stars, forks, open issues and latest release of any repo.',
    url: 'https://api.github.com', auth: { type: 'bearer', optional: true, label: 'Token (optional, for private repos / higher limits)' },
    fields: [{ key: 'repo', label: 'Repository', type: 'text', required: true, placeholder: 'owner/name' }],
    link: (c) => `https://github.com/${c.repo}`, refresh: 900,
    stats: [
      { key: 'stars', label: 'Stars', get: (c) => `/repos/${c.repo}`, path: 'stargazers_count' },
      { key: 'forks', label: 'Forks', get: (c) => `/repos/${c.repo}`, path: 'forks_count', default: false },
      { key: 'issues', label: 'Open issues', get: (c) => `/repos/${c.repo}`, path: 'open_issues_count' },
      { key: 'release', label: 'Latest release', get: (c) => `/repos/${c.repo}/releases/latest`, path: 'tag_name', format: 'text' },
    ],
  },
  {
    id: 'docker-hub', name: 'Docker Hub image', icon: 'docker', category: 'Web & public data',
    description: 'Pull count and stars of an image.',
    url: 'https://hub.docker.com', auth: { type: 'none' }, refresh: 3600,
    fields: [{ key: 'image', label: 'Image', type: 'text', required: true, placeholder: 'library/nginx' }],
    link: (c) => `https://hub.docker.com/r/${c.image}`,
    stats: [
      { key: 'pulls', label: 'Pulls', get: (c) => `/v2/repositories/${c.image.includes('/') ? c.image : 'library/' + c.image}/`, path: 'pull_count' },
      { key: 'stars', label: 'Stars', get: (c) => `/v2/repositories/${c.image.includes('/') ? c.image : 'library/' + c.image}/`, path: 'star_count' },
    ],
  },
  {
    id: 'coingecko', name: 'Crypto price (CoinGecko)', icon: 'coingecko', category: 'Web & public data', keywords: 'bitcoin ethereum crypto',
    description: 'Price and 24h change of a cryptocurrency.',
    url: 'https://api.coingecko.com', auth: { type: 'none' }, refresh: 300,
    fields: [
      { key: 'coin', label: 'Coin id', type: 'text', default: 'bitcoin', help: 'As in coingecko.com/en/coins/<id>' },
      { key: 'vs', label: 'Currency', type: 'text', default: 'usd' },
    ],
    link: (c) => `https://www.coingecko.com/en/coins/${c.coin}`,
    stats: [
      { key: 'price', label: 'Price', get: (c) => `/api/v3/simple/price?ids=${c.coin}&vs_currencies=${c.vs}&include_24hr_change=true`, fn: (j, c) => j[c.coin]?.[c.vs], labelFrom: 'coin' },
      { key: 'change', label: '24h', get: (c) => `/api/v3/simple/price?ids=${c.coin}&vs_currencies=${c.vs}&include_24hr_change=true`, fn: (j, c) => j[c.coin]?.[`${c.vs}_24h_change`], format: 'percent', decimals: 2 },
    ],
  },
  {
    id: 'exchange-rate', name: 'Exchange rate', icon: '💱', category: 'Web & public data', keywords: 'currency forex money',
    description: 'Currency conversion rate (European Central Bank data via Frankfurter).',
    url: 'https://api.frankfurter.app', auth: { type: 'none' }, refresh: 3600, link: false,
    fields: [
      { key: 'from', label: 'From', type: 'text', default: 'USD' },
      { key: 'to', label: 'To', type: 'text', default: 'EUR' },
    ],
    stats: [{ key: 'rate', label: 'Rate', get: (c) => `/latest?from=${c.from}&to=${c.to}`, fn: (j, c) => j.rates?.[c.to], decimals: 4 }],
  },
  {
    id: 'minecraft', name: 'Minecraft server', icon: 'minecraft', category: 'Web & public data', keywords: 'game server players',
    description: 'Online status, players and version (via mcstatus.io, Java or Bedrock).',
    url: 'https://api.mcstatus.io', auth: { type: 'none' }, link: false,
    fields: [
      { key: 'address', label: 'Server address', type: 'text', required: true, placeholder: 'mc.example.com:25565' },
      { key: 'edition', label: 'Edition', type: 'select', default: 'java', options: [['java', 'Java'], ['bedrock', 'Bedrock']] },
    ],
    stats: [
      { key: 'online', label: 'Status', get: (c) => `/v2/status/${c.edition || 'java'}/${encodeURIComponent(c.address)}`, fn: (j) => (j.online ? 'online' : 'offline'), format: 'text' },
      { key: 'players', label: 'Players', get: (c) => `/v2/status/${c.edition || 'java'}/${encodeURIComponent(c.address)}`, fn: (j) => (j.online ? `${j.players?.online}/${j.players?.max}` : '–'), format: 'text' },
      { key: 'version', label: 'Version', get: (c) => `/v2/status/${c.edition || 'java'}/${encodeURIComponent(c.address)}`, path: 'version.name_clean', format: 'text', default: false },
    ],
  },
  {
    id: 'npm-downloads', name: 'npm package', icon: 'npm', category: 'Web & public data',
    description: 'Weekly downloads of an npm package.',
    url: 'https://api.npmjs.org', auth: { type: 'none' }, refresh: 3600,
    fields: [{ key: 'pkg', label: 'Package', type: 'text', required: true }],
    link: (c) => `https://www.npmjs.com/package/${c.pkg}`,
    stats: [{ key: 'weekly', label: 'Weekly downloads', get: (c) => `/downloads/point/last-week/${c.pkg}`, path: 'downloads' }],
  },
  {
    id: 'air-quality', name: 'Air quality', icon: '🌫️', category: 'Web & public data', keywords: 'aqi pollution pollen weather',
    description: 'US AQI, PM2.5 and PM10 for a location (Open-Meteo).',
    url: 'https://air-quality-api.open-meteo.com', auth: { type: 'none' }, refresh: 1800, link: false,
    fields: [
      { key: 'latitude', label: 'Latitude', type: 'number', required: true },
      { key: 'longitude', label: 'Longitude', type: 'number', required: true },
    ],
    stats: [
      { key: 'aqi', label: 'US AQI', get: (c) => `/v1/air-quality?latitude=${c.latitude}&longitude=${c.longitude}&current=us_aqi,pm2_5,pm10`, path: 'current.us_aqi', warn: 100 },
      { key: 'pm25', label: 'PM2.5', get: (c) => `/v1/air-quality?latitude=${c.latitude}&longitude=${c.longitude}&current=us_aqi,pm2_5,pm10`, path: 'current.pm2_5', unit: 'µg/m³' },
      { key: 'pm10', label: 'PM10', get: (c) => `/v1/air-quality?latitude=${c.latitude}&longitude=${c.longitude}&current=us_aqi,pm2_5,pm10`, path: 'current.pm10', unit: 'µg/m³', default: false },
    ],
  },
  {
    id: 'sun', name: 'Sunrise & sunset', icon: '🌅', category: 'Web & public data', keywords: 'sun daylight',
    description: 'Today’s sunrise, sunset and daylight length (Open-Meteo).',
    url: 'https://api.open-meteo.com', auth: { type: 'none' }, refresh: 3600, link: false,
    fields: [
      { key: 'latitude', label: 'Latitude', type: 'number', required: true },
      { key: 'longitude', label: 'Longitude', type: 'number', required: true },
    ],
    stats: [
      { key: 'rise', label: 'Sunrise', get: (c) => `/v1/forecast?latitude=${c.latitude}&longitude=${c.longitude}&daily=sunrise,sunset,daylight_duration&timezone=auto&forecast_days=1`, fn: (j) => j.daily?.sunrise?.[0]?.slice(11), format: 'text' },
      { key: 'set', label: 'Sunset', get: (c) => `/v1/forecast?latitude=${c.latitude}&longitude=${c.longitude}&daily=sunrise,sunset,daylight_duration&timezone=auto&forecast_days=1`, fn: (j) => j.daily?.sunset?.[0]?.slice(11), format: 'text' },
      { key: 'daylight', label: 'Daylight', get: (c) => `/v1/forecast?latitude=${c.latitude}&longitude=${c.longitude}&daily=sunrise,sunset,daylight_duration&timezone=auto&forecast_days=1`, path: 'daily.daylight_duration[0]', format: 'duration' },
    ],
  },
  {
    id: 'stock', name: 'Stock quote', icon: '📈', category: 'Web & public data', keywords: 'shares market finance ticker',
    description: 'Price and daily change for a ticker (Finnhub free API key).',
    url: 'https://finnhub.io', auth: { type: 'query', name: 'token', label: 'Finnhub API key', help: 'Free at finnhub.io/register' }, refresh: 300,
    fields: [{ key: 'symbol', label: 'Ticker', type: 'text', required: true, placeholder: 'AAPL' }],
    link: (c) => `https://finance.yahoo.com/quote/${c.symbol}`,
    stats: [
      { key: 'price', label: 'Price', get: (c) => `/api/v1/quote?symbol=${encodeURIComponent(c.symbol)}`, path: 'c', decimals: 2, labelFrom: 'symbol' },
      { key: 'change', label: 'Today', get: (c) => `/api/v1/quote?symbol=${encodeURIComponent(c.symbol)}`, path: 'dp', format: 'percent', decimals: 2 },
    ],
  },
];
