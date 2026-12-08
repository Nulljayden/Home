// Buttons that call a URL – trigger n8n/Node-RED flows, Home Assistant webhooks, scripts, CI jobs…
export default {
  type: 'webhooks',
  name: 'Webhook buttons',
  icon: '🪝',
  category: 'Smart home',
  keywords: 'automation trigger n8n node-red scripts actions',
  description: 'Buttons that send an HTTP request when pressed (run an automation, a script, a deployment…).',
  defaultSize: { w: 4, h: 2 },
  schema: [
    { key: 'buttons', label: 'Buttons', type: 'list', addLabel: 'Add button', fields: [
      { key: 'label', label: 'Label', type: 'text', required: true },
      { key: 'icon', label: 'Icon', type: 'icon' },
      { key: 'url', label: 'URL', type: 'url', required: true },
      { key: 'method', label: 'Method', type: 'select', default: 'POST', options: ['POST', 'GET', 'PUT'] },
      { key: 'body', label: 'Body (optional, sent as-is)', type: 'textarea', rows: 2 },
      { key: 'headers', label: 'Headers', type: 'kv' },
      { key: 'confirm', label: 'Ask “are you sure?” first', type: 'checkbox' },
    ] },
    { key: 'token', label: 'Shared secret (sent as Authorization: Bearer … to every button, optional)', type: 'secret' },
    { key: 'insecure', label: 'Ignore TLS certificate errors', type: 'checkbox', default: true },
    { key: 'layout', label: 'Layout', type: 'select', default: 'tiles', options: [['tiles', 'Tiles'], ['list', 'List']] },
  ],
  async fetch(c) {
    return {
      items: (c.buttons || []).map((b, i) => ({
        id: String(i), name: b.label, icon: b.icon || '▶️', kind: 'buttons', sub: `${b.method || 'POST'} ${safeHost(b.url)}`,
        buttons: [{ op: 'press', label: 'Run', confirm: b.confirm ? `Run “${b.label}”?` : undefined }],
      })),
    };
  },
  async action(c, { http, item }) {
    const b = (c.buttons || [])[Number(item)];
    if (!b) throw new Error('Not on this widget');
    const headers = { ...(b.headers || {}) };
    if (c.token) headers.Authorization = `Bearer ${c.token}`;
    if (b.body && !Object.keys(headers).some((k) => k.toLowerCase() === 'content-type')) headers['Content-Type'] = /^\s*[[{]/.test(b.body) ? 'application/json' : 'text/plain';
    const r = await http.request(b.url, { method: b.method || 'POST', headers, body: b.method === 'GET' ? undefined : b.body || undefined, insecure: c.insecure !== false, timeout: 30000 });
    if (!r.ok) throw new Error(`${b.label}: HTTP ${r.status}`);
    return { status: r.status };
  },
};
function safeHost(u) {
  try { return new URL(u).host; } catch { return ''; }
}
