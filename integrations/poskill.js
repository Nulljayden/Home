// Poskill apps: Poskill Calendar (events + package tracking).
// Each Poskill Calendar user creates a read-only API token in Calendar → Settings → API & integrations.
const STATUS = { delivered: 'Delivered', out_for_delivery: 'Out for delivery', exception: 'Problem', in_transit: 'In transit', info_received: 'Label created', pending: 'Ordered', expired: 'Expired', unknown: 'Unknown' };
const when = (e) => new Date(e.start).toLocaleString('en-US', e.allDay ? { timeZone: 'UTC', weekday: 'short', month: 'short', day: 'numeric' } : { weekday: 'short', hour: 'numeric', minute: '2-digit' });
const TOKEN = { type: 'bearer', label: 'API token', help: 'Poskill Calendar → Settings → API & integrations → Create token (read only is enough)' };
const URL_DEFAULT = 'http://poskill-calendar:28418';

export default [
  {
    id: 'poskill-calendar', name: 'Poskill Calendar', icon: '📅', category: 'Poskill',
    keywords: 'calendar agenda events schedule poskill ics',
    description: 'Events today and what\'s coming up from your Poskill Calendar (all calendars you can see, shared ones included).',
    url: URL_DEFAULT, auth: TOKEN,
    stats: [
      { key: 'today', label: 'Events today', get: '/api/v1/summary', path: 'eventsToday' },
      { key: 'arriving', label: 'Packages today', get: '/api/v1/summary', path: 'packages.arrivingToday' },
      { key: 'active', label: 'Packages on the way', get: '/api/v1/summary', path: 'packages.active', default: false },
    ],
    list: {
      label: 'Show upcoming events',
      fn: async (c, api) => ((await api.get('/api/v1/summary?days=14&limit=20')).upcoming || []).map((e) => ({
        title: e.title, sub: e.location || undefined, right: when(e), url: api.base,
      })),
    },
  },
  {
    id: 'poskill-packages', name: 'Poskill Packages', icon: '📦', category: 'Poskill',
    keywords: 'packages parcels shipments tracking delivery amazon ebay ups usps fedex dhl poskill',
    description: 'Packages on the way (Amazon, eBay, UPS, USPS, FedEx, DHL…) tracked by Poskill Calendar, with links to tracking pages.',
    url: URL_DEFAULT, auth: TOKEN,
    stats: [
      { key: 'arriving', label: 'Arriving today', get: '/api/v1/summary', path: 'packages.arrivingToday' },
      { key: 'active', label: 'On the way', get: '/api/v1/summary', path: 'packages.active' },
      { key: 'ofd', label: 'Out for delivery', get: '/api/v1/summary', path: 'packages.outForDelivery', default: false },
      { key: 'delivered', label: 'Delivered today', get: '/api/v1/summary', path: 'packages.deliveredToday', default: false },
      { key: 'problems', label: 'Problems', get: '/api/v1/summary', path: 'packages.problems', warn: 0, default: false },
    ],
    list: {
      label: 'Show packages',
      fn: async (c, api) => (await api.get('/api/v1/shipments?filter=active')).map((s) => ({
        title: s.title || `${s.carrierName || 'Package'} ${s.trackingNumber || ''}`.trim(),
        sub: [STATUS[s.status] || s.status, s.merchantName].filter(Boolean).join(' · '),
        right: s.status === 'out_for_delivery' ? 'Today' : s.expectedDate ? new Date(`${s.expectedDate}T12:00:00Z`).toLocaleDateString('en-US', { timeZone: 'UTC', month: 'short', day: 'numeric' }) : '',
        status: s.status === 'exception' ? 'down' : s.status === 'out_for_delivery' ? 'ok' : undefined,
        url: s.trackingUrl || s.orderUrl || undefined,
      })),
    },
  },
];
