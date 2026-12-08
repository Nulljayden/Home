// Starts Portico and keeps it running across in-app updates.
//
// The app normally runs from the code built into the image. After an update from Admin → Updates,
// the new code lives in $DATA_DIR/app/current and is used from then on. When the app asks to restart
// (exit code 75) it's started again right here, without restarting the container. If freshly
// installed code crashes during startup, the launcher puts the previous version back by itself.
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const BUILTIN = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const DATA_DIR = path.resolve(process.env.DATA_DIR || path.join(BUILTIN, 'data'));
const APP_DIR = path.join(DATA_DIR, 'app');
const CURRENT = path.join(APP_DIR, 'current');
const PREVIOUS = path.join(APP_DIR, 'previous');
const RESTART = 75;
const STARTUP_GRACE = 60_000; // a crash within this long after an update counts as a failed update
const enabled = process.env.PORTICO_UPDATES !== 'off';

const log = (m) => console.log(`[launcher] ${m}`);
const exists = (p) => fs.existsSync(p);
const usable = (dir) => exists(path.join(dir, 'server', 'index.js')) && exists(path.join(dir, 'node_modules'));

// Must match builtinStamp() in updater.js.
function stamp(dir) {
  try {
    const st = fs.statSync(path.join(dir, 'server', 'index.js'));
    return `${JSON.parse(fs.readFileSync(path.join(dir, 'package.json'), 'utf8')).version}|${Math.round(st.mtimeMs)}|${st.size}`;
  } catch {
    return null;
  }
}

function codeDir() {
  if (!enabled || !usable(CURRENT)) return BUILTIN;
  let build = {};
  try { build = JSON.parse(fs.readFileSync(path.join(CURRENT, '.portico-build.json'), 'utf8')); } catch {}
  if (build.builtin && build.builtin !== stamp(BUILTIN)) {
    // The image was rebuilt/replaced since this update was installed: the image's code wins.
    log('the image has been rebuilt since the last in-app update – using the image version');
    for (const d of [CURRENT, PREVIOUS]) fs.rmSync(d, { recursive: true, force: true });
    return BUILTIN;
  }
  return CURRENT;
}

// Put the previous version back (or fall back to the built-in one).
function rollBack(reason) {
  log(`${reason} – rolling back`);
  const failed = path.join(APP_DIR, 'failed');
  fs.rmSync(failed, { recursive: true, force: true });
  if (exists(CURRENT)) fs.renameSync(CURRENT, failed);
  if (exists(PREVIOUS)) fs.renameSync(PREVIOUS, CURRENT);
  fs.writeFileSync(path.join(APP_DIR, 'last-error.txt'), `${new Date().toISOString()} ${reason}\n`);
}

let child = null;
let stopping = false;
for (const sig of ['SIGTERM', 'SIGINT', 'SIGHUP']) {
  process.on(sig, () => {
    stopping = true;
    if (child) child.kill(sig);
    else process.exit(0);
  });
}

function start() {
  const dir = codeDir();
  const fresh = dir === CURRENT && exists(path.join(CURRENT, '.pending'));
  const started = Date.now();
  if (dir !== BUILTIN) log(`starting updated code from ${dir}`);
  child = spawn(process.execPath, ['--disable-warning=ExperimentalWarning', path.join(dir, 'server', 'index.js')], {
    stdio: 'inherit',
    env: { ...process.env, DATA_DIR, PORTICO_LAUNCHER: '1', PORTICO_BUILTIN_DIR: BUILTIN },
  });
  child.on('exit', (code, signal) => {
    child = null;
    if (stopping) return process.exit(code ?? 0);
    if (code === RESTART) {
      log('restart requested');
      return start();
    }
    if (fresh && Date.now() - started < STARTUP_GRACE) {
      rollBack(`updated version exited with ${signal || `code ${code}`} during startup`);
      return start();
    }
    process.exit(code ?? 1); // let Docker's restart policy handle ordinary crashes
  });
  // Once a fresh update has stayed up through the grace period, it's considered good.
  if (fresh) {
    setTimeout(() => {
      if (child) fs.rmSync(path.join(CURRENT, '.pending'), { force: true });
    }, STARTUP_GRACE).unref();
  }
}

start();
