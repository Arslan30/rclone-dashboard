let currentLatestRemote = "movies";
let logsCache = [];

function humanFileSize(bytes) {
  if (!bytes && bytes !== 0) return "";
  const thresh = 1024;
  if (Math.abs(bytes) < thresh) return bytes + ' B';
  const units = ['KB','MB','GB','TB','PB','EB','ZB','YB'];
  let u = -1;
  do {
    bytes /= thresh;
    ++u;
  } while (Math.abs(bytes) >= thresh && u < units.length - 1);
  return bytes.toFixed(1) + ' ' + units[u];
}

async function fetchJson(endpoint) {
  const res = await fetch(endpoint);
  if (!res.ok) throw new Error(await res.text());
  return res.json();
}

function renderKeyValue(containerId, obj) {
  const container = document.getElementById(containerId);
  container.innerHTML = '';
  const table = document.createElement('table');
  for (const key of Object.keys(obj)) {
    const tr = document.createElement('tr');
    const tdKey = document.createElement('td');
    tdKey.textContent = key;
    const tdVal = document.createElement('td');
    let val = obj[key];
    if (typeof val === 'object') val = JSON.stringify(val);
    tdVal.textContent = val;
    tr.appendChild(tdKey);
    tr.appendChild(tdVal);
    table.appendChild(tr);
  }
  container.appendChild(table);
}

function renderHealth(data) {
  const container = document.getElementById('health');
  container.innerHTML = '';
  const table = document.createElement('table');

  const addRow = (k, v) => {
    const tr = document.createElement('tr');
    const tdK = document.createElement('td');
    tdK.textContent = k;
    const tdV = document.createElement('td');
    if (typeof v === 'boolean') {
      const dot = document.createElement('span');
      dot.className = 'status-dot ' + (v ? 'green' : 'red');
      tdV.appendChild(dot);
      tdV.appendChild(document.createTextNode(v ? ' Online' : ' Offline'));
    } else if (typeof v === 'object') {
      tdV.textContent = JSON.stringify(v);
    } else {
      tdV.textContent = v;
    }
    tr.appendChild(tdK);
    tr.appendChild(tdV);
    table.appendChild(tr);
  };

  addRow('rclone API', !!data.rc);
  addRow('rclone process', !!data.process);
  addRow('mount', !!data.mount);
  addRow('version', data.version || '');

  container.appendChild(table);
}

function renderLatest(files) {
  const container = document.getElementById('latest');
  container.innerHTML = '';
  if (!Array.isArray(files) || files.length === 0) {
    container.textContent = '(no files)';
    return;
  }

  const table = document.createElement('table');
  const thead = document.createElement('thead');
  const headerRow = document.createElement('tr');
  ['Name','Path','Size','ModTime'].forEach(h => {
    const th = document.createElement('th');
    th.textContent = h;
    headerRow.appendChild(th);
  });
  thead.appendChild(headerRow);
  table.appendChild(thead);

  const tbody = document.createElement('tbody');
  files.forEach(f => {
    const tr = document.createElement('tr');
    const name = document.createElement('td');
    name.textContent = f.Name || f.name || '';
    const path = document.createElement('td');
    path.textContent = f.Path || f.path || '';
    const size = document.createElement('td');
    size.textContent = humanFileSize(f.Size || f.size || 0);
    const mod = document.createElement('td');
    mod.textContent = f.ModTime ? new Date(f.ModTime).toLocaleString() : '';

    tr.appendChild(name);
    tr.appendChild(path);
    tr.appendChild(size);
    tr.appendChild(mod);
    tbody.appendChild(tr);
  });

  table.appendChild(tbody);
  container.appendChild(table);
}

function renderLogs(lines) {
  const container = document.getElementById('logs');
  container.innerHTML = '';
  const pre = document.createElement('pre');
  pre.textContent = lines.join('\n');
  container.appendChild(pre);
}

function filterLogs(q) {
  const term = (q || '').toLowerCase();
  if (!term) {
    renderLogs(logsCache);
    return;
  }
  const filtered = logsCache.filter(l => l.toLowerCase().includes(term));
  renderLogs(filtered);
}

async function loadHealth() {
  try {
    const data = await fetchJson('/api/health');
    renderHealth(data);
  } catch (e) {
    document.getElementById('health').textContent = e.message;
  }
}

async function loadStats() {
  try {
    const data = await fetchJson('/api/stats');
    renderKeyValue('stats', data || {});
  } catch (e) {
    document.getElementById('stats').textContent = e.message;
  }
}

async function loadCache() {
  try {
    const data = await fetchJson('/api/cache');
    renderKeyValue('cache', data || {});
  } catch (e) {
    document.getElementById('cache').textContent = e.message;
  }
}

async function loadLatest(remote) {
  try {
    currentLatestRemote = remote || currentLatestRemote;
    const data = await fetchJson('/api/latest?remote=' + encodeURIComponent(currentLatestRemote));
    renderLatest(data || []);
  } catch (e) {
    document.getElementById('latest').textContent = e.message;
  }
}

async function loadLogs() {
  try {
    const data = await fetchJson('/api/logs');
    logsCache = Array.isArray(data) ? data : [];
    renderLogs(logsCache);
  } catch (e) {
    document.getElementById('logs').textContent = e.message;
  }
}

async function refresh() {
  await Promise.all([
    loadHealth(),
    loadStats(),
    loadCache(),
    loadLatest(currentLatestRemote),
    loadLogs()
  ]);
}

async function restart() {
  await fetch('/api/restart', { method: 'POST' });
  alert('Restart triggered');
}

// wire up UI
document.getElementById('tab-movies').addEventListener('click', () => {
  document.getElementById('tab-movies').classList.add('active');
  document.getElementById('tab-shows').classList.remove('active');
  loadLatest('movies');
});

document.getElementById('tab-shows').addEventListener('click', () => {
  document.getElementById('tab-shows').classList.add('active');
  document.getElementById('tab-movies').classList.remove('active');
  loadLatest('shows');
});

document.getElementById('logSearch').addEventListener('input', (e) => {
  filterLogs(e.target.value);
});

// initial load and polling
refresh();
setInterval(refresh, 5000);

// File browser
let currentBrowserRemote = 'movies';
let currentBrowserPath = '';

function renderBrowser(list) {
  const container = document.getElementById('browser');
  container.innerHTML = '';
  const table = document.createElement('table');
  const thead = document.createElement('thead');
  const headerRow = document.createElement('tr');
  ['Name','Type','Size','ModTime'].forEach(h => { const th = document.createElement('th'); th.textContent = h; headerRow.appendChild(th); });
  thead.appendChild(headerRow);
  table.appendChild(thead);
  const tbody = document.createElement('tbody');
  list.forEach(item => {
    const tr = document.createElement('tr');
    const nameTd = document.createElement('td');
    nameTd.textContent = item.Name || item.name || '';
    nameTd.className = item.IsDir ? 'clickable' : '';
    if (item.IsDir) {
      nameTd.addEventListener('click', () => {
        const nextPath = currentBrowserPath ? `${currentBrowserPath}/${item.Name}` : item.Name;
        browse(currentBrowserRemote, nextPath);
      });
    } else {
      nameTd.addEventListener('click', () => { alert('File: ' + (item.Path || item.path || item.Name)); });
    }

    const typeTd = document.createElement('td');
    typeTd.textContent = item.IsDir ? 'dir' : 'file';
    const sizeTd = document.createElement('td');
    sizeTd.textContent = item.IsDir ? '' : humanFileSize(item.Size || item.size || 0);
    const modTd = document.createElement('td');
    modTd.textContent = item.ModTime ? new Date(item.ModTime).toLocaleString() : '';

    tr.appendChild(nameTd);
    tr.appendChild(typeTd);
    tr.appendChild(sizeTd);
    tr.appendChild(modTd);
    tbody.appendChild(tr);
  });
  table.appendChild(tbody);
  container.appendChild(table);
}

async function browse(remote, path) {
  currentBrowserRemote = remote || currentBrowserRemote;
  currentBrowserPath = path || '';
  document.getElementById('browserPath').textContent = currentBrowserPath || '/';
  const data = await fetchJson('/api/browse?remote=' + encodeURIComponent(currentBrowserRemote) + '&path=' + encodeURIComponent(currentBrowserPath));
  renderBrowser(data || []);
}

document.getElementById('browserUp').addEventListener('click', () => {
  if (!currentBrowserPath) return;
  const parts = currentBrowserPath.split('/');
  parts.pop();
  const np = parts.join('/');
  browse(currentBrowserRemote, np);
});

document.getElementById('browserRemote').addEventListener('change', (e) => {
  browse(e.target.value, '');
});

// initial browse
browse('movies', '');

// Bandwidth chart setup
let bandwidthChart = null;
function initBandwidthChart() {
  const ctx = document.getElementById('bandwidthChart').getContext('2d');
  bandwidthChart = new Chart(ctx, {
    type: 'line',
    data: {
      labels: [],
      datasets: [{ label: 'Bytes/sec', data: [], borderColor: '#4caf50', backgroundColor: 'rgba(76,175,80,0.2)', tension: 0.2 }]
    },
    options: {
      animation: false,
      scales: { x: { display: false }, y: { beginAtZero: true } }
    }
  });
}

function updateBandwidthChart(history) {
  if (!bandwidthChart) return;
  const labels = history.map(s => new Date(s.time).toLocaleTimeString());
  const data = history.map(s => Math.round(s.bps));
  bandwidthChart.data.labels = labels;
  bandwidthChart.data.datasets[0].data = data;
  bandwidthChart.update();
}

initBandwidthChart();

// WebSocket live updates
try {
  const proto = (location.protocol === 'https:') ? 'wss:' : 'ws:';
  const ws = new WebSocket(proto + '//' + location.host);
  ws.addEventListener('message', (ev) => {
    try {
      const msg = JSON.parse(ev.data);
      if (msg.type === 'bandwidth') {
        updateBandwidthChart(msg.payload.history || []);
      }
    } catch (e) { console.error('ws msg parse', e); }
  });
} catch (e) {
  console.warn('WebSocket not available', e.message);
}