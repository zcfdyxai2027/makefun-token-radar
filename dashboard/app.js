/* Token Radar 01 — offline terminal renderer. Reads window.__RADAR_DATA__,
   draws the leaderboard, the detail drawer and the exclusion audit, and keeps
   its state in the URL hash so a headless browser can screenshot any view. */
(function () {
  'use strict';

  var DATA = window.__RADAR_DATA__;
  var ROWS = DATA.rows;
  var META = DATA.meta;
  var AUDIT = DATA.audit;

  /* ------------------------------------------------------------ formatting */

  function fmtCompact(n) {
    if (n === null || n === undefined || Number.isNaN(n)) return '—';
    var abs = Math.abs(n);
    if (abs >= 1e9) return '$' + trimZero((n / 1e9).toFixed(2)) + 'B';
    if (abs >= 1e6) return '$' + trimZero((n / 1e6).toFixed(2)) + 'M';
    if (abs >= 1e3) return '$' + trimZero((n / 1e3).toFixed(1)) + 'K';
    return '$' + Math.round(n).toLocaleString('en-US');
  }

  function fmtFull(n) {
    if (n === null || n === undefined || Number.isNaN(n)) return '—';
    return '$' + Math.round(n).toLocaleString('en-US');
  }

  function trimZero(s) {
    return s.indexOf('.') >= 0 ? s.replace(/\.?0+$/, '') : s;
  }

  function fmtPct(n) {
    if (n === null || n === undefined || Number.isNaN(n)) return '—';
    if (n === 0) return '0.00%';
    return (n > 0 ? '+' : '') + n.toFixed(2) + '%';
  }

  function momentumClass(n) {
    if (n === null || n === undefined || n === 0) return 'flat';
    return n > 0 ? 'pos' : 'neg';
  }

  function esc(s) {
    return String(s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }

  /* ------------------------------------------------------------------ KPI */

  function renderKpis() {
    document.getElementById('kpiValue').textContent = fmtCompact(META.total_implied_value_usd);
    document.getElementById('kpiEarly').textContent = String(META.early_discovery_total);
    document.getElementById('metaAsOf').textContent = META.as_of;
    document.getElementById('metaSource').textContent = 'DefiLlama';
  }

  /* --------------------------------------------------------------- filters */

  function populateSelects() {
    var cats = [];
    var chains = [];
    var seenCat = {};
    var seenChain = {};
    ROWS.forEach(function (r) {
      if (!seenCat[r.category]) { seenCat[r.category] = 1; cats.push(r.category); }
      r.chains.forEach(function (c) {
        if (!seenChain[c]) { seenChain[c] = 1; chains.push(c); }
      });
    });
    cats.sort();
    chains.sort();
    var catSel = document.getElementById('categorySel');
    var chainSel = document.getElementById('chainSel');
    cats.forEach(function (c) {
      var o = document.createElement('option');
      o.value = c;
      o.textContent = c;
      catSel.appendChild(o);
    });
    chains.forEach(function (c) {
      var o = document.createElement('option');
      o.value = c;
      o.textContent = c;
      chainSel.appendChild(o);
    });
  }

  /* ------------------------------------------------------------ conf bar SVG */

  function confBar(low, mid, high) {
    var w = 132;
    var hi = high > 0 ? high : 1;
    var xLow = clamp01(low / hi) * w;
    var xMid = clamp01(mid / hi) * w;
    var bandW = Math.max(3, w - xLow);
    return '<svg class="conf-bar" width="132" height="13" viewBox="0 0 132 13" role="img" aria-label="value confidence interval">' +
      '<rect x="0" y="1" width="132" height="11" rx="3" fill="#EFE9DC"></rect>' +
      '<rect x="' + xLow.toFixed(1) + '" y="1" width="' + bandW.toFixed(1) + '" height="11" rx="3" fill="#A9C3C9"></rect>' +
      '<rect x="' + (xMid - 1).toFixed(1) + '" y="0" width="2" height="13" fill="#14191F"></rect>' +
      '</svg>';
  }

  function clamp01(x) { return x < 0 ? 0 : x > 1 ? 1 : x; }

  /* --------------------------------------------------------------- table */

  var state = { search: '', track: '', tier: '', category: '', chain: '', momentum: '', sort: 'rank' };

  function filteredRows() {
    var q = state.search.trim().toLowerCase();
    return ROWS.filter(function (r) {
      if (q && r.name.toLowerCase().indexOf(q) < 0 && r.slug.toLowerCase().indexOf(q) < 0) return false;
      if (state.track && r.track !== state.track) return false;
      if (state.tier && r.tier !== state.tier) return false;
      if (state.category && r.category !== state.category) return false;
      if (state.chain && r.chains.indexOf(state.chain) < 0) return false;
      if (state.momentum === 'positive' && !(r.change_7d > 0)) return false;
      if (state.momentum === 'negative' && !(r.change_7d < 0)) return false;
      if (state.momentum === 'flat' && !(r.change_7d === 0 || r.change_7d === null)) return false;
      return true;
    }).sort(function (a, b) {
      if (state.sort === 'tvl') return b.tvl_usd - a.tvl_usd;
      if (state.sort === 'momentum') return (b.change_7d || 0) - (a.change_7d || 0);
      if (state.sort === 'name') return a.name < b.name ? -1 : a.name > b.name ? 1 : 0;
      return a.rank - b.rank;
    });
  }

  function renderTable() {
    var rows = filteredRows();
    var tbody = document.getElementById('tbody');
    var empty = document.getElementById('empty');
    var counter = document.getElementById('resultCount');
    counter.textContent = 'Showing ' + rows.length + ' of ' + ROWS.length + ' ranked rows.';
    empty.hidden = rows.length > 0;
    tbody.innerHTML = rows.map(function (r) {
      var b = r.valuation_breakdown;
      return '<tr data-slug="' + esc(r.slug) + '">' +
        '<td class="col-rank"><span class="rank-num">' + r.rank + '</span></td>' +
        '<td class="col-protocol"><div class="protocol-name">' + esc(r.name) + '</div><div class="protocol-slug">' + esc(r.slug) + '</div></td>' +
        '<td class="col-category"><span class="cat-tag">' + esc(r.category) + '</span></td>' +
        '<td class="col-chain"><span class="chain-tag">' + esc(r.chains[0]) + '</span></td>' +
        '<td class="col-tvl num"><span class="tvl-num">' + fmtCompact(r.tvl_usd) + '</span></td>' +
        '<td class="col-momentum num"><span class="mom ' + momentumClass(r.change_7d) + '">' + fmtPct(r.change_7d) + '</span></td>' +
        '<td class="col-value num"><div class="value-num">' + fmtCompact(r.implied_value_usd) + '</div>' + confBar(r.implied_value_low, r.implied_value_usd, r.implied_value_high) + '</td>' +
        '<td class="col-tier"><span class="badge tier-' + r.tier + '">' + r.tier + '</span></td>' +
        '<td class="col-track"><span class="badge track-' + r.track.replace(/ /g, '') + '">' + esc(r.track) + '</span></td>' +
        '</tr>';
    }).join('');
    Array.prototype.forEach.call(tbody.querySelectorAll('tr'), function (tr) {
      tr.addEventListener('click', function () {
        openDrawer(tr.getAttribute('data-slug'));
      });
    });
  }

  /* --------------------------------------------------------------- drawer */

  var FARM_TITLES = ['Setup & bridge', 'Deposit', 'Core activity', 'Compound & monitor', 'Track & exit'];

  function parseStep(text) {
    var idx = text.indexOf('Cost:');
    var body = idx >= 0 ? text.slice(0, idx).trim() : text.trim();
    var rest = idx >= 0 ? text.slice(idx) : '';
    var tIdx = rest.indexOf('Time:');
    var cost = tIdx >= 0 ? rest.slice(5, tIdx).trim() : rest.slice(5).trim();
    var time = tIdx >= 0 ? rest.slice(tIdx + 5).trim() : '';
    cost = cost.replace(/\.\s*$/, '');
    time = time.replace(/\.\s*$/, '');
    body = body.replace(/\.\s*$/, '');
    return { body: body, cost: cost, time: time };
  }

  function factorFill(v, lo, hi) {
    var pct = (v - lo) / (hi - lo);
    return Math.max(0.04, Math.min(1, pct));
  }

  function waterfallRow(label, value, fill, cls) {
    var w = Math.round(fill * 100);
    return '<div class="wf-row">' +
      '<div class="wf-label">' + esc(label) + '</div>' +
      '<div class="wf-track"><div class="wf-fill ' + (cls || '') + '" style="width:' + w + '%"></div></div>' +
      '<div class="wf-value">' + esc(value) + '</div>' +
      '</div>';
  }

  function renderDrawer(row) {
    var b = row.valuation_breakdown;
    var k = document.getElementById('drawerKicker');
    var t = document.getElementById('drawerTitle');
    k.textContent = 'Rank #' + row.rank + ' · ' + row.track + ' · Tier ' + row.tier + ' · ' + row.category;
    t.textContent = row.name;

    var low = row.implied_value_low;
    var mid = row.implied_value_usd;
    var high = row.implied_value_high;
    var span = high > low ? high - low : 1;
    var midPct = clamp01((mid - low) / span) * 100;

    var peersHtml = b.peers.map(function (p) {
      return '<tr>' +
        '<td><div class="protocol-name">' + esc(p.name) + '</div><div class="protocol-slug">' + esc(p.slug) + '</div></td>' +
        '<td><span class="cat-tag">' + esc(p.category) + '</span></td>' +
        '<td class="num">' + fmtCompact(p.tvl_usd) + '</td>' +
        '<td class="num">' + fmtCompact(p.mcap_usd) + '</td>' +
        '<td class="num">' + p.m_multiple.toFixed(2) + '×' + (p.nearest_by_tvl ? ' <span class="peer-flag">nearest</span>' : '') + '</td>' +
        '</tr>';
    }).join('');

    var farmHtml = row.farm_steps.map(function (step, i) {
      var s = parseStep(step);
      return '<div class="farm-step">' +
        '<div class="farm-step-head"><span class="farm-step-no">' + (i + 1) + '</span><span class="farm-step-title">' + FARM_TITLES[i] + '</span></div>' +
        '<div class="farm-step-text">' + esc(s.body) + '.</div>' +
        '<div class="capsules">' +
        '<span class="capsule cost">Cost: ' + esc(s.cost) + '</span>' +
        '<span class="capsule time">Time: ' + esc(s.time) + '</span>' +
        '</div>' +
        '</div>';
    }).join('');

    var chainsHtml = row.chains.map(function (c) {
      return '<span class="chain-tag">' + esc(c) + '</span>';
    }).join('');
    var listed = row.listed_at || 'unlisted (180d default)';
    var profileHtml =
      '<section class="drawer-section" id="profileSection">' +
      '<h3>Protocol profile</h3>' +
      '<div class="profile-grid">' +
      '<div class="profile-item"><span class="pk">Slug</span><span class="pv">' + esc(row.slug) + '</span></div>' +
      '<div class="profile-item"><span class="pk">Category</span><span class="pv">' + esc(row.category) + '</span></div>' +
      '<div class="profile-item"><span class="pk">Listed</span><span class="pv">' + esc(listed) + '</span></div>' +
      '<div class="profile-item"><span class="pk">Age</span><span class="pv">' + b.age_days + ' days</span></div>' +
      '<div class="profile-item"><span class="pk">7d momentum</span><span class="pv">' + fmtPct(row.change_7d) + '</span></div>' +
      '<div class="profile-item"><span class="pk">Symbol / gecko</span><span class="pv">' + esc(row.symbol || '—') + ' / ' + esc(row.gecko_id || '—') + '</span></div>' +
      '<div class="profile-item" style="grid-column:1 / -1"><span class="pk">Chains</span><span class="chains-list">' + chainsHtml + '</span></div>' +
      '</div>' +
      '<div class="token-status"><span class="dot"></span>DefiLlama records no token for this slug (mcap_usd is null).</div>' +
      '</section>';

    document.getElementById('drawerBody').innerHTML =
      profileHtml +
      '<section class="drawer-section" id="valSection">' +
      '<h3>Implied valuation</h3>' +
      '<div class="valuations">' +
      '<div class="val-card low"><div class="val-label">Low · P25</div><div class="val-number">' + fmtFull(low) + '</div></div>' +
      '<div class="val-card mid"><div class="val-label">Mid · P50</div><div class="val-number">' + fmtFull(mid) + '</div></div>' +
      '<div class="val-card high"><div class="val-label">High · P75</div><div class="val-number">' + fmtFull(high) + '</div></div>' +
      '</div>' +
      '<div class="scale-track" style="margin-top:18px"><div class="scale-mid" style="left:' + midPct.toFixed(1) + '%"></div></div>' +
      '<div class="scale-labels"><span>low ' + fmtCompact(low) + '</span><span>mid ' + fmtCompact(mid) + '</span><span>high ' + fmtCompact(high) + '</span></div>' +
      '<p class="note">The band spans the P25 and P75 of the shrunk multiple; the tick is the P50 mid. A wider band means the category and global comparables disagree more.</p>' +
      '</section>' +

      '<section class="drawer-section" id="waterfallSection">' +
      '<h3>Formula attribution</h3>' +
      '<div class="waterfall">' +
      waterfallRow('TVL', fmtCompact(row.tvl_usd), 1, 'tvl') +
      waterfallRow('× m_p50 (EB, n=' + b.comp_n + ')', b.m_p50.toFixed(4) + '×', factorFill(b.m_p50, 0.05, 5.0), '') +
      waterfallRow('× f_mom', b.f_mom.toFixed(4) + '×', factorFill(b.f_mom, 0.85, 1.15), 'mom') +
      waterfallRow('× f_age (' + b.age_days + 'd)', b.f_age.toFixed(4) + '×', factorFill(b.f_age, 0.85, 1.15), 'age') +
      waterfallRow('× f_chain', b.f_chain.toFixed(4) + '×', factorFill(b.f_chain, 1.0, 1.15), 'chain') +
      waterfallRow('= implied value (mid)', fmtFull(mid), 1, 'tvl') +
      '</div>' +
      '<p class="foot" style="margin-top:12px">Multipliers are Winsorized at P5/P95, clamped to [0.05, 5.00] and shrunk toward the global market by k = 3. f_total = ' + b.f_total.toFixed(4) + '×.</p>' +
      '</section>' +

      '<section class="drawer-section" id="peersSection">' +
      '<h3>Peer comparables (' + b.comp_n + ' in category)</h3>' +
      '<table class="peers"><thead><tr><th>Peer</th><th>Category</th><th class="num">TVL</th><th class="num">Mcap</th><th class="num">M</th></tr></thead><tbody>' +
      peersHtml +
      '</tbody></table>' +
      '</section>' +

      '<section class="drawer-section" id="farmSection">' +
      '<h3>Five-step farm plan</h3>' +
      '<div class="farm-steps">' + farmHtml + '</div>' +
      '</section>';
  }

  function openDrawer(slug) {
    var row = ROWS[0];
    if (slug && slug !== 'top') {
      for (var i = 0; i < ROWS.length; i++) {
        if (ROWS[i].slug === slug) { row = ROWS[i]; break; }
      }
    }
    renderDrawer(row);
    var drawer = document.getElementById('drawer');
    var scrim = document.getElementById('scrim');
    drawer.classList.add('open');
    drawer.setAttribute('aria-hidden', 'false');
    scrim.hidden = false;
    if (state.section === 'farm') {
      var farm = document.getElementById('farmSection');
      if (farm) farm.scrollIntoView({ block: 'start' });
    } else {
      drawer.querySelector('.drawer-body').scrollTop = 0;
    }
  }

  function closeDrawer() {
    var drawer = document.getElementById('drawer');
    drawer.classList.remove('open');
    drawer.setAttribute('aria-hidden', 'true');
    if (!auditOpen) document.getElementById('scrim').hidden = true;
  }

  /* --------------------------------------------------------------- audit */

  var auditOpen = false;

  function renderAudit() {
    var total = AUDIT.total_excluded;
    var summary = 'Of ' + META.protocols_total + ' protocols in the snapshot, ' + total + ' are excluded from the ' +
      META.rows_total + '-row radar. Each exclusion is assigned one reason code, with the bucket TVL and up to five largest examples for transparent review.';
    var buckets = AUDIT.buckets.map(function (bk) {
      var ex = bk.top_examples.map(function (e) {
        return '<span class="audit-example">' + esc(e.slug) + '</span>';
      }).join('');
      return '<div class="audit-bucket">' +
        '<div class="audit-bucket-head"><span class="audit-bucket-code">' + esc(bk.reason_code) + '</span>' +
        '<span class="audit-bucket-count"><b>' + bk.count + '</b> protocols · ' + fmtCompact(bk.total_tvl_usd) + ' TVL</span></div>' +
        '<div class="audit-examples">' + ex + '</div>' +
        '</div>';
    }).join('');
    document.getElementById('auditBody').innerHTML =
      '<p class="audit-summary">' + esc(summary) + '</p>' +
      '<div class="audit-buckets">' + buckets + '</div>' +
      '<p class="foot" style="margin-top:16px">Wording rule: a protocol with no market cap is described as “DefiLlama records no token” — a data statement, never a proof of absence.</p>';
  }

  function openAudit() {
    renderAudit();
    document.getElementById('auditModal').hidden = false;
    document.getElementById('scrim').hidden = false;
    auditOpen = true;
  }

  function closeAudit() {
    document.getElementById('auditModal').hidden = true;
    auditOpen = false;
    var drawer = document.getElementById('drawer');
    if (!drawer.classList.contains('open')) document.getElementById('scrim').hidden = true;
  }

  /* ------------------------------------------------------------- hash state */

  var TRACK_ALIAS = { early: 'Early Discovery', watchlist: 'Watchlist' };
  var MOMENTUM_ALIAS = { positive: 'positive', negative: 'negative', flat: 'flat' };

  function readHash() {
    var params = {};
    var raw = location.hash.replace(/^#/, '');
    raw.split('&').forEach(function (kv) {
      if (!kv) return;
      var i = kv.indexOf('=');
      var k = i >= 0 ? kv.slice(0, i) : kv;
      var v = i >= 0 ? decodeURIComponent(kv.slice(i + 1)) : '1';
      params[k] = v;
    });
    return params;
  }

  function applyHash() {
    var p = readHash();
    if (p.track) {
      state.track = TRACK_ALIAS[p.track] || p.track;
      document.getElementById('trackSel').value = state.track;
    }
    if (p.momentum) {
      state.momentum = MOMENTUM_ALIAS[p.momentum] || p.momentum;
      document.getElementById('momentumSel').value = state.momentum;
    }
    if (p.tier) {
      state.tier = p.tier;
      document.getElementById('tierSel').value = p.tier;
    }
    if (p.category) {
      state.category = p.category;
      document.getElementById('categorySel').value = p.category;
    }
    if (p.chain) {
      state.chain = p.chain;
      document.getElementById('chainSel').value = p.chain;
    }
    if (p.sort) {
      state.sort = p.sort;
      document.getElementById('sortSel').value = p.sort;
    }
    if (p.search) {
      state.search = p.search;
      document.getElementById('search').value = p.search;
    }
    state.section = p.section || null;
    renderTable();
    if (p.open) {
      openDrawer(p.open);
    } else {
      closeDrawer();
      document.getElementById('scrim').hidden = true;
    }
  }

  /* -------------------------------------------------------------- wiring */

  function bind() {
    document.getElementById('auditBtn').addEventListener('click', openAudit);
    document.getElementById('auditClose').addEventListener('click', closeAudit);
    document.getElementById('drawerClose').addEventListener('click', closeDrawer);
    document.getElementById('scrim').addEventListener('click', function () {
      closeDrawer();
      closeAudit();
    });
    document.addEventListener('keydown', function (e) {
      if (e.key === 'Escape') { closeDrawer(); closeAudit(); }
    });

    document.getElementById('search').addEventListener('input', function (e) {
      state.search = e.target.value;
      renderTable();
    });
    document.getElementById('trackSel').addEventListener('change', function (e) {
      state.track = e.target.value;
      renderTable();
    });
    document.getElementById('tierSel').addEventListener('change', function (e) {
      state.tier = e.target.value;
      renderTable();
    });
    document.getElementById('categorySel').addEventListener('change', function (e) {
      state.category = e.target.value;
      renderTable();
    });
    document.getElementById('chainSel').addEventListener('change', function (e) {
      state.chain = e.target.value;
      renderTable();
    });
    document.getElementById('momentumSel').addEventListener('change', function (e) {
      state.momentum = e.target.value;
      renderTable();
    });
    document.getElementById('sortSel').addEventListener('change', function (e) {
      state.sort = e.target.value;
      renderTable();
    });
    document.getElementById('resetBtn').addEventListener('click', function () {
      state = { search: '', track: '', tier: '', category: '', chain: '', momentum: '', sort: 'rank' };
      document.getElementById('search').value = '';
      document.getElementById('trackSel').value = '';
      document.getElementById('tierSel').value = '';
      document.getElementById('categorySel').value = '';
      document.getElementById('chainSel').value = '';
      document.getElementById('momentumSel').value = '';
      document.getElementById('sortSel').value = 'rank';
      renderTable();
    });
    window.addEventListener('hashchange', applyHash);
  }

  /* -------------------------------------------------------------- boot */

  renderKpis();
  populateSelects();
  renderTable();
  bind();
  applyHash();
})();
