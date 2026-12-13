// Outbound HTTP helper used by widgets and app sources.
import { Agent, fetch } from 'undici';

const insecureAgent = new Agent({ connect: { rejectUnauthorized: false } });
const socketAgents = new Map();
const socketAgent = (socketPath) => {
  if (!socketAgents.has(socketPath)) socketAgents.set(socketPath, new Agent({ connect: { socketPath } }));
  return socketAgents.get(socketPath);
};

// request(url, opts) → { ok, status, ms, text, json, headers, cookies }
//   opts: method, headers, body, insecure (ignore TLS errors), timeout (ms), socketPath (unix socket, e.g. Docker)
export async function request(url, { method = 'GET', headers = {}, body, insecure = false, timeout = 10000, socketPath, stream = false } = {}) {
  let u;
  if (typeof url === 'string' && /^[\w.-]+(:\d+)?(\/|$)/.test(url.trim())) url = 'http://' + url.trim(); // bare host:port
  try {
    u = new URL(url);
  } catch {
    throw new Error(`Invalid URL: ${url}`);
  }
  if (!['http:', 'https:'].includes(u.protocol)) throw new Error('Only http:// and https:// URLs are allowed');
  const start = performance.now();
  let res;
  const send = () => fetch(u, {
    method,
    headers: { 'User-Agent': 'Portico-Dashboard', Accept: 'application/json, */*', ...headers },
    body,
    signal: stream ? undefined : AbortSignal.timeout(timeout),
    dispatcher: socketPath ? socketAgent(socketPath) : insecure ? insecureAgent : undefined,
    redirect: 'follow',
  });
  try {
    try {
      res = await send();
    } catch (e) {
      // EAI_AGAIN = the DNS server didn't answer in time; that's often momentary, so try once more.
      if (e.cause?.code !== 'EAI_AGAIN') throw e;
      await new Promise((r) => setTimeout(r, 1500));
      res = await send();
    }
  } catch (e) {
    if (e.name === 'TimeoutError') throw new Error(`Timed out after ${timeout / 1000}s`);
    throw new Error(explain(e.cause?.code || e.cause?.message || e.message, u.hostname));
  }
  if (stream) return { ok: res.ok, status: res.status, headers: res.headers, body: res.body };
  const text = await res.text();
  const ms = Math.round(performance.now() - start);
  let json;
  try {
    json = JSON.parse(text);
  } catch {}
  return { ok: res.ok, status: res.status, ms, text, json, headers: res.headers, cookies: res.headers.getSetCookie?.() || [] };
}

// Plain-language hints for the network errors people actually hit.
function explain(code, host) {
  const hints = {
    EAI_AGAIN: `couldn't look up “${host}” – DNS didn't answer. If it's a local name (e.g. .lan/.local/.home), Portico's container can't resolve it: use the IP address instead, or set your router/Pi-hole as DNS for the container (add  dns: [192.168.1.1]  to docker-compose.yml). Otherwise check the server has internet/DNS access.`,
    ENOTFOUND: `“${host}” doesn't exist in DNS – check the spelling, or use the IP address (local .lan/.local names usually don't work inside Docker).`,
    ECONNREFUSED: `${host} refused the connection – the service isn't listening on that port, or it's the wrong port.`,
    EHOSTUNREACH: `${host} is unreachable from the Portico container – check it's on, and that the container's network can reach it.`,
    ENETUNREACH: `no network route to ${host} from the Portico container.`,
    ECONNRESET: `${host} closed the connection – often http:// vs https:// is the wrong way round.`,
    CERT_HAS_EXPIRED: `${host}'s TLS certificate has expired – tick “Ignore TLS certificate errors” or renew it.`,
    DEPTH_ZERO_SELF_SIGNED_CERT: `${host} uses a self-signed certificate – tick “Ignore TLS certificate errors”.`,
    UNABLE_TO_VERIFY_LEAF_SIGNATURE: `${host}'s certificate can't be verified – tick “Ignore TLS certificate errors”.`,
  };
  return `Request failed: ${code}${hints[code] ? ` – ${hints[code]}` : ''}`;
}

// Turns Set-Cookie headers into a Cookie request header.
export const cookieHeader = (setCookies = []) => setCookies.map((c) => c.split(';')[0]).join('; ');

// Simple up/down check. Anything that answers with < 500 counts as "up" (401/403 = alive behind auth).
export async function ping(url, { insecure = false, timeout = 8000 } = {}) {
  try {
    const r = await request(url, { insecure, timeout });
    return { up: r.status < 500, status: r.status, ms: r.ms };
  } catch (e) {
    return { up: false, error: e.message };
  }
}

// Builds request headers from the common auth fields used by the API widgets.
export function authHeaders(c = {}) {
  const headers = {};
  for (const [k, v] of Object.entries(c.headers || {})) if (k) headers[k] = String(v);
  const secret = c.authSecret || '';
  if (c.authType === 'bearer' && secret) headers.Authorization = `Bearer ${secret}`;
  if (c.authType === 'basic') headers.Authorization = 'Basic ' + Buffer.from(`${c.authUser || ''}:${secret}`).toString('base64');
  if (c.authType === 'header' && c.authHeaderName) headers[c.authHeaderName] = secret;
  return headers;
}

// Tiny path language for pulling values out of JSON:
//   data.cpu            → property
//   items[0].name       → array index
//   items.*.size        → map over array/object values
//   items.length / .$count / .$sum / .$avg / .$min / .$max / .$first / .$last
export function getPath(obj, path) {
  if (!path) return obj;
  const parts = String(path)
    .trim()
    .replace(/^\$\.?/, '')
    .replace(/\[(\d+|\*|"[^"]*"|'[^']*')\]/g, (_, k) => '.' + k.replace(/^["']|["']$/g, ''))
    .split('.')
    .filter(Boolean);
  return walk(obj, parts);
}
function walk(cur, parts) {
  if (!parts.length) return cur;
  if (cur == null) return undefined;
  const [p, ...rest] = parts;
  if (p === '*') {
    const arr = Array.isArray(cur) ? cur : typeof cur === 'object' ? Object.values(cur) : [];
    // Map the segments up to the next aggregate ($sum, length, …) over each element, then aggregate.
    const aggAt = rest.findIndex((r) => r.startsWith('$') || r === 'length');
    const inner = aggAt === -1 ? rest : rest.slice(0, aggAt);
    const mapped = arr.map((v) => walk(v, inner));
    return aggAt === -1 ? mapped : walk(mapped, rest.slice(aggAt));
  }
  if (Array.isArray(cur)) {
    const nums = () => cur.map(Number).filter((n) => !Number.isNaN(n));
    switch (p) {
      case 'length':
      case '$count': return walk(cur.length, rest);
      case '$sum': return walk(nums().reduce((a, b) => a + b, 0), rest);
      case '$avg': { const n = nums(); return walk(n.length ? n.reduce((a, b) => a + b, 0) / n.length : null, rest); }
      case '$min': return walk(Math.min(...nums()), rest);
      case '$max': return walk(Math.max(...nums()), rest);
      case '$first': return walk(cur[0], rest);
      case '$truthy': return walk(cur.filter(Boolean).length, rest);
      case '$last': return walk(cur[cur.length - 1], rest);
    }
  }
  if (typeof cur !== 'object') return undefined;
  return walk(cur[p], rest);
}
