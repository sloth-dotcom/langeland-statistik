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
  let bmSort = { key: 'count', dir: 'desc' };
  let bmActiveGroup = null;   // selected group name to highlight + filter on
  let timelineMode = 'monthly';      // 'monthly' | 'cumulative'
  let timelineSelected = new Set();  // chains shown on the timeline chart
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
    initTimeline();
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
      bmActiveGroup = null;
      render();
    });

    // Benchmark toolbar
    ['bm-level', 'bm-min', 'bm-metric'].forEach(id => {
      document.getElementById(id).addEventListener('change', () => {
        bmActiveGroup = null;  // changing level invalidates selection
        renderBenchmark();
      });
    });
    document.querySelectorAll('#bm-table thead th[data-bm-sort]').forEach(th => {
      th.addEventListener('click', () => {
        const k = th.dataset.bmSort;
        if (bmSort.key === k) bmSort.dir = bmSort.dir === 'asc' ? 'desc' : 'asc';
        else { bmSort.key = k; bmSort.dir = ['name','kaede','topType'].includes(k) ? 'asc' : 'desc'; }
        renderBenchmark();
      });
    });

    // Timeline toolbar
    document.querySelectorAll('.tl-mode-btn').forEach(btn => {
      btn.addEventListener('click', () => {
        timelineMode = btn.dataset.tlMode;
        document.querySelectorAll('.tl-mode-btn').forEach(b => b.classList.toggle('active', b === btn));
        renderTimeline();
      });
    });
    document.getElementById('tl-all').addEventListener('click', () => {
      allChains().forEach(c => timelineSelected.add(c));
      renderChainToggles(); renderTimeline();
    });
    document.getElementById('tl-none').addEventListener('click', () => {
      timelineSelected.clear();
      renderChainToggles(); renderTimeline();
    });
    document.getElementById('tl-top6').addEventListener('click', () => {
      timelineSelected = new Set(topChains(6));
      renderChainToggles(); renderTimeline();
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

  // Rows that *would* be filtered if benchmark group highlight wasn't applied.
  // Used for downstream sections so clicking a mægler-row narrows everything.
  function applyBenchmarkSelection() {
    if (!bmActiveGroup) return;
    const level = document.getElementById('bm-level').value;
    const key = level === 'kaede' ? 'maegler_kaede' : 'maegler_kontor';
    filteredRows = filteredRows.filter(r => r[key] === bmActiveGroup);
  }

  // ---------- Render ----------
  function render() {
    applyFilters();
    // Benchmark is computed on the pre-selection filteredRows (all groups visible).
    // After we render benchmark, we apply the active-group selection to narrow
    // KPIs/charts/map/table to the chosen mægler.
    renderBenchmark();
    applyBenchmarkSelection();
    renderMeta();
    renderKPIs();
    renderCharts();
    renderTimeline();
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

  // ---------- Timeline: handler over tid pr. kæde ----------
  function allChains() {
    return [...new Set(allRows.map(r => r.maegler_kaede))].filter(Boolean);
  }
  function topChains(n) {
    const counts = new Map();
    allRows.forEach(r => counts.set(r.maegler_kaede, (counts.get(r.maegler_kaede) || 0) + 1));
    return [...counts.entries()].sort((a, b) => b[1] - a[1]).slice(0, n).map(e => e[0]);
  }

  function initTimeline() {
    timelineSelected = new Set(topChains(6));
    renderChainToggles();
  }

  function renderChainToggles() {
    const bar = document.getElementById('chain-toggles');
    if (!bar) return;
    const counts = new Map();
    allRows.forEach(r => counts.set(r.maegler_kaede, (counts.get(r.maegler_kaede) || 0) + 1));
    const ranked = [...counts.entries()].sort((a, b) => b[1] - a[1]);

    bar.innerHTML = '';
    ranked.forEach(([chain, count]) => {
      const chip = document.createElement('button');
      chip.className = 'chain-chip' + (timelineSelected.has(chain) ? ' on' : '');
      chip.style.setProperty('--chip-color', chainColor(chain));
      chip.style.setProperty('--chip-soft', chainSoft(chain));
      chip.innerHTML = `<span class="swatch"></span>${escapeHtml(chain)}<span class="cnt">${count}</span>`;
      chip.addEventListener('click', () => {
        if (timelineSelected.has(chain)) timelineSelected.delete(chain);
        else timelineSelected.add(chain);
        chip.classList.toggle('on');
        renderTimeline();
      });
      bar.appendChild(chip);
    });
  }

  function renderTimeline() {
    destroyChart('timeline');
    const canvas = document.getElementById('ch-timeline');
    if (!canvas) return;

    // Months present in the current (filtered) data
    const monthSet = new Set();
    filteredRows.forEach(r => { if (r.salgsdato) monthSet.add(r.salgsdato.slice(0, 7)); });
    const months = [...monthSet].sort();
    const labels = months.map(k => {
      const [y, m] = k.split('-');
      return new Date(+y, +m - 1, 1).toLocaleDateString('da-DK', { month: 'short', year: '2-digit' });
    });

    // Count per chain per month
    const selected = [...timelineSelected].filter(c =>
      filteredRows.some(r => r.maegler_kaede === c));
    // Order selected chains by total volume (desc) for a stable legend
    selected.sort((a, b) =>
      filteredRows.filter(r => r.maegler_kaede === b).length -
      filteredRows.filter(r => r.maegler_kaede === a).length);

    const datasets = selected.map(chain => {
      const perMonth = Object.fromEntries(months.map(m => [m, 0]));
      filteredRows.forEach(r => {
        if (r.maegler_kaede === chain && r.salgsdato) {
          const m = r.salgsdato.slice(0, 7);
          if (m in perMonth) perMonth[m]++;
        }
      });
      let data = months.map(m => perMonth[m]);
      if (timelineMode === 'cumulative') {
        let acc = 0;
        data = data.map(v => (acc += v));
      }
      const col = chainColor(chain);
      return {
        label: chain,
        data,
        borderColor: col,
        backgroundColor: col,
        tension: 0.3,
        borderWidth: 2,
        pointRadius: months.length > 24 ? 0 : 2.5,
        pointHoverRadius: 5,
        fill: false,
      };
    });

    charts.timeline = new Chart(canvas, {
      type: 'line',
      data: { labels, datasets },
      options: {
        responsive: true, maintainAspectRatio: false,
        interaction: { mode: 'index', intersect: false },
        plugins: {
          legend: {
            position: 'bottom',
            labels: { boxWidth: 10, font: { size: 11 }, padding: 12, usePointStyle: true }
          },
          tooltip: {
            callbacks: {
              label: ctx => `${ctx.dataset.label}: ${fmtNum(ctx.raw)} ${timelineMode === 'cumulative' ? 'akk.' : 'sager'}`
            }
          }
        },
        scales: {
          x: { grid: { display: false }, ticks: { color: COLORS.text, font: { size: 10 }, maxRotation: 60, minRotation: 0 } },
          y: { beginAtZero: true, grid: { color: COLORS.grid }, ticks: { color: COLORS.text, precision: 0 } }
        }
      }
    });

    // Empty-state hint
    const wrap = canvas.parentElement;
    let hint = wrap.querySelector('.tl-empty');
    if (!datasets.length) {
      if (!hint) {
        hint = document.createElement('div');
        hint.className = 'tl-empty';
        hint.style.cssText = 'position:absolute;inset:0;display:flex;align-items:center;justify-content:center;color:var(--text-muted);font-size:13px;pointer-events:none';
        hint.textContent = 'Vælg mindst én kæde ovenfor for at se linjer';
        wrap.appendChild(hint);
      }
    } else if (hint) {
      hint.remove();
    }
  }

  // ---------- Benchmark ----------
  function median(arr) {
    if (!arr.length) return 0;
    const s = [...arr].sort((a, b) => a - b);
    const m = s.length >> 1;
    return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
  }

  function computeBenchmark(baseRows) {
    const level = document.getElementById('bm-level').value;
    const minCases = parseInt(document.getElementById('bm-min').value, 10) || 1;
    const groupKey = level === 'kaede' ? 'maegler_kaede' : 'maegler_kontor';

    const groups = new Map();
    baseRows.forEach(r => {
      const k = r[groupKey] || 'Ukendt';
      if (!groups.has(k)) groups.set(k, []);
      groups.get(k).push(r);
    });

    const total = baseRows.length || 1;
    const out = [];
    groups.forEach((rows, name) => {
      if (rows.length < minCases) return;
      const prices    = rows.map(r => r.pris).filter(v => v > 0);
      const m2prices  = rows.map(r => r.m2pris).filter(v => v > 0);
      const days      = rows.map(r => r.liggetid).filter(v => typeof v === 'number' && v >= 0);
      const m2s       = rows.map(r => r.m2).filter(v => v > 0);
      const erh       = rows.filter(r => r.kategori === 'Erhverv').length;

      // Top boligtype
      const typeCount = new Map();
      rows.forEach(r => typeCount.set(r.type, (typeCount.get(r.type) || 0) + 1));
      const topType = [...typeCount.entries()].sort((a, b) => b[1] - a[1])[0][0];

      // Kæde label: for kontor-level, show the chain; for kæde-level, the name IS the chain
      const kaede = level === 'kaede' ? name : rows[0].maegler_kaede;

      out.push({
        name,
        kaede,
        count: rows.length,
        share: (rows.length / total) * 100,
        totalValue: prices.reduce((a, b) => a + b, 0),
        avgPrice: prices.length ? prices.reduce((a, b) => a + b, 0) / prices.length : 0,
        medianPrice: median(prices),
        avgM2Price: m2prices.length ? m2prices.reduce((a, b) => a + b, 0) / m2prices.length : 0,
        medianM2Price: median(m2prices),
        avgDays: days.length ? days.reduce((a, b) => a + b, 0) / days.length : 0,
        medianDays: median(days),
        avgM2: m2s.length ? m2s.reduce((a, b) => a + b, 0) / m2s.length : 0,
        erhvervPct: rows.length ? (erh / rows.length) * 100 : 0,
        topType,
        rows
      });
    });
    return out;
  }

  function renderBenchmark() {
    const stats = computeBenchmark(filteredRows);

    // Sort
    const cmp = (a, b) => {
      const va = a[bmSort.key], vb = b[bmSort.key];
      if (va == null && vb == null) return 0;
      if (va == null) return 1;
      if (vb == null) return -1;
      const c = (typeof va === 'number' && typeof vb === 'number')
        ? va - vb
        : String(va).localeCompare(String(vb), 'da');
      return bmSort.dir === 'asc' ? c : -c;
    };
    const sorted = [...stats].sort(cmp);

    renderBenchmarkChart(stats);
    renderBenchmarkTable(sorted);
  }

  function renderBenchmarkChart(stats) {
    destroyChart('benchmark');
    const metric = document.getElementById('bm-metric').value;
    // Chart shows top 15 by selected metric
    const sorted = [...stats].sort((a, b) => (b[metric] || 0) - (a[metric] || 0)).slice(0, 15);

    const fmtTitle = {
      count:           v => `${fmtNum(v)} sager`,
      totalValue:      v => fmtKr(v),
      medianPrice:     v => fmtKr(v),
      medianM2Price:   v => `${fmtNum(v)} kr/m²`,
      medianDays:      v => `${fmtNum(v)} dage`,
      avgM2:           v => `${fmtNum(v)} m²`,
      erhvervPct:      v => `${v.toFixed(0)} %`,
    };
    const metricLabel = {
      count: 'Antal sager',
      totalValue: 'Total udbud (kr)',
      medianPrice: 'Median pris (kr)',
      medianM2Price: 'Median m²-pris (kr/m²)',
      medianDays: 'Median liggetid (dage)',
      avgM2: 'Gns. boligstr. (m²)',
      erhvervPct: 'Erhverv-andel (%)',
    }[metric];

    // Color bars by chain
    const colors = sorted.map(s => chainColor(s.kaede));

    charts.benchmark = new Chart(document.getElementById('ch-benchmark'), {
      type: 'bar',
      data: {
        labels: sorted.map(s => s.name),
        datasets: [{
          label: metricLabel,
          data: sorted.map(s => s[metric] || 0),
          backgroundColor: colors,
          borderRadius: 4,
        }]
      },
      options: {
        indexAxis: 'y',
        responsive: true, maintainAspectRatio: false,
        plugins: {
          legend: { display: false },
          tooltip: {
            callbacks: {
              label: ctx => fmtTitle[metric] ? fmtTitle[metric](ctx.raw) : ctx.raw,
              afterLabel: ctx => {
                const s = sorted[ctx.dataIndex];
                return [
                  `Kæde: ${s.kaede}`,
                  `${s.count} sager · ${s.share.toFixed(1)} % af markedet`,
                  `Median pris: ${fmtKr(s.medianPrice)} · ${fmtNum(s.medianM2Price)} kr/m²`,
                  `Median liggetid: ${fmtNum(s.medianDays)} dage`,
                ];
              }
            }
          }
        },
        scales: {
          x: { beginAtZero: true, grid: { color: COLORS.grid }, ticks: { color: COLORS.text } },
          y: { grid: { display: false }, ticks: { color: COLORS.text, font: { size: 11 } } }
        },
        onClick: (evt, els) => {
          if (!els.length) return;
          const s = sorted[els[0].index];
          const level = document.getElementById('bm-level').value;
          bmActiveGroup = (bmActiveGroup === s.name) ? null : s.name;
          render();
        }
      }
    });
  }

  function renderBenchmarkTable(sorted) {
    const tbody = document.getElementById('bm-tbody');
    tbody.innerHTML = '';
    if (!sorted.length) {
      tbody.innerHTML = '<tr><td colspan="11" style="text-align:center;color:var(--text-muted);padding:24px">Ingen mæglere matcher de aktuelle filtre</td></tr>';
      renderBenchmarkSortIndicators();
      return;
    }

    // Max values for inline bars
    const maxes = {
      count:         Math.max(...sorted.map(s => s.count)),
      totalValue:    Math.max(...sorted.map(s => s.totalValue)),
      medianM2Price: Math.max(...sorted.map(s => s.medianM2Price || 0)),
      medianDays:    Math.max(...sorted.map(s => s.medianDays || 0)),
    };

    const bar = (val, max) => max > 0 ? Math.round((val / max) * 100) : 0;

    sorted.forEach(s => {
      const tr = document.createElement('tr');
      if (bmActiveGroup === s.name) tr.classList.add('active');
      tr.innerHTML = `
        <td><strong>${escapeHtml(s.name)}</strong></td>
        <td><span class="bm-kaede-pill" style="background:${chainSoft(s.kaede)};color:${chainColor(s.kaede)}">${escapeHtml(s.kaede)}</span></td>
        <td class="num bm-bar-cell"><span class="bar" style="width:${bar(s.count, maxes.count)}%"></span><span class="v">${fmtNum(s.count)}</span></td>
        <td class="num">${s.share.toFixed(1)} %</td>
        <td class="num bm-bar-cell"><span class="bar" style="width:${bar(s.totalValue, maxes.totalValue)}%"></span><span class="v">${fmtKr(s.totalValue)}</span></td>
        <td class="num">${fmtKr(s.medianPrice)}</td>
        <td class="num bm-bar-cell"><span class="bar" style="width:${bar(s.medianM2Price, maxes.medianM2Price)}%"></span><span class="v">${fmtNum(s.medianM2Price)}</span></td>
        <td class="num bm-bar-cell"><span class="bar" style="width:${bar(s.medianDays, maxes.medianDays)}%"></span><span class="v">${fmtNum(s.medianDays)}</span></td>
        <td class="num">${fmtNum(s.avgM2)}</td>
        <td class="num">${s.erhvervPct.toFixed(0)} %</td>
        <td>${escapeHtml(s.topType)}</td>
      `;
      tr.addEventListener('click', () => {
        bmActiveGroup = (bmActiveGroup === s.name) ? null : s.name;
        render();
      });
      tbody.appendChild(tr);
    });
    renderBenchmarkSortIndicators();
  }

  function renderBenchmarkSortIndicators() {
    document.querySelectorAll('#bm-table thead th').forEach(th => {
      th.classList.remove('sorted', 'asc', 'desc');
      if (th.dataset.bmSort === bmSort.key) th.classList.add('sorted', bmSort.dir);
    });
  }

  // Per-chain color palette (mirrors the chart palette but stable per chain)
  const CHAIN_COLORS = {
    'Nybolig':              '#2563eb',
    'EDC':                  '#0f766e',
    'Home':                 '#dc2626',
    'Danbolig':             '#0ea5e9',
    'Estate':               '#9333ea',
    'RealMæglerne':         '#db2777',
    'LokalBolig':           '#65a30d',
    'BRIKK':                '#f59e0b',
    'Pernille Sams':        '#ec4899',
    'LangelandsMægleren':   '#10b981',
    'Min Bolighandel':      '#8b5cf6',
    'LILIENHOFF':           '#ef4444',
    'Storm & Dubourg':      '#0891b2',
    'Meng Bolig & Erhverv': '#a855f7',
    'Sydfynske Boliger':    '#16a34a',
    'Estaldo':              '#7c3aed',
    'Beboli':               '#f97316',
    'Multibolig':           '#0d9488',
    'Niels Thorsen':        '#be123c',
    'Bernd Mittelsdorf':    '#0369a1',
    'Andre':                '#64748b',
    'Ukendt':               '#94a3b8',
  };
  function chainColor(c) { return CHAIN_COLORS[c] || '#64748b'; }
  function chainSoft(c) {
    const base = chainColor(c);
    // Add alpha for a soft pill background
    return base.replace('#', '#') + '1a';  // hex + ~10% alpha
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
