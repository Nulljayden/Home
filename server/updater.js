// In-app updates from GitHub (Admin → Updates). See server/launcher.js for how the new code is started.
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { spawn } from 'node:child_process';
import { fetch, EnvHttpProxyAgent } from 'undici';
import { DATA_DIR } from './db.js';
import { ROOT } from './registry.js';

export const REPO = process.env.PORTICO_UPDATE_REPO || 'Nulljayden/Home';
export const BRANCH = process.env.PORTICO_UPDATE_BRANCH || 'main';
const APP_DIR = path.join(DATA_DIR, 'app');
const BUILTIN = process.env.PORTICO_BUILTIN_DIR || ROOT;
const UA = { 'User-Agent': 'Portico-Updater', Accept: 'application/vnd.github+json' };

export const updatesEnabled = process.env.PORTICO_UPDATES !== 'off';
export const underLauncher = process.env.PORTICO_LAUNCHER === '1';

const pkg = (dir) => JSON.parse(fs.readFileSync(path.join(dir, 'package.json'), 'utf8'));
function readBuild(dir) {
  try {
    return JSON.parse(fs.readFileSync(path.join(dir, '.portico-build.json'), 'utf8'));
  } catch {
    return null;
  }
}

export function installed() {
  const build = readBuild(ROOT);
  const prev = path.join(APP_DIR, 'previous');
  let lastError = null;
  try { lastError = fs.readFileSync(path.join(APP_DIR, 'last-error.txt'), 'utf8').trim(); } catch {}
  return {
    version: pkg(ROOT).version,
    sha: build?.sha || null,
    date: build?.date || null,
    message: build?.message || null,
    installedAt: build?.installedAt || null,
    source: ROOT === BUILTIN ? 'image' : 'update',
    canRollBack: fs.existsSync(prev) || ROOT !== BUILTIN,
    rollBackTo: fs.existsSync(prev) ? readBuild(prev)?.sha?.slice(0, 7) || 'previous version' : 'the version built into the image',
    lastError,
  };
}

const proxied = process.env.HTTPS_PROXY || process.env.https_proxy || process.env.HTTP_PROXY || process.env.http_proxy;
const dispatcher = proxied ? new EnvHttpProxyAgent() : undefined;

async function gh(url, { json = true } = {}) {
  let r;
  try {
    r = await fetch(url, { headers: UA, dispatcher, redirect: 'follow', signal: AbortSignal.timeout(120000) });
  } catch (e) {
    throw new Error(`Can't reach GitHub: ${e.cause?.code || e.cause?.message || e.message}`);
  }
  if (!r.ok) {
    const t = await r.text();
    if ((r.status === 403 || r.status === 429) && /rate limit/i.test(t)) throw new Error('GitHub rate limit reached – try again in an hour');
    if (r.status === 404) throw new Error(`Repository ${REPO} (branch ${BRANCH}) not found or not public`);
    throw new Error(`GitHub answered HTTP ${r.status}`);
  }
  return json ? r.json() : Buffer.from(await r.arrayBuffer());
}

// Identifies the code built into the image, so a rebuilt image takes priority over older in-app updates.
export function builtinStamp(dir = BUILTIN) {
  try {
    const st = fs.statSync(path.join(dir, 'server', 'index.js'));
    return `${pkg(dir).version}|${Math.round(st.mtimeMs)}|${st.size}`;
  } catch {
    return null;
  }
}

// "0.10.1" > "0.9.3"
const newer = (a, b) => {
  const pa = String(a).split(/[.-]/).map(Number);
  const pb = String(b).split(/[.-]/).map(Number);
  for (let i = 0; i < 3; i++) if ((pa[i] || 0) !== (pb[i] || 0)) return (pa[i] || 0) > (pb[i] || 0);
  return false;
};

let lastCheck = null;
export const cachedCheck = () => lastCheck;

export async function check() {
  const head = await gh(`https://api.github.com/repos/${REPO}/commits/${BRANCH}`);
  const latest = { sha: head.sha, date: head.commit?.committer?.date, message: head.commit?.message?.split('\n')[0] };
  try {
    latest.version = JSON.parse((await gh(`https://raw.githubusercontent.com/${REPO}/${head.sha}/package.json`, { json: false })).toString()).version;
  } catch {}
  const cur = installed();
  let commits = [];
  let available;
  if (cur.sha) {
    available = cur.sha !== latest.sha;
    if (available) {
      try {
        const cmp = await gh(`https://api.github.com/repos/${REPO}/compare/${cur.sha}...${latest.sha}`);
        commits = (cmp.commits || []).reverse().slice(0, 30).map((c) => ({ sha: c.sha.slice(0, 7), message: c.commit.message.split('\n')[0], date: c.commit.committer?.date }));
        if (cmp.status === 'behind' || cmp.status === 'identical') available = false;
      } catch {}
    }
  } else {
    // Built from the image: the exact commit isn't known, so compare version numbers and show recent changes.
    available = !!latest.version && newer(latest.version, cur.version);
    try {
      const recent = await gh(`https://api.github.com/repos/${REPO}/commits?sha=${BRANCH}&per_page=10`);
      commits = recent.map((c) => ({ sha: c.sha.slice(0, 7), message: c.commit.message.split('\n')[0], date: c.commit.committer?.date }));
    } catch {}
  }
  lastCheck = { checkedAt: new Date().toISOString(), repo: REPO, branch: BRANCH, latest, available, commits, exactMatch: !!cur.sha };
  return lastCheck;
}

// Background check every 6 hours so admins get an "update available" hint.
export function startAutoCheck() {
  if (!updatesEnabled) return;
  const run = () => check().catch(() => {});
  setTimeout(run, 30_000).unref();
  setInterval(run, 6 * 3600_000).unref();
}

// ---- installing
const status = { state: 'idle', step: '', log: [], error: null, target: null };
export const getStatus = () => ({ ...status, log: status.log.slice(-60) });
const say = (m) => { status.step = m; status.log.push(`${new Date().toLocaleTimeString()}  ${m}`); console.log(`[update] ${m}`); };

// Minimal .tar reader (GitHub tarballs: ustar + pax headers). Strips the top-level folder.
function untar(buf, dest) {
  let off = 0;
  let longName = null;
  let files = 0;
  const str = (b, s, e) => b.subarray(s, e).toString('utf8').replace(/\0.*$/s, '');
  while (off + 512 <= buf.length) {
    const h = buf.subarray(off, off + 512);
    if (h.every((x) => x === 0)) break;
    const size = parseInt(str(h, 124, 136).trim() || '0', 8);
    const type = String.fromCharCode(h[156] || 48);
    const prefix = str(h, 345, 500);
    let name = longName || (prefix ? `${prefix}/${str(h, 0, 100)}` : str(h, 0, 100));
    longName = null;
    const data = buf.subarray(off + 512, off + 512 + size);
    off += 512 + Math.ceil(size / 512) * 512;
    if (type === 'x') {
      const m = data.toString('utf8').match(/\d+ path=([^\n]*)\n/);
      if (m) longName = m[1];
      continue;
    }
    if (type === 'L') { longName = data.toString('utf8').replace(/\0.*$/s, ''); continue; }
    if (type === 'g') continue;
    const rel = name.split('/').slice(1).join('/');
    if (!rel) continue;
    const target = path.resolve(dest, rel);
    if (!target.startsWith(path.resolve(dest) + path.sep)) throw new Error(`Unsafe path in archive: ${name}`);
    if (type === '5') fs.mkdirSync(target, { recursive: true });
    else if (type === '0' || type === '\0' || type === '7') {
      fs.mkdirSync(path.dirname(target), { recursive: true });
      fs.writeFileSync(target, data);
      files++;
    }
  }
  return files;
}

function run(cmd, args, cwd) {
  return new Promise((resolve, reject) => {
    const p = spawn(cmd, args, { cwd, env: { ...process.env, NODE_ENV: 'production' } });
    let out = '';
    p.stdout.on('data', (d) => (out += d));
    p.stderr.on('data', (d) => (out += d));
    p.on('error', (e) => reject(new Error(`${cmd}: ${e.message}`)));
    p.on('close', (code) => (code === 0 ? resolve(out) : reject(new Error(`${cmd} ${args.join(' ')} failed:\n${out.slice(-1500)}`))));
  });
}

const same = (a, b) => {
  try { return fs.readFileSync(a).equals(fs.readFileSync(b)); } catch { return false; }
};

export function startUpdate() {
  if (!updatesEnabled) throw new Error('Updates are turned off (PORTICO_UPDATES=off)');
  if (!underLauncher) throw new Error('Portico was started without its launcher, so it can’t restart itself. Start it with “npm start” or the Docker image from the latest docker-compose.yml.');
  if (['downloading', 'installing', 'restarting'].includes(status.state)) throw new Error('An update is already running');
  Object.assign(status, { state: 'downloading', log: [], error: null, target: null });
  doUpdate().catch((e) => {
    status.state = 'error';
    status.error = e.message;
    say(`✗ ${e.message}`);
  });
}

async function doUpdate() {
  fs.mkdirSync(APP_DIR, { recursive: true });
  say(`Looking up the latest version of ${REPO} (${BRANCH})…`);
  const head = await gh(`https://api.github.com/repos/${REPO}/commits/${BRANCH}`);
  status.target = head.sha.slice(0, 7);
  say(`Downloading ${status.target}: ${head.commit.message.split('\n')[0]}`);
  const tgz = await gh(`https://api.github.com/repos/${REPO}/tarball/${head.sha}`, { json: false });
  say(`Downloaded ${(tgz.length / 1024).toFixed(0)} KB, unpacking…`);
  status.state = 'installing';
  const staging = path.join(APP_DIR, 'staging');
  fs.rmSync(staging, { recursive: true, force: true });
  fs.mkdirSync(staging, { recursive: true });
  const files = untar(zlib.gunzipSync(tgz), staging);
  if (!fs.existsSync(path.join(staging, 'server', 'index.js')) || !fs.existsSync(path.join(staging, 'package.json'))) throw new Error('The download does not look like Portico');
  say(`Unpacked ${files} files`);

  if (same(path.join(staging, 'package-lock.json'), path.join(BUILTIN, 'package-lock.json')) && fs.existsSync(path.join(BUILTIN, 'node_modules'))) {
    fs.symlinkSync(path.join(BUILTIN, 'node_modules'), path.join(staging, 'node_modules'), 'dir');
    say('Dependencies unchanged – reusing the installed ones');
  } else if (same(path.join(staging, 'package-lock.json'), path.join(ROOT, 'package-lock.json')) && fs.existsSync(path.join(ROOT, 'node_modules'))) {
    fs.cpSync(path.join(ROOT, 'node_modules'), path.join(staging, 'node_modules'), { recursive: true, verbatimSymlinks: true });
    say('Dependencies unchanged – copied from the running version');
  } else {
    say('Dependencies changed – running npm ci (this can take a minute)…');
    await run('npm', ['ci', '--omit=dev', '--no-audit', '--no-fund'], staging);
    say('Dependencies installed');
  }

  say('Checking the new code…');
  await run(process.execPath, ['--check', path.join(staging, 'server', 'index.js')], staging);
  const version = pkg(staging).version;
  fs.writeFileSync(path.join(staging, '.portico-build.json'), JSON.stringify({
    sha: head.sha, version, builtin: builtinStamp(), date: head.commit.committer?.date, message: head.commit.message.split('\n')[0], installedAt: new Date().toISOString(),
  }, null, 2));
  fs.writeFileSync(path.join(staging, '.pending'), ''); // the launcher rolls back if this version fails to start

  const current = path.join(APP_DIR, 'current');
  const previous = path.join(APP_DIR, 'previous');
  fs.rmSync(previous, { recursive: true, force: true });
  if (fs.existsSync(current)) fs.renameSync(current, previous);
  fs.renameSync(staging, current);
  fs.rmSync(path.join(APP_DIR, 'last-error.txt'), { force: true });
  say(`Installed version ${version} (${status.target}). Restarting…`);
  restartSoon();
}

export function rollBack() {
  if (!underLauncher) throw new Error('Portico was started without its launcher, so it can’t restart itself.');
  const current = path.join(APP_DIR, 'current');
  const previous = path.join(APP_DIR, 'previous');
  const old = path.join(APP_DIR, 'rolled-back');
  fs.rmSync(old, { recursive: true, force: true });
  if (fs.existsSync(current)) fs.renameSync(current, old);
  if (fs.existsSync(previous)) fs.renameSync(previous, current);
  Object.assign(status, { state: 'restarting', error: null, log: [] });
  say('Rolled back. Restarting…');
  restartSoon();
}

function restartSoon() {
  status.state = 'restarting';
  setTimeout(() => process.exit(75), 800);
}
