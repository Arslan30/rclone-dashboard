const express = require("express");
const axios = require("axios");
const fs = require("fs");
const { exec } = require("child_process");
const http = require('http');
const WebSocket = require('ws');

const app = express();

const PORT = process.env.PORT || 3000;

const RC_URL = "http://127.0.0.1:5572";

const LOG_FILE = "I:\\3D Objects\\Old\\rclone.log";
// Watchdog config (auto-remount)
const WATCHDOG_ENABLED_DEFAULT = process.env.WATCHDOG_ENABLED === '1';
let watchdogEnabled = WATCHDOG_ENABLED_DEFAULT;
const WATCHDOG_INTERVAL_MS = parseInt(process.env.WATCHDOG_INTERVAL_MS) || 30000;
const WATCHDOG_MIN_RESTART_INTERVAL_MS = parseInt(process.env.WATCHDOG_MIN_RESTART_INTERVAL_MS) || 120000;
const WATCHDOG_LOG_FILE = 'watchdog.log';
let lastRestartAt = null;
let lastCheckTimestamp = undefined;
// bandwidth collector
let lastStatsNumeric = null;
let lastStatsKey = null;
const BANDWIDTH_MAX_SAMPLES = 120;
const bandwidthHistory = [];

// log parsing + streaming
const LOG_POLL_INTERVAL_MS = parseInt(process.env.LOG_POLL_INTERVAL_MS) || 5000;
let lastLogLineCount = 0;
const parsedLogs = [];
const MAX_PARSED_LOGS = 2000;
const cacheSizeHistoryFromLogs = []; // {time, sizeBytes}
const CACHE_HISTORY_MAX = 500;

function parseSizeToBytes(numStr, unit) {
  if (!numStr) return 0;
  const n = parseFloat(numStr);
  if (!unit) return n;
  const u = unit.toUpperCase();
  if (u.startsWith('K')) return Math.round(n * 1024);
  if (u.startsWith('M')) return Math.round(n * 1024 * 1024);
  if (u.startsWith('G')) return Math.round(n * 1024 * 1024 * 1024);
  if (u.startsWith('T')) return Math.round(n * 1024 * 1024 * 1024 * 1024);
  return Math.round(n);
}

function parseLogLine(line) {
  if (!line || !line.trim()) return null;
  // timestamp and level
  const m = line.match(/^(\d{4}\/\d{2}\/\d{2} \d{2}:\d{2}:\d{2})\s+([A-Z]+)\s*:\s*(.*)$/);
  if (!m) return { raw: line };
  const tsRaw = m[1];
  const level = m[2];
  const rest = m[3];
  const tsIso = tsRaw.replace(/\//g, '-').replace(' ', 'T');
  const time = new Date(tsIso);

  const out = { time: time.toISOString(), level, raw: line, text: rest };

  // vfs cache cleaned
  const cleanRe = /vfs cache: cleaned: objects\s*(\d+)[^,]*in use\s*(\d+),\s*to upload\s*(\d+),\s*uploading\s*(\d+),\s*total size\s*([0-9\.]+)\s*([KMGTPE]?i?)/i;
  const mClean = rest.match(cleanRe);
  if (mClean) {
    const objects = parseInt(mClean[1], 10);
    const inUse = parseInt(mClean[2], 10);
    const toUpload = parseInt(mClean[3], 10);
    const uploading = parseInt(mClean[4], 10);
    const sizeNum = mClean[5];
    const sizeUnit = mClean[6] || '';
    const totalSizeBytes = parseSizeToBytes(sizeNum, sizeUnit);
    out.component = 'vfs cache';
    out.event = 'cleaned';
    out.metrics = { objects, inUse, toUpload, uploading, totalSizeBytes };
    return out;
  }

  // file-based entries (path: message...)
  const fileRe = /^([^:]+):\s*(.*)$/s;
  const mf = rest.match(fileRe);
  if (mf) {
    const file = mf[1];
    const msg = mf[2];
    out.file = file;
    out.message = msg;
    // detect failed copy / upload
    if (/failed to upload|failed to transfer|Failed to copy/i.test(msg)) {
      out.event = 'upload-failed';
      // try to extract detail JSON
      const jsonRe = /(\{\s*"[\s\S]*\})/;
      const mj = msg.match(jsonRe);
      if (mj) {
        try { out.detail = JSON.parse(mj[1]); } catch (e) { out.detail = mj[1]; }
      }
      return out;
    }
    // vfs downloader error
    if (/vfs reader: failed to write to cache file|downloader: error count now/i.test(msg)) {
      out.event = 'cache-downloader-error';
      return out;
    }
    return out;
  }

  // fallback
  return out;
}

function processNewLogLines(lines) {
  const newParsed = [];
  for (const l of lines) {
    const p = parseLogLine(l);
    if (!p) continue;
    parsedLogs.push(p);
    if (parsedLogs.length > MAX_PARSED_LOGS) parsedLogs.shift();
    newParsed.push(p);
    // metrics
    if (p.metrics && p.metrics.totalSizeBytes != null) {
      cacheSizeHistoryFromLogs.push({ time: p.time, sizeBytes: p.metrics.totalSizeBytes });
      if (cacheSizeHistoryFromLogs.length > CACHE_HISTORY_MAX) cacheSizeHistoryFromLogs.shift();
    }
  }
  return newParsed;
}

function pollLogs() {
  try {
    if (!fs.existsSync(LOG_FILE)) return;
    const text = fs.readFileSync(LOG_FILE, 'utf8');
    const lines = text.split(/\r?\n/).filter(Boolean);
    let slice = [];
    if (lastLogLineCount === 0) {
      slice = lines.slice(-200);
    } else if (lines.length > lastLogLineCount) {
      slice = lines.slice(lastLogLineCount);
    }
    lastLogLineCount = lines.length;
    if (slice.length === 0) return;
    const parsed = processNewLogLines(slice);
    // broadcast each parsed
    for (const p of parsed) broadcast('log', p);
    if (parsed.length) broadcast('logMetrics', { cacheHistory: cacheSizeHistoryFromLogs.slice(-CACHE_HISTORY_MAX) });
  } catch (e) {
    watchdogLog('pollLogs error: ' + e.message);
  }
}

// initial poll will be started after WebSocket server initialization

app.get('/api/logs/structured', (req, res) => {
  try {
    // return last parsed logs and metrics
    res.json({ logs: parsedLogs.slice(-500), cacheHistory: cacheSizeHistoryFromLogs.slice(-CACHE_HISTORY_MAX) });
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

const AUTH_USER = process.env.AUTH_USER || null;
const AUTH_PASS = process.env.AUTH_PASS || null;

app.use(express.json());

// Optional basic-auth if env vars set (protects API and static files)
app.use((req, res, next) => {
  if (!AUTH_USER) return next();
  const auth = req.headers.authorization;
  if (!auth) {
    res.setHeader('WWW-Authenticate', 'Basic realm="rclone-dashboard"');
    return res.status(401).send('Authentication required');
  }
  const m = auth.match(/^Basic (.+)$/);
  if (!m) return res.status(400).send('Bad Authorization header');
  const creds = Buffer.from(m[1], 'base64').toString();
  const [user, pass] = creds.split(':');
  if (user === AUTH_USER && pass === AUTH_PASS) return next();
  res.setHeader('WWW-Authenticate', 'Basic realm="rclone-dashboard"');
  return res.status(401).send('Authentication required');
});

app.use(express.static("public"));

async function rc(endpoint, body = {}) {
  const res = await axios.post(`${RC_URL}${endpoint}`, body);
  return res.data;
}

function run(cmd) {
  return new Promise((resolve) => {
    exec(cmd, (err, stdout, stderr) => {
      resolve({
        ok: !err,
        stdout,
        stderr
      });
    });
  });
}

function watchdogLog(msg) {
  const line = `${new Date().toISOString()} ${msg}\n`;
  try { fs.appendFileSync(WATCHDOG_LOG_FILE, line); } catch (e) { console.error('watchdog log error', e.message); }
  console.log('[watchdog]', msg);
}

app.get("/api/health", async (req, res) => {
  try {
    const version = await rc("/core/version");

    const proc = await run("tasklist | findstr rclone");
    const mount = await run("dir X:\\");

    res.json({
      rc: true,
      process: proc.ok,
      mount: mount.ok,
      version
    });
  } catch (e) {
    res.json({
      rc: false,
      error: e.message
    });
  }
});

app.get("/api/stats", async (req, res) => {
  try {
    const stats = await rc("/core/stats");
    res.json(stats);
  } catch (e) {
    res.status(500).json({
      error: e.message
    });
  }
});

app.get("/api/cache", async (req, res) => {
  try {
    const cache = await rc("/vfs/stats");
    res.json(cache);
  } catch (e) {
    res.status(500).json({
      error: e.message
    });
  }
});

app.get("/api/latest", async (req, res) => {
  try {
    const remote = req.query.remote || "movies";

    const resp = await rc("/operations/list", {
      fs: "zclone:",
      remote
    });

    let files = resp.list || [];

    files = files
      .sort((a, b) => {
        return new Date(b.ModTime) - new Date(a.ModTime);
      })
      .slice(0, 20);

    res.json(files);
  } catch (e) {
    res.status(500).json({
      error: e.message
    });
  }
});

app.get("/api/logs", async (req, res) => {
  try {
    const text = fs.readFileSync(LOG_FILE, "utf8");

    const lines = text
      .split("\n")
      .slice(-100);

    res.json(lines);
  } catch (e) {
    res.status(500).json({
      error: e.message
    });
  }
});

app.post("/api/restart", async (req, res) => {
  try {
    const result = await doRestart('manual');
    res.json(result);
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

async function doRestart(reason = 'watchdog') {
  const result = { reason, time: new Date().toISOString(), steps: [] };
  lastRestartAt = Date.now();
  try {
    const kill = await run("taskkill /F /IM rclone.exe");
    result.steps.push({ cmd: 'taskkill', ok: kill.ok, stdout: kill.stdout, stderr: kill.stderr });

    const net = await run("net use X: /delete /y");
    result.steps.push({ cmd: 'net use delete', ok: net.ok, stdout: net.stdout, stderr: net.stderr });

    const mount = await run("mountvol X: /D");
    result.steps.push({ cmd: 'mountvol /D', ok: mount.ok, stdout: mount.stdout, stderr: mount.stderr });

    try {
      exec(`start "" "I:\\3D Objects\\Old\\rclone.bat"`);
      result.steps.push({ cmd: 'start rclone.bat', ok: true });
    } catch (e) {
      result.steps.push({ cmd: 'start rclone.bat', ok: false, error: e.message });
    }

    watchdogLog('Performed restart: ' + JSON.stringify(result));
    return result;
  } catch (e) {
    watchdogLog('Restart error: ' + e.message);
    result.error = e.message;
    return result;
  }
}

app.get('/api/watchdog', (req, res) => {
  res.json({ enabled: !!watchdogEnabled, lastRestartAt: lastRestartAt ? new Date(lastRestartAt).toISOString() : null });
});

app.post('/api/watchdog/enable', (req, res) => {
  watchdogEnabled = true;
  watchdogLog('Watchdog enabled via API');
  res.json({ ok: true });
});

app.post('/api/watchdog/disable', (req, res) => {
  watchdogEnabled = false;
  watchdogLog('Watchdog disabled via API');
  res.json({ ok: true });
});

async function checkAndRecover() {
  try {
    // detect system resume from sleep (long gap between ticks)
    if (!watchdogEnabled) return;
    const now = Date.now();
    const proc = await run("tasklist | findstr rclone").catch(()=>({ok:false}));
    const mount = await run("dir X:\\").catch(()=>({ok:false}));
    const procOk = proc && proc.ok;
    const mountOk = mount && mount.ok;

    const SLEEP_THRESHOLD = WATCHDOG_INTERVAL_MS * 3;
    if (typeof lastCheckTimestamp !== 'undefined' && (now - lastCheckTimestamp) > SLEEP_THRESHOLD) {
      watchdogLog('Detected resume from sleep/hibernation');
      // on resume, if either process or mount is down, try recovery immediately
      if (!procOk || !mountOk) {
        watchdogLog(`On resume detected issue (process:${procOk}, mount:${mountOk}), attempting restart`);
        await doRestart('wake-recovery');
        lastCheckTimestamp = now;
        return;
      }
    }

    if (!procOk || !mountOk) {
      if (lastRestartAt && (now - lastRestartAt) < WATCHDOG_MIN_RESTART_INTERVAL_MS) {
        watchdogLog('Skip restart: cooling down');
        lastCheckTimestamp = now;
        return;
      }
      watchdogLog(`Issue detected (process:${procOk}, mount:${mountOk}), attempting restart`);
      await doRestart('watchdog');
    }
    lastCheckTimestamp = now;
  } catch (e) {
    watchdogLog('checkAndRecover error: ' + e.message);
  }
}

setInterval(checkAndRecover, WATCHDOG_INTERVAL_MS);

// WebSocket server for live updates
// declare wss early so functions can reference it before initialization
let wss = null;
const server = http.createServer(app);
// initialize WebSocket server after HTTP server
// assign to outer `wss` variable
// (avoids TDZ / uninitialized access from async polls)
// wss will be set below
// create WebSocket server and assign to outer variable
wss = new WebSocket.Server({ server });
// start log polling now that WebSocket server is ready
pollLogs();
setInterval(pollLogs, LOG_POLL_INTERVAL_MS);

function broadcast(type, payload) {
  const msg = JSON.stringify({ type, payload });
  if (!wss || !wss.clients) return; // not ready yet
  wss.clients.forEach((c) => {
    if (c.readyState === WebSocket.OPEN) c.send(msg);
  });
}

function flattenNumeric(obj, prefix = '') {
  let out = {};
  if (!obj || typeof obj !== 'object') return out;
  for (const k of Object.keys(obj)) {
    const v = obj[k];
    const key = prefix ? `${prefix}.${k}` : k;
    if (typeof v === 'number') out[key] = v;
    else if (typeof v === 'object') Object.assign(out, flattenNumeric(v, key));
  }
  return out;
}

async function collectStatsOnce() {
  try {
    const stats = await rc('/core/stats');
    const numeric = flattenNumeric(stats);
    const keys = Object.keys(numeric);
    if (keys.length === 0) return;
    // prefer keys containing 'byte'
    let pick = keys.find(k => k.toLowerCase().includes('byte')) || keys.reduce((a,b) => numeric[a] > numeric[b] ? a : b);
    const value = numeric[pick] || 0;
    if (lastStatsNumeric != null && lastStatsKey === pick) {
      const delta = Math.max(0, value - lastStatsNumeric);
      const bps = delta / (WATCHDOG_INTERVAL_MS / 1000);
      const sample = { time: new Date().toISOString(), bps };
      bandwidthHistory.push(sample);
      if (bandwidthHistory.length > BANDWIDTH_MAX_SAMPLES) bandwidthHistory.shift();
      broadcast('bandwidth', { sample, history: bandwidthHistory });
    }
    lastStatsNumeric = value;
    lastStatsKey = pick;
  } catch (e) {
    watchdogLog('collectStatsOnce error: ' + e.message);
  }
}

setInterval(collectStatsOnce, WATCHDOG_INTERVAL_MS);

app.get('/api/bandwidth', (req, res) => {
  res.json(bandwidthHistory);
});

app.get('/api/browse', async (req, res) => {
  try {
    const remote = req.query.remote || 'movies';
    const path = req.query.path || '';
    const remotePath = path ? `${remote}/${path}` : remote;
    const resp = await rc('/operations/list', { fs: 'zclone:', remote: remotePath });
    const list = resp.list || [];
    res.json(list);
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

server.listen(PORT, () => {
  console.log(`Dashboard running on http://localhost:${PORT}`);
});