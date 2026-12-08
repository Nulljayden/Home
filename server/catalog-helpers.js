// Small helpers shared by integration catalog files (./integrations/*.js).
export const pad = (n) => String(n).padStart(2, '0');
export const sum = (arr, f = (x) => x) => (arr || []).reduce((a, x) => a + (Number(f(x)) || 0), 0);
export const count = (arr, f) => (arr || []).filter(f).length;
export const isoDate = (d) => d.toISOString().slice(0, 10);
export const daysFromNow = (n) => new Date(Date.now() + n * 86400000);
export const shortDate = (d) => {
  const x = new Date(d);
  if (Number.isNaN(x.getTime())) return '';
  const today = new Date();
  const diff = Math.round((new Date(x.toDateString()) - new Date(today.toDateString())) / 86400000);
  if (diff === 0) return x.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
  if (diff === 1) return 'Tomorrow';
  if (diff === -1) return 'Yesterday';
  return x.toLocaleDateString([], { month: 'short', day: 'numeric' });
};
export const ago = (d) => {
  const s = (Date.now() - new Date(d).getTime()) / 1000;
  if (!Number.isFinite(s)) return '';
  if (s < 60) return 'just now';
  if (s < 3600) return `${Math.floor(s / 60)}m ago`;
  if (s < 86400) return `${Math.floor(s / 3600)}h ago`;
  return `${Math.floor(s / 86400)}d ago`;
};
export const bytes = (n) => {
  if (typeof n !== 'number' || !Number.isFinite(n)) return '';
  const u = ['B', 'KB', 'MB', 'GB', 'TB', 'PB'];
  let i = 0;
  while (Math.abs(n) >= 1024 && i < u.length - 1) { n /= 1024; i++; }
  return `${n.toFixed(n >= 100 || i === 0 ? 0 : 1)} ${u[i]}`;
};
export const speed = (bps) => (typeof bps === 'number' ? `${bytes(bps)}/s` : '');
export const pct = (a, b) => (b ? (Number(a) / Number(b)) * 100 : null);
