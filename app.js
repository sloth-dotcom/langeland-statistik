(function () {
  'use strict';

  // ---------- Constants ----------
  const ERHVERV_TYPES = new Set([
    'Erhvervsejendom', 'Landejendom', 'Andelsbolig', 'Projektsalg'
  ]);
  const COLORS = {
    privat: '#2563eb',
    privatSoft: 'rgba(37, 99, 235, .15)',
    erhverv: '#d97706',
    erhvervSoft: 'rgba(217, 119, 6, .18)',
    grid: 'rgba(15, 23, 42, .06)',
    text: '#5b6473',
    accent: '#0f766e',
    palette: ['#2563eb', '#d97706', '#0f766e', '#9333ea', '#db2777', '#0ea5e9', '#65a30d', '#475569', '#dc2626']
  };
  const POSTNR_BY = {
    '5900': 'Rudkøbing', '5932': 'Humble', '5935': 'Bagenkop',
    '5943': 'Strynø',    '5953': 'Tranekær'
  };
  const POSTNR_COORDS = {
    '5900': [54.9398, 10.7176], '5932': [54.8050, 10.5688],
    '5935': [54.7548, 10.6776], '5943': [54.8939, 10.5950],
    '5953': [55.0040, 10.7836]
  };

  // ---------- State ----------
  let allRows = [];
  let filteredRows = [];
  let sort = { key: 'salgsdato', dir: 'desc' };
  const charts = {};
  let map = null;
  let markerLayer = null;

  // ---------- Helpers ----------
  const fmtKr = n => {
    if (n == null || !isFinite(n)) return '–';
    if (Math.abs(n) >= 1e9) return (n / 1e9).toFixed(2).replace('.', ',') + ' mia. kr';
    if (Math.abs(n) >= 1e6) return (n / 1e6).toFixed(2).replace('.', ',') + ' mio. kr';
    if (Math.abs(n) >= 1e3) return Math.round(n / 1e3).toLocaleString('da-DK') + '.000 kr';
    return Math.round(n).toLocaleString('da-DK') + ' kr';
  };
  const fmtNum = n => (n == null || !isFinite(n)) ? '–' : Math.round(n).toLocaleString('da-DK');
  const fmtPct = n => (n == null || !isFinite(n)) ? '–' : Math.round(n) + '%';
  const fmtDate = s => {
    if (!s) return '';
    const d = new Date(s);
    return d.toLocaleDateString('da-DK', { day: '2-digit', month: 'short', year: 'numeric' });
  };
  const avg = arr => arr.length ? arr.reduce((a, b) => a + b, 0) / arr.length : 0;
  const sum = arr => arr.reduce((a, b) => a + b, 0);

  function classify(row) {
    if (!row.kategori) {
      row.kategori = ERHVERV_TYPES.has(row.type) ? 'Erhverv' : 'Privat';
    }
    return row;
  }

  // ---------- Init ----------
  function init() {
    allRows = (window.LANGELAND_DATA || []).map(classify);
    const source = window.LANGELAND_DATA_SOURCE || 'DEMO';
    updateDataBadge(source);
    populateFilters();
    bindToolbar();
    bindTableSort();
    initMap();
    render();
  }

  function updateDataBadge(source) {
    const badge = document.getElementById('data-badge');
    if (source === 'LIVE' || source === 'CSV') {
      badge.textContent = 'LIVE DATA';
      badge.classList.add('live');
    } else {
      badge.textContent = 'DEMO DATA';
      badge.classList.remove('live');
    }
  }

  function populateFilters() {
    const postnrSel = document.getElementById('f-postnr');
    const typeSel   = document.getElementById('f-type');
    const kaedeSel  = document.getElementById('f-kaede');
    const maegSel   = document.getElementById('f-maegler');

    const fill = (sel, values, labelFn = v => v) => {
      sel.querySelectorAll('option:not([value=""])').forEach(o => o.remove());
      values.forEach(v => {
        const opt = document.createElement('option');
        opt.value = v;
        opt.textContent = labelFn(v);
        sel.appendChild(opt);
      });
    };

    fill(postnrSel,
         [...new Set(allRows.map(r => r.postnr))].filter(Boolean).sort(),
         p => `${p} ${POSTNR_BY[p] || ''}`.trim());
    fill(typeSel,
         [...new Set(allRows.map(r => r.type))].filter(Boolean).sort());
    fill(kaedeSel,
         [...new Set(allRows.map(r => r.maegler_kaede))].filter(Boolean).sort());
    fill(maegSel,
         [...new Set(allRows.map(r => r.maegler_kontor))].filter(Boolean).sort());
  }

  function bindToolbar() {
    const FILTER_IDS = ['f-kategori', 'f-postnr', 'f-type', 'f-kaede', 'f-maegler'];
    FILTER_IDS.forEach(id => {
      document.getElementById(id).addEventListener('change', render);
    });
    document.getElementById('f-search').addEventListener('input', debounce(render, 150));
    document.getElementById('reset-btn').addEventListener('click', () => {
      FILTER_IDS.forEach(id => { document.getElementById(id).value = ''; });
      document.getElementById('f-search').value = '';
      render();
    });
  }

  function debounce(fn, ms) {
    let t;
    return function (...a) { clearTimeout(t); t = setTimeout(() => fn.apply(this, a), ms); };
  }

  function bindTableSort() {
    document.querySelectorAll('#tx-table thead th[data-sort]').forEach(th => {
      th.addEventListener('click', () => {
        const key = th.dataset.sort;
        if (sort.key === key) sort.dir = sort.dir === 'asc' ? 'desc' : 'asc';
        else { sort.key = key; sort.dir = ['pris','m2','m2pris','liggetid','salgsdato'].includes(key) ? 'desc' : 'asc'; }
        renderTable();
        renderSortIndicators();
      });
    });
  }

  function renderSortIndicators() {
    document.querySelectorAll('#tx-table thead th').forEach(th => {
      th.classList.remove('sorted', 'asc', 'desc');
      if (th.dataset.sort === sort.key) th.classList.add('sorted', sort.dir);
    });
  }

  // ---------- Filtering ----------
  function applyFilters() {
    const fk  = document.getElementById('f-kategori').value;
    const fp  = document.getElementById('f-postnr').value;
    const ft  = document.getElementById('f-type').value;
    const fkc = document.getElementById('f-kaede').value;
    const fm  = document.getElementById('f-maegler').value;
    const fs  = document.getElementById('f-search').value.toLowerCase().trim();

    filteredRows = allRows.filter(r => {
      if (fk && r.kategori !== fk) return false;
      if (fp && r.postnr !== fp) return false;
      if (ft && r.type !== ft) return false;
      if (fkc && r.maegler_kaede !== fkc) return false;
      if (fm && r.maegler_kontor !== fm) return false;
      if (fs) {
        const hay = `${r.adresse} ${r.by} ${r.maegler_kontor} ${r.maegler_person} ${r.maegler_kaede} ${r.type}`.toLowerCase();
        if (!hay.includes(fs)) return false;
      }
      return true;
    });
  }

  // ---------- Render ----------
  function render() {
    applyFilters();
    renderMeta();
    renderKPIs();
    renderCharts();
    renderMap();
    renderTable();
    renderSortIndicators();
  }

  function renderMeta() {
    const period = document.getElementById('meta-period');
    const count  = document.getElementById('meta-count');
    if (!allRows.length) {
      period.textContent = '–';
      count.textContent  = '0 handler';
      return;
    }
    const dates = allRows.map(r => r.salgsdato).sort();
    period.textContent = `${fmtDate(dates[0])} – ${fmtDate(dates[dates.length - 1])}`;
    count.textContent = `${allRows.length} handler i datasæt`;
  }

  function renderKPIs() {
    const priv = filteredRows.filter(r => r.kategori === 'Privat');
    const erh  = filteredRows.filter(r => r.kategori === 'Erhverv');

    const totalSum  = sum(filteredRows.map(r => r.pris));
    const privSum   = sum(priv.map(r => r.pris));
    const erhSum    = sum(erh.map(r => r.pris));

    document.getElementById('kpi-total-count').textContent = fmtNum(filteredRows.length);
    document.getElementById('kpi-total-split').textContent = `${priv.length} privat · ${erh.length} erhverv`;
    document.getElementById('kpi-total-sum').textContent   = fmtKr(totalSum);
    document.getElementById('kpi-total-avg').textContent   = `Gns. salgspris ${fmtKr(filteredRows.length ? totalSum / filteredRows.length : 0)}`;

    document.getElementById('kpi-priv-count').textContent    = fmtNum(priv.length);
    document.getElementById('kpi-priv-m2').textContent       = priv.length ? fmtNum(avg(priv.map(r => r.m2pris))) + ' kr/m²' : '–';
    document.getElementById('kpi-priv-area').textContent     = `Gns. boligstr. ${fmtNum(avg(priv.map(r => r.m2)))} m²`;
    document.getElementById('kpi-priv-liggetid').textContent = `Gns. liggetid ${fmtNum(avg(priv.map(r => r.liggetid)))} dage`;
    document.getElementById('kpi-priv-sum').textContent      = fmtKr(privSum);
    document.getElementById('kpi-priv-share').textContent    = `${fmtPct(totalSum ? (privSum / totalSum) * 100 : 0)} af samlet`;

    document.getElementById('kpi-erh-count').textContent    = fmtNum(erh.length);
    document.getElementById('kpi-erh-m2').textContent       = erh.length ? fmtNum(avg(erh.map(r => r.m2pris))) + ' kr/m²' : '–';
    document.getElementById('kpi-erh-area').textContent     = `Gns. ejendomsstr. ${fmtNum(avg(erh.map(r => r.m2)))} m²`;
    document.getElementById('kpi-erh-liggetid').textContent = `Gns. liggetid ${fmtNum(avg(erh.map(r => r.liggetid)))} dage`;
    document.getElementById('kpi-erh-sum').textContent      = fmtKr(erhSum);
    document.getElementById('kpi-erh-share').textContent    = `${fmtPct(totalSum ? (erhSum / totalSum) * 100 : 0)} af samlet`;
  }

  // ---------- Charts ----------
  function destroyChart(id) {
    if (charts[id]) { charts[id].destroy(); delete charts[id]; }
  }

  function renderCharts() {
    renderMonthlyChart();
    renderZipChart();
    renderMaeglerChart();
    renderM2DistChart();
  }

  function renderMonthlyChart() {
    destroyChart('monthly');
    const buckets = new Map();
    filteredRows.forEach(r => {
      const d = new Date(r.salgsdato);
      const key = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
      if (!buckets.has(key)) buckets.set(key, { Privat: 0, Erhverv: 0 });
      buckets.get(key)[r.kategori]++;
    });
    const keys = [...buckets.keys()].sort();
    const labels = keys.map(k => {
      const [y, m] = k.split('-');
      return new Date(+y, +m - 1, 1).toLocaleDateString('da-DK', { month: 'short', year: '2-digit' });
    });
    const privD = keys.map(k => buckets.get(k).Privat);
    const erhD  = keys.map(k => buckets.get(k).Erhverv);

    charts.monthly = new Chart(document.getElementById('ch-monthly'), {
      type: 'bar',
      data: {
        labels,
        datasets: [
          { label: 'Privat',  data: privD, backgroundColor: COLORS.privat,  stack: 's', borderRadius: 4 },
          { label: 'Erhverv', data: erhD,  backgroundColor: COLORS.erhverv, stack: 's', borderRadius: 4 }
        ]
      },
      options: {
        responsive: true, maintainAspectRatio: false,
        plugins: { legend: { position: 'bottom', labels: { boxWidth: 10, font: { size: 11 } } } },
        scales: {
          x: { stacked: true, grid: { display: false }, ticks: { color: COLORS.text, font: { size: 11 } } },
          y: { stacked: true, beginAtZero: true, grid: { color: COLORS.grid }, ticks: { color: COLORS.text, precision: 0 } }
        }
      }
    });
  }

  function renderZipChart() {
    destroyChart('zip');
    const counts = new Map();
    filteredRows.forEach(r => counts.set(r.postnr, (counts.get(r.postnr) || 0) + 1));
    const entries = [...counts.entries()].sort((a, b) => a[0].localeCompare(b[0]));
    const labels = entries.map(([p]) => `${p} ${POSTNR_BY[p] || ''}`);
    const data = entries.map(([, c]) => c);

    charts.zip = new Chart(document.getElementById('ch-zip'), {
      type: 'doughnut',
      data: {
        labels,
        datasets: [{ data, backgroundColor: COLORS.palette, borderWidth: 2, borderColor: '#fff' }]
      },
      options: {
        responsive: true, maintainAspectRatio: false,
        plugins: {
          legend: { position: 'bottom', labels: { boxWidth: 10, font: { size: 11 }, padding: 10 } },
          tooltip: {
            callbacks: {
              label: ctx => {
                const total = ctx.dataset.data.reduce((a, b) => a + b, 0);
                const pct = total ? ((ctx.raw / total) * 100).toFixed(1).replace('.', ',') : 0;
                return `${ctx.label}: ${ctx.raw} (${pct}%)`;
              }
            }
          }
        }
      }
    });
  }

  function renderMaeglerChart() {
    destroyChart('maegler');
    // Group by chain, split Privat/Erhverv per chain
    const chains = new Map();
    filteredRows.forEach(r => {
      const k = r.maegler_kaede || 'Ukendt';
      if (!chains.has(k)) chains.set(k, { Privat: 0, Erhverv: 0 });
      chains.get(k)[r.kategori]++;
    });
    const entries = [...chains.entries()]
      .sort((a, b) => (b[1].Privat + b[1].Erhverv) - (a[1].Privat + a[1].Erhverv));

    charts.maegler = new Chart(document.getElementById('ch-maegler'), {
      type: 'bar',
      data: {
        labels: entries.map(e => e[0]),
        datasets: [
          { label: 'Privat',  data: entries.map(e => e[1].Privat),  backgroundColor: COLORS.privat,  stack: 's', borderRadius: 3 },
          { label: 'Erhverv', data: entries.map(e => e[1].Erhverv), backgroundColor: COLORS.erhverv, stack: 's', borderRadius: 3 }
        ]
      },
      options: {
        indexAxis: 'y', responsive: true, maintainAspectRatio: false,
        plugins: { legend: { position: 'bottom', labels: { boxWidth: 10, font: { size: 11 } } } },
        scales: {
          x: { stacked: true, beginAtZero: true, grid: { color: COLORS.grid }, ticks: { color: COLORS.text, precision: 0 } },
          y: { stacked: true, grid: { display: false }, ticks: { color: COLORS.text, font: { size: 11 } } }
        }
      }
    });
  }

  function renderM2DistChart() {
    destroyChart('m2dist');
    const priv = filteredRows.filter(r => r.kategori === 'Privat' && r.m2pris);
    if (!priv.length) {
      // empty placeholder
      charts.m2dist = new Chart(document.getElementById('ch-m2dist'), {
        type: 'bar', data: { labels: [], datasets: [] },
        options: { responsive: true, maintainAspectRatio: false }
      });
      return;
    }
    const prices = priv.map(r => r.m2pris).sort((a, b) => a - b);
    const min = Math.floor(prices[0] / 2000) * 2000;
    const max = Math.ceil(prices[prices.length - 1] / 2000) * 2000;
    const bucketSize = 2000;
    const buckets = [];
    for (let v = min; v < max; v += bucketSize) {
      const count = prices.filter(p => p >= v && p < v + bucketSize).length;
      buckets.push({ label: `${(v / 1000)}-${(v + bucketSize) / 1000}k`, count });
    }
    charts.m2dist = new Chart(document.getElementById('ch-m2dist'), {
      type: 'bar',
      data: {
        labels: buckets.map(b => b.label),
        datasets: [{ data: buckets.map(b => b.count), backgroundColor: COLORS.privat, borderRadius: 3 }]
      },
      options: {
        responsive: true, maintainAspectRatio: false,
        plugins: { legend: { display: false }, tooltip: { callbacks: { title: ctx => `${ctx[0].label} kr/m²` } } },
        scales: {
          x: { grid: { display: false }, ticks: { color: COLORS.text, font: { size: 10 } } },
          y: { beginAtZero: true, grid: { color: COLORS.grid }, ticks: { color: COLORS.text, precision: 0 } }
        }
      }
    });
  }

  // ---------- Map ----------
  function initMap() {
    map = L.map('map', { scrollWheelZoom: false }).setView([54.88, 10.72], 10);
    L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
      maxZoom: 18,
      attribution: '© OpenStreetMap-bidragydere'
    }).addTo(map);
    markerLayer = L.layerGroup().addTo(map);
  }

  function renderMap() {
    if (!map) return;
    markerLayer.clearLayers();
    filteredRows.forEach(r => {
      if (r.lat == null || r.lon == null) return;
      const color = r.kategori === 'Erhverv' ? COLORS.erhverv : COLORS.privat;
      const marker = L.circleMarker([r.lat, r.lon], {
        radius: 5, color: '#fff', weight: 1.5,
        fillColor: color, fillOpacity: 0.85
      });
      const linkOpen = r.url ? `<a href="${r.url}" target="_blank" rel="noopener" style="color:#2563eb;text-decoration:none">` : '';
      const linkClose = r.url ? `</a>` : '';
      marker.bindPopup(`
        <strong>${linkOpen}${escapeHtml(r.adresse)}${linkClose}</strong><br>
        ${r.postnr || ''} ${escapeHtml(r.by)}<br>
        <em>${escapeHtml(r.type)} (${r.kategori})</em><br>
        ${fmtKr(r.pris)} · ${r.m2} m² · ${fmtNum(r.m2pris)} kr/m²<br>
        Listet ${fmtDate(r.salgsdato)} · ${r.liggetid} dage på markedet<br>
        <small><strong>${escapeHtml(r.maegler_kaede || '')}</strong> · ${escapeHtml(r.maegler_kontor || '')}</small>
        ${r.maegler_person ? `<br><small>${escapeHtml(r.maegler_person)}${r.maegler_titel ? ' — ' + escapeHtml(r.maegler_titel) : ''}</small>` : ''}
      `);
      markerLayer.addLayer(marker);
    });
  }

  // ---------- Table ----------
  function renderTable() {
    const rows = [...filteredRows].sort((a, b) => {
      const va = a[sort.key], vb = b[sort.key];
      if (va == null && vb == null) return 0;
      if (va == null) return 1;
      if (vb == null) return -1;
      const cmp = (typeof va === 'number' && typeof vb === 'number')
        ? va - vb
        : String(va).localeCompare(String(vb), 'da');
      return sort.dir === 'asc' ? cmp : -cmp;
    });

    const tbody = document.getElementById('tx-tbody');
    const frag = document.createDocumentFragment();
    const max = Math.min(rows.length, 500);
    for (let i = 0; i < max; i++) {
      const r = rows[i];
      const tr = document.createElement('tr');
      if (r.url) { tr.style.cursor = 'pointer'; tr.title = 'Åbn hos ' + (r.maegler_kaede || 'mægler'); }
      tr.innerHTML = `
        <td>${fmtDate(r.salgsdato)}</td>
        <td>${escapeHtml(r.adresse)}</td>
        <td>${r.postnr || ''}</td>
        <td>${escapeHtml(r.by)}</td>
        <td>${escapeHtml(r.type)}</td>
        <td><span class="pill ${r.kategori.toLowerCase()}">${r.kategori}</span></td>
        <td class="num">${fmtNum(r.m2)}</td>
        <td class="num">${fmtKr(r.pris)}</td>
        <td class="num">${fmtNum(r.m2pris)}</td>
        <td class="num">${fmtNum(r.liggetid)}</td>
        <td><strong>${escapeHtml(r.maegler_kaede || '')}</strong></td>
        <td>${escapeHtml(r.maegler_kontor || '')}</td>
      `;
      if (r.url) tr.addEventListener('click', () => window.open(r.url, '_blank', 'noopener'));
      frag.appendChild(tr);
    }
    tbody.innerHTML = '';
    tbody.appendChild(frag);

    const c = document.getElementById('tx-count');
    c.textContent = rows.length > max
      ? `${rows.length} sager · viser de første ${max}`
      : `${rows.length} sager vist`;
  }

  function escapeHtml(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, m => (
      { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[m]
    ));
  }

  // ---------- CSV import (legacy, kept available) ----------
  function parseBoligaCsv(text) {
    // Lightweight CSV parser supporting quoted fields, semicolon or comma delimiter
    const lines = text.split(/\r?\n/).filter(l => l.length);
    if (!lines.length) return [];
    const delim = (lines[0].match(/;/g) || []).length > (lines[0].match(/,/g) || []).length ? ';' : ',';
    const parseLine = line => {
      const out = [];
      let cur = '', inQ = false;
      for (let i = 0; i < line.length; i++) {
        const c = line[i];
        if (c === '"') {
          if (inQ && line[i + 1] === '"') { cur += '"'; i++; }
          else inQ = !inQ;
        } else if (c === delim && !inQ) { out.push(cur); cur = ''; }
        else cur += c;
      }
      out.push(cur);
      return out;
    };
    const header = parseLine(lines[0]).map(h => h.trim().toLowerCase());
    const col = (...names) => {
      for (const n of names) {
        const idx = header.findIndex(h => h.includes(n));
        if (idx >= 0) return idx;
      }
      return -1;
    };
    const cAdresse  = col('adresse', 'vej');
    const cPostnr   = col('postnr', 'zip');
    const cBy       = col('by', 'city');
    const cPris     = col('pris', 'kontant', 'købesum', 'koebesum');
    const cM2       = col('boligareal', 'm2', 'kvm', 'areal');
    const cType     = col('type', 'boligtype');
    const cDato     = col('salgsdato', 'dato', 'date');
    const cLiggetid = col('liggetid', 'dage');
    const cMaegler  = col('mægler', 'maegler', 'kæde', 'kaede');
    const cSalgstype= col('salgstype', 'handel');
    const cByggeaar = col('byggeår', 'byggeaar', 'opført', 'opfoert');

    const rows = [];
    for (let i = 1; i < lines.length; i++) {
      const f = parseLine(lines[i]);
      const adresse = cAdresse >= 0 ? f[cAdresse] : '';
      if (!adresse) continue;
      const postnr = cPostnr >= 0 ? (f[cPostnr] || '').replace(/\D/g, '').slice(0, 4) : '';
      // Filter to Langeland kommune postcodes
      if (postnr && !POSTNR_BY[postnr]) continue;
      const pris = numFromDanish(f[cPris]);
      const m2 = numFromDanish(f[cM2]);
      const type = (cType >= 0 ? f[cType] : '').trim() || 'Ukendt';
      const dato = parseDanishDate(f[cDato]);
      if (!dato) continue;
      const liggetid = numFromDanish(f[cLiggetid]) || 0;
      const maegler = (cMaegler >= 0 ? f[cMaegler] : '').trim() || 'Ukendt';
      const salgstype = (cSalgstype >= 0 ? f[cSalgstype] : '').trim() || 'Almindelig fri handel';
      const byggeaar = numFromDanish(f[cByggeaar]) || null;
      const coords = POSTNR_COORDS[postnr] || [54.88, 10.72];
      rows.push({
        id: rows.length + 1,
        adresse, postnr,
        by: cBy >= 0 ? (f[cBy] || POSTNR_BY[postnr] || '') : (POSTNR_BY[postnr] || ''),
        type,
        pris: pris || 0,
        m2: m2 || 0,
        m2pris: (m2 && pris) ? Math.round(pris / m2) : 0,
        salgsdato: dato,
        liggetid,
        maegler,
        salgstype,
        byggeaar,
        lat: coords[0] + (Math.random() - 0.5) * 0.04,
        lon: coords[1] + (Math.random() - 0.5) * 0.05
      });
    }
    return rows;
  }

  function numFromDanish(s) {
    if (s == null) return 0;
    const cleaned = String(s).replace(/[^\d,.-]/g, '').replace(/\.(?=\d{3}(\D|$))/g, '').replace(',', '.');
    const n = parseFloat(cleaned);
    return isFinite(n) ? n : 0;
  }
  function parseDanishDate(s) {
    if (!s) return null;
    const t = s.trim();
    let m = t.match(/^(\d{4})-(\d{2})-(\d{2})/);
    if (m) return `${m[1]}-${m[2]}-${m[3]}`;
    m = t.match(/^(\d{1,2})[-./](\d{1,2})[-./](\d{4})/);
    if (m) return `${m[3]}-${m[2].padStart(2, '0')}-${m[1].padStart(2, '0')}`;
    return null;
  }

  // ---------- Boot ----------
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
})();
