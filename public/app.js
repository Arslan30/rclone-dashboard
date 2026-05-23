"use strict";

// Centralized app state
const state = {
  health: {},
  stats: {},
  latest: [],
  structuredLogs: [],
  cacheHistory: [],
  bandwidthHistory: [],
  browser: { remote: 'movies', path: '' },
  paused: false,
};

// ------------------ Helpers ------------------
function humanFileSize(bytes) {
  if (bytes === 0) return '0 B';
  if (!bytes && bytes !== 0) return '-';
  const thresh = 1024;
  if (Math.abs(bytes) < thresh) return bytes + ' B';
  const units = ['KB','MB','GB','TB','PB'];
  let u = -1;
  do { bytes /= thresh; ++u; } while (Math.abs(bytes) >= thresh && u < units.length - 1);
  return bytes.toFixed(1) + ' ' + units[u];
}

function formatDuration(ms) {
  if (!ms && ms !== 0) return '-';
  // if value seems like seconds, convert to ms
  if (ms < 10000) ms = ms * 1000;
  const s = Math.floor(ms / 1000);
  if (s < 60) return `${s}s`;
  const m = Math.floor(s / 60);
  if (m < 60) return `${m}m`;
  const h = Math.floor(m / 60);
  if (h < 24) return `${h}h`;
  const d = Math.floor(h / 24);
  return `${d}d`;
}

function formatRelativeTime(ts) {
  if (!ts) return '';
  const t = (typeof ts === 'number') ? ts : Date.parse(ts);
  if (isNaN(t)) return '';
  const diff = Date.now() - t;
  if (diff < 5000) return 'just now';
  const s = Math.floor(diff / 1000);
  if (s < 60) return `${s}s ago`;
  const m = Math.floor(s / 60);
  if (m < 60) return `${m}m ago`;
  const h = Math.floor(m / 60);
  if (h < 24) return `${h}h ago`;
  const d = Math.floor(h / 24);
  return `${d}d ago`;
}

function cleanFilename(path) {
  if (!path) return '';
  const parts = path.split(/[\\/]/);
  return parts[parts.length-1];
}

async function fetchJson(endpoint) {
  const res = await fetch(endpoint);
  if (!res.ok) throw new Error(await res.text());
  return res.json();
}

function tryGet(obj, keys) {
  if (!obj) return undefined;
  for (const k of keys) if (obj[k] !== undefined) return obj[k];
  return undefined;
}

// ------------------ Rendering ------------------
function renderKPIs() {
  const rcloneEl = document.getElementById('kpi-rclone');
  const apiEl = document.getElementById('kpi-api');
  const mountEl = document.getElementById('kpi-mount');
  const transfersEl = document.getElementById('kpi-transfers');
  const cacheEl = document.getElementById('kpi-cache');
  const errorsEl = document.getElementById('kpi-errors');

  const h = state.health || {};
  const s = state.stats || {};

  const rcloneRunning = !!h.process;
  const apiOk = !!h.rc;
  const mountOk = !!h.mount;

  function setKpi(id, val, color) {
    const el = document.getElementById(id)?.querySelector('.kpi-value');
    if (!el) return;
    const str = (val === undefined || val === null) ? '-' : String(val);
    if (el.dataset.val !== str) {
      el.textContent = str;
      el.dataset.val = str;
      el.classList.add('pop');
      setTimeout(()=>el.classList.remove('pop'), 260);
    }
    if (color) el.style.color = color;
  }

  setKpi('kpi-rclone', rcloneRunning ? 'Online' : 'Offline', rcloneRunning ? 'var(--success)' : 'var(--danger)');
  setKpi('kpi-api', apiOk ? 'Connected' : 'Disconnected', apiOk ? 'var(--success)' : 'var(--danger)');
  setKpi('kpi-mount', mountOk ? 'Mounted' : 'No mount', mountOk ? 'var(--success)' : 'var(--muted)');

  const active = tryGet(s, ['Transfers','transfers','transfersActive','ActiveTransfers']) || 0;
  const queued = tryGet(s, ['Queued','queued','transfersQueued']) || 0;
  setKpi('kpi-transfers', `${active} / ${queued}`);

  const lastCache = state.cacheHistory && state.cacheHistory.length ? state.cacheHistory[state.cacheHistory.length-1] : null;
  setKpi('kpi-cache', lastCache ? humanFileSize(lastCache.totalSizeBytes || 0) : '-');

  const errorCount = (state.structuredLogs || []).filter(l => (l.level||'').toUpperCase() === 'ERROR').length;
  setKpi('kpi-errors', errorCount, errorCount ? 'var(--danger)' : 'var(--muted)');

  // Additional KPIs (best-effort, use available stats)
  const transferred = tryGet(s, ['TransferredToday','transferredToday','Transferred','transferred']) || tryGet(s, ['TransferredBytes','transferredBytes']);
  setKpi('kpi-transferred', transferred ? humanFileSize(transferred) : '-');
  const runtime = tryGet(s, ['Uptime','uptime','Runtime','runtime']);
  setKpi('kpi-runtime', runtime ? formatDuration(runtime) : '-');
  const retries = tryGet(s, ['Retries','retries']) || 0;
  setKpi('kpi-retries', retries);
  const filesCached = lastCache && lastCache.count ? lastCache.count : (state.cacheHistory ? state.cacheHistory.length : '-');
  setKpi('kpi-filescached', filesCached);
}

function makeActivityItem(group) {
  const div = document.createElement('div');
  div.className = 'activity-item';
  const dot = document.createElement('div');
  dot.className = 'activity-dot';
  if (group.level === 'ERROR') dot.style.background = 'var(--danger)';
  else if (group.level === 'NOTICE') dot.style.background = 'var(--accent)';
  else dot.style.background = 'var(--success)';
  const body = document.createElement('div');
  body.className = 'activity-body';
  const title = document.createElement('div'); title.className = 'activity-title';
  title.textContent = `${group.title} ${group.count>1?`(${group.count} times)`:''}`;
  const meta = document.createElement('div'); meta.className = 'activity-meta';
  meta.textContent = `${group.file?cleanFilename(group.file)+' · ':''}${formatRelativeTime(group.last)}`;
  body.appendChild(title); body.appendChild(meta);
  const badge = document.createElement('div'); badge.className = 'badge'; badge.textContent = group.level || '';
  div.appendChild(dot); div.appendChild(body); div.appendChild(badge);

  // open modal with details (virtualization plays nicer with modal)
  div.addEventListener('click', () => {
    const pre = document.getElementById('activityDetailPre');
    if (!pre) return;
    pre.textContent = group.examples.map(e=>`[${new Date(e.time).toLocaleString()}] ${e.message||e.text||''}\n`).join('\n');
    const modal = document.getElementById('activityModal');
    if (modal) modal.classList.add('open');
  });

  return div;
}

function groupLogs(logs) {
  const map = new Map();
  for (let i = Math.max(0, logs.length-2000); i < logs.length; i++) {
    const e = logs[i];
    const key = `${(e.level||'').toUpperCase()}|${(e.file||'') }|${(e.message||e.text||'').slice(0,120)}`;
    const ent = map.get(key) || { count:0, last:0, level:(e.level||'').toUpperCase(), file:e.file, title: (e.event||e.message||e.text||'').slice(0,80), examples:[] };
    ent.count++;
    ent.last = Math.max(ent.last, e.time ? Date.parse(e.time) : Date.now());
    if (ent.examples.length < 5) ent.examples.unshift(e);
    map.set(key, ent);
  }
  const arr = Array.from(map.values()).sort((a,b)=>b.last - a.last);
  return arr;
}

// Virtualized activity feed
const V_ITEM_HEIGHT = 76; // px
function renderActivityFeed() {
  const container = document.getElementById('activityFeed');
  if (!container) return;
  const logs = state.structuredLogs || [];
  const levelFilter = document.getElementById('feedLevelFilter')?.value || 'all';
  const search = document.getElementById('feedSearch')?.value?.toLowerCase() || '';
  const filtered = logs.filter(l=>{
    if (levelFilter !== 'all' && (l.level||'').toUpperCase() !== levelFilter) return false;
    if (!search) return true;
    return ((l.message||l.text||'') + ' ' + (l.file||'')).toLowerCase().includes(search);
  });
  const groups = groupLogs(filtered);
  state.activityGroups = groups;

  // initialize virtual viewport if not present
  if (!container._virtual) {
    container.innerHTML = '';
    const viewport = document.createElement('div'); viewport.className = 'activity-viewport';
    const top = document.createElement('div'); top.className = 'activity-spacer top';
    const items = document.createElement('div'); items.className = 'activity-items';
    const bottom = document.createElement('div'); bottom.className = 'activity-spacer bottom';
    viewport.appendChild(top); viewport.appendChild(items); viewport.appendChild(bottom);
    container.appendChild(viewport);
    container._virtual = { viewport, top, items, bottom, itemHeight: V_ITEM_HEIGHT };
    container.addEventListener('scroll', () => renderVisibleActivityItems(container));
  }

  // render visible slice
  renderVisibleActivityItems(container);
}

function renderVisibleActivityItems(container) {
  const v = container._virtual;
  if (!v) return;
  const groups = state.activityGroups || [];
  const total = groups.length;
  const scrollTop = container.scrollTop;
  const height = container.clientHeight || 360;
  const start = Math.max(0, Math.floor(scrollTop / v.itemHeight) - 5);
  const end = Math.min(total, Math.ceil((scrollTop + height) / v.itemHeight) + 5);
  // top/bottom spacer heights
  v.top.style.height = (start * v.itemHeight) + 'px';
  v.bottom.style.height = ((total - end) * v.itemHeight) + 'px';
  // render items
  v.items.innerHTML = '';
  for (let i = start; i < end; i++) {
    const g = groups[i];
    const el = makeActivityItem({ title:g.title, count:g.count, last:g.last, level:g.level, file:g.file, examples:g.examples });
    v.items.appendChild(el);
  }
}

function renderBrowser(list) {
  const container = document.getElementById('browserList');
  container.innerHTML = '';
  const table = document.createElement('table');
  const thead = document.createElement('thead');
  const headerRow = document.createElement('tr');
  ['Name','Type','Size','ModTime'].forEach(h=>{ const th=document.createElement('th'); th.textContent=h; headerRow.appendChild(th); });
  thead.appendChild(headerRow); table.appendChild(thead);
  const tbody = document.createElement('tbody');
  (list||[]).forEach(item=>{
    const tr = document.createElement('tr');
    const nameTd = document.createElement('td'); nameTd.textContent = item.Name || item.name || '';
    if (item.IsDir) nameTd.className = 'clickable';
    if (item.IsDir) nameTd.addEventListener('click', ()=>{ browse(state.browser.remote, state.browser.path ? `${state.browser.path}/${item.Name}` : item.Name); });
    else nameTd.addEventListener('click', ()=>{ showToast('File: '+(item.Path||item.path||item.Name)); });
    const typeTd = document.createElement('td'); typeTd.textContent = item.IsDir ? 'Folder' : 'File';
    const sizeTd = document.createElement('td'); sizeTd.textContent = item.IsDir ? '' : humanFileSize(item.Size||item.size||0);
    const modTd = document.createElement('td'); modTd.textContent = item.ModTime ? new Date(item.ModTime).toLocaleString() : '';
    tr.appendChild(nameTd); tr.appendChild(typeTd); tr.appendChild(sizeTd); tr.appendChild(modTd);
    tbody.appendChild(tr);
  });
  table.appendChild(tbody); container.appendChild(table);
}

function renderLatest(files) {
  const container = document.getElementById('latest');
  container.innerHTML = '';
  if (!files || files.length === 0) { container.textContent = 'No recent files'; return; }
  const table = document.createElement('table');
  const thead = document.createElement('thead'); const headerRow = document.createElement('tr'); ['Name','Size','Updated'].forEach(h=>{ const th=document.createElement('th'); th.textContent=h; headerRow.appendChild(th); }); thead.appendChild(headerRow); table.appendChild(thead);
  const tbody = document.createElement('tbody');
  files.forEach(f=>{
    const tr = document.createElement('tr');
    const name = document.createElement('td'); name.textContent = f.Name || f.name || '';
    const size = document.createElement('td'); size.textContent = humanFileSize(f.Size||f.size||0);
    const mod = document.createElement('td'); mod.textContent = f.ModTime ? new Date(f.ModTime).toLocaleString() : '';
    tr.appendChild(name); tr.appendChild(size); tr.appendChild(mod); tbody.appendChild(tr);
  });
  table.appendChild(tbody); container.appendChild(table);
}

// ------------------ Charts ------------------
let bandwidthChart=null, cacheChart=null, errorChart=null;
function initCharts() {
  try {
    const bctx = document.getElementById('bandwidthChart').getContext('2d');
    bandwidthChart = new Chart(bctx, { type:'line', data:{labels:[],datasets:[{label:'Bytes/s',data:[],borderColor:'var(--accent)',backgroundColor:'rgba(66,165,245,0.12)',tension:0.2}]}, options:{animation:false,scales:{x:{display:false},y:{beginAtZero:true}}}});
  } catch(e){console.warn('bandwidth chart init',e)}
  try {
    const cctx = document.getElementById('logCacheChart').getContext('2d');
    cacheChart = new Chart(cctx, { type:'line', data:{labels:[],datasets:[{label:'Cache MB',data:[],borderColor:'var(--accent)',backgroundColor:'rgba(66,165,245,0.12)',tension:0.2}]}, options:{animation:false,scales:{x:{display:false},y:{beginAtZero:true}}}});
  } catch(e){}
  try {
    const ectx = document.getElementById('logErrorChart').getContext('2d');
    errorChart = new Chart(ectx, { type:'bar', data:{labels:[],datasets:[{label:'Count',data:[],backgroundColor:'var(--danger)'}]}, options:{animation:false,indexAxis:'y',scales:{x:{beginAtZero:true}}}});
  } catch(e){}
}

function updateBandwidthChart(history){ if(!bandwidthChart) return; const labels = (history||[]).map(s=>new Date(s.time).toLocaleTimeString()); const data=(history||[]).map(s=>Math.round(s.bps||0)); bandwidthChart.data.labels=labels; bandwidthChart.data.datasets[0].data=data; bandwidthChart.update(); }

function updateCacheChart(history){ if(!cacheChart) return; const labels=(history||[]).map(s=>new Date(s.time).toLocaleTimeString()); const data=(history||[]).map(s=>Math.round((s.totalSizeBytes||0)/1024/1024)); cacheChart.data.labels=labels; cacheChart.data.datasets[0].data=data; cacheChart.update(); }

function updateErrorChart(logs){ if(!errorChart) return; const counts={}; (logs||[]).forEach(l=>{ const k=(l.event||l.message||l.text||'').split('\n')[0].slice(0,60); counts[k]=(counts[k]||0)+1; }); const entries=Object.entries(counts).sort((a,b)=>b[1]-a[1]).slice(0,20); errorChart.data.labels=entries.map(e=>e[0]); errorChart.data.datasets[0].data=entries.map(e=>e[1]); errorChart.update(); }

// ------------------ WebSocket ------------------
function connectWS(){
  try{
    const proto = (location.protocol==='https:')?'wss:':'ws:';
    const ws = new WebSocket(proto+'//'+location.host);
    ws.addEventListener('message', ev=>{
      try{
        const msg = JSON.parse(ev.data);
        if(msg.type==='bandwidth'){
          state.bandwidthHistory = msg.payload.history||[];
          scheduleUI();
        } else if(msg.type==='log' && msg.payload){
          state.structuredLogs.push(msg.payload);
          if(state.structuredLogs.length>20000) state.structuredLogs.shift();
          scheduleUI();
        } else if(msg.type==='logMetrics' && msg.payload){
          state.cacheHistory = msg.payload.cacheHistory||[];
          scheduleUI();
        }
      }catch(err){console.error('ws parse',err)}
    });
    ws.addEventListener('close', ()=>{ setTimeout(connectWS,3000); showToast('WebSocket closed, reconnecting...'); });
    ws.addEventListener('open', ()=>{ showToast('WebSocket connected'); });
  }catch(e){console.warn('WebSocket not available',e.message)}
}

// ------------------ UI Helpers & Events ------------------
let scheduled=false;
function scheduleUI(){ if(state.paused) return; if(scheduled) return scheduled=true; requestAnimationFrame(()=>{ scheduled=false; renderAll(); }); }

function renderAll(){ renderKPIs(); renderActivityFeed(); renderLatest(state.latest); renderBrowserPlaceholder(); renderBrowserListIfVisible(); updateBandwidthChart(state.bandwidthHistory); updateCacheChart(state.cacheHistory); updateErrorChart(state.structuredLogs); renderDiagnosticsStructured(); }

function renderBrowserPlaceholder(){ const bc = document.getElementById('browserBreadcrumbs'); bc.textContent = state.browser.path ? '/'+state.browser.path : '/'; }

function renderBrowserListIfVisible(){ // fetch and render
  fetchJson('/api/browse?remote='+encodeURIComponent(state.browser.remote)+'&path='+encodeURIComponent(state.browser.path||'')).then(list=>renderBrowser(list)).catch(err=>{ document.getElementById('browserList').textContent = err.message; });
}

function renderDiagnosticsStructured(){ const el = document.getElementById('logsStructured'); if(!el) return; // reuse earlier structured rendering but keep compact
  const filtered = state.structuredLogs.slice(-500).reverse(); const table = document.createElement('table'); const thead=document.createElement('thead'); const hr=document.createElement('tr'); ['Time','Level','Component','Message'].forEach(h=>{ const th=document.createElement('th'); th.textContent=h; hr.appendChild(th); }); thead.appendChild(hr); table.appendChild(thead); const tbody=document.createElement('tbody'); filtered.forEach(e=>{ const tr=document.createElement('tr'); tr.className='level-'+((e.level||'').toUpperCase()); const t1=document.createElement('td'); t1.textContent = e.time ? new Date(e.time).toLocaleString() : ''; const t2=document.createElement('td'); t2.textContent = (e.level||''); const t3=document.createElement('td'); t3.textContent = e.file||e.component||''; const t4=document.createElement('td'); t4.textContent = (e.message||e.text||'').slice(0,200); tr.appendChild(t1); tr.appendChild(t2); tr.appendChild(t3); tr.appendChild(t4); tbody.appendChild(tr); }); table.appendChild(tbody); el.innerHTML=''; el.appendChild(table); }

// ------------------ Actions ------------------
async function loadInitial(){
  try{ state.health = await fetchJson('/api/health'); }catch(e){}
  try{ state.stats = await fetchJson('/api/stats'); }catch(e){}
  try{ state.latest = await fetchJson('/api/latest?remote='+encodeURIComponent(state.browser.remote)); }catch(e){}
  try{ const structured = await fetchJson('/api/logs/structured'); state.structuredLogs = structured.logs||[]; state.cacheHistory = structured.cacheHistory||[]; }catch(e){}
  try{ const cache = await fetchJson('/api/cache'); /* keep for completeness */ }catch(e){}
  scheduleUI();
}

async function restart(){ await fetch('/api/restart',{method:'POST'}); showToast('Restart requested'); }

function showToast(msg, timeout=3000){ const wrap=document.getElementById('toast-wrap'); if(!wrap) return; const t=document.createElement('div'); t.className='toast'; t.textContent=msg; wrap.appendChild(t); setTimeout(()=>t.remove(), timeout); }

// Browse functions
async function browse(remote, path){ state.browser.remote = remote || state.browser.remote; state.browser.path = path || ''; renderBrowserPlaceholder(); renderBrowserListIfVisible(); }

document.getElementById('browserUp').addEventListener('click', ()=>{ if(!state.browser.path) return; const parts = state.browser.path.split('/'); parts.pop(); browse(state.browser.remote, parts.join('/')); });
document.getElementById('browserRemote').addEventListener('change', (e)=>{ browse(e.target.value, ''); });

document.getElementById('tab-movies').addEventListener('click', ()=>{ document.getElementById('tab-movies').classList.add('active'); document.getElementById('tab-shows').classList.remove('active'); browse('movies',''); });
document.getElementById('tab-shows').addEventListener('click', ()=>{ document.getElementById('tab-shows').classList.add('active'); document.getElementById('tab-movies').classList.remove('active'); browse('shows',''); });

document.getElementById('feedSearch').addEventListener('input', ()=>{ renderActivityFeed(); });
document.getElementById('feedLevelFilter').addEventListener('change', ()=>{ renderActivityFeed(); });

document.getElementById('pauseRefresh').addEventListener('click', ()=>{ state.paused = !state.paused; document.getElementById('pauseRefresh').textContent = state.paused ? 'Resume' : 'Pause'; showToast(state.paused ? 'Auto-refresh paused' : 'Auto-refresh resumed'); if(!state.paused) scheduleUI(); });

document.getElementById('toggleDiagnostics').addEventListener('click', ()=>{ const d=document.getElementById('diagnostics'); d.classList.toggle('open'); document.getElementById('toggleDiagnostics').textContent = d.classList.contains('open') ? 'Hide' : 'Show'; });

// initial setup
initCharts(); connectWS(); loadInitial();

// periodic refresh of light data
setInterval(()=>{ if(!state.paused) loadInitial(); }, 15000);

// Modal handlers for activity details
;(function(){
  const modal = document.getElementById('activityModal');
  if (!modal) return;
  const closeBtn = modal.querySelector('.close');
  const backdrop = modal.querySelector('.modal-backdrop');
  if (closeBtn) closeBtn.addEventListener('click', ()=>modal.classList.remove('open'));
  if (backdrop) backdrop.addEventListener('click', ()=>modal.classList.remove('open'));
})();

// Theme selector: apply and persist theme
;(function(){
  const select = document.getElementById('themeSelect');
  const themes = ['dark','light','dim','high-contrast'];
  function applyTheme(name){
    themes.forEach(t=>document.body.classList.remove('theme-'+t));
    if (!name) name = 'dark';
    document.body.classList.add('theme-'+name);
    localStorage.setItem('rclone_theme', name);
  }
  const saved = localStorage.getItem('rclone_theme') || 'dark';
  applyTheme(saved);
  if (select) {
    select.value = saved;
    select.addEventListener('change', (e)=>{ applyTheme(e.target.value); showToast('Theme: '+e.target.value); });
  }
})();

// KPI settings persistence and handlers
;(function(){
  const cfgBtn = document.getElementById('kpiConfig');
  const panel = document.getElementById('kpiSettings');
  if (!cfgBtn || !panel) return;
  cfgBtn.addEventListener('click', ()=>panel.classList.toggle('hidden'));
  document.getElementById('kpiClose')?.addEventListener('click', ()=>panel.classList.add('hidden'));

  function load() {
    let obj = {};
    try { obj = JSON.parse(localStorage.getItem('rclone_kpis') || '{}'); } catch(e){}
    panel.querySelectorAll('input[data-kpi]').forEach(inp => {
      const id = inp.dataset.kpi;
      const show = (obj[id] === undefined) ? true : !!obj[id];
      inp.checked = show;
      const el = document.getElementById(id);
      if (el) el.style.display = show ? '' : 'none';
      inp.addEventListener('change', ()=>{
        obj[id] = inp.checked;
        localStorage.setItem('rclone_kpis', JSON.stringify(obj));
        if (el) el.style.display = inp.checked ? '' : 'none';
      });
    });
  }
  load();
})();
