/* Token Radar — the page.
   Everything on this page is drawn from window.RADAR, which main.ts writes from the same functions that
   wrote board.json. No number here is typed by hand, so the page and the board cannot disagree. */

(() => {
  const D = window.RADAR;
  const $ = (id) => document.getElementById(id);
  const money = (n) => {
    if (n === null || n === undefined || !Number.isFinite(n)) return '—';
    if (n >= 1e12) return `$${(n / 1e12).toFixed(2)}T`;
    if (n >= 1e9) return `$${(n / 1e9).toFixed(2)}B`;
    if (n >= 1e6) return `$${(n / 1e6).toFixed(n >= 1e8 ? 0 : 1)}M`;
    if (n >= 1e3) return `$${Math.round(n / 1e3)}K`;
    return `$${n < 10 ? n.toFixed(2) : Math.round(n)}`;
  };
  const pct = (p, d = 0) => `${(p * 100).toFixed(d)}%`;
  const esc = (s) => String(s === null || s === undefined ? '' : s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
  const sum = (a) => a.reduce((x, y) => x + y, 0);
  const median = (a) => {
    const s = a.slice().sort((x, y) => x - y);
    return s.length === 0 ? 0 : s[s.length >> 1];
  };

  // ---------------------------------------------------------------- header
  $('asof').textContent = `${D.as_of} · ${D.source}`;
  $('lede-count').textContent = D.board_size;

  const topmeta = [
    ['ranked', D.board_size],
    ['accounted', D.ledger.total],
    ['watchlist', D.watchlist_size],
    ['priced peers', D.priced_count],
  ];
  $('topmeta').innerHTML = topmeta.map(([k, v]) => `<span>${esc(k)} <b>${v}</b></span>`).join('');

  const held = D.odds.held_out;
  const bestModel = D.validation.models[0];
  const worstModel = D.validation.models[D.validation.models.length - 1];
  const facts = [
    ['odds held-out AUC', held.auc.toFixed(3), held.auc >= 0.7 ? 'good' : 'warn'],
    ['same folds, linear AUC', D.odds.linear.auc.toFixed(3), ''],
    ['refits behind both', `${held.folds}`, ''],
    ['value model log MAE', bestModel ? bestModel.mae_log.toFixed(3) : '—', 'good'],
    ['constant baseline', worstModel ? worstModel.mae_log.toFixed(3) : '—', ''],
    ['accounts closed', `${D.ledger.sum} / ${D.ledger.total}`, 'good'],
  ];
  $('facts').innerHTML = facts.map(([k, v, cls]) => `<div><dt>${esc(k)}</dt><dd class="${cls}">${esc(v)}</dd></div>`).join('');

  // ---------------------------------------------------------------- ledger
  const LB = D.ledger.buckets;
  $('lcheck').innerHTML = `<b>${D.ledger.sum}</b> of <b>${D.ledger.total}</b> · <span class="${D.ledger.closes ? 'ok' : 'bad'}">${D.ledger.closes ? 'closes' : 'does not close'}</span>`;
  const LCOLOR = { 'ranked-watch': '#c2f24a', 'ranked-floor': '#8fd14f', 'ranked-early': '#4b6b2a', live: '#52d0e0', wrapper: '#3c4a5c' };
  $('lbars').innerHTML = LB.filter((b) => b.count > 0)
    .map((b) => `<div class="lbar" title="${esc(b.title)}: ${b.count}"><i style="flex:${b.count};background:${LCOLOR[b.key] ?? '#333'}"></i></div>`)
    .join('');
  $('lnotes').innerHTML = LB.map((b) => `<li><span class="sw" style="background:${LCOLOR[b.key] ?? '#333'}"></span><b>${b.count}</b> ${esc(b.title)} <em>${esc(b.note)}</em></li>`).join('');

  // ---------------------------------------------------------------- tabs
  const panels = { board: 'panel-board', model: 'panel-model', odds: 'panel-odds', live: 'panel-live', method: 'panel-method' };
  for (const btn of document.querySelectorAll('.tabs button')) {
    btn.addEventListener('click', () => {
      for (const b of document.querySelectorAll('.tabs button')) b.setAttribute('aria-selected', b === btn ? 'true' : 'false');
      for (const [key, id] of Object.entries(panels)) $(id).classList.toggle('hidden', key !== btn.dataset.tab);
    });
  }

  // ---------------------------------------------------------------- board
  const rows = D.rows.slice();
  let sortKey = 'rank';
  let sortDir = 1;

  const cats = [...new Set(rows.map((r) => r.category ?? '—'))].sort();
  const chains = [...new Set(rows.flatMap((r) => r.chains))].sort();
  $('fcat').innerHTML = `<option value="">all categories</option>` + cats.map((c) => `<option value="${esc(c)}">${esc(c)}</option>`).join('');
  $('fchain').innerHTML = `<option value="">all chains</option>` + chains.map((c) => `<option value="${esc(c)}">${esc(c)}</option>`).join('');

  function filtered() {
    const q = $('q').value.trim().toLowerCase();
    const cat = $('fcat').value;
    const chain = $('fchain').value;
    const minOdds = Number($('fodds').value) || 0;
    const minVal = (Number($('fval').value) || 0) * 1e6;
    return rows.filter((r) => {
      if (cat && (r.category ?? '—') !== cat) return false;
      if (chain && !r.chains.includes(chain)) return false;
      if (r.odds < minOdds) return false;
      if (r.implied_value_usd < minVal) return false;
      if (q && !`${r.name} ${r.slug} ${r.category ?? ''} ${r.chains.join(' ')}`.toLowerCase().includes(q)) return false;
      return true;
    });
  }

  const numeric = new Set(['rank', 'tvl_usd', 'odds', 'multiple', 'value_if_launches_usd', 'implied_value_usd', 'position_expected_usd', 'age_days']);
  function sortRows(list) {
    return list.slice().sort((a, b) => {
      const x = a[sortKey];
      const y = b[sortKey];
      if (numeric.has(sortKey)) {
        const xv = x === null || x === undefined ? -1 : x;
        const yv = y === null || y === undefined ? -1 : y;
        return (xv - yv) * sortDir;
      }
      return String(x ?? '').localeCompare(String(y ?? '')) * sortDir;
    });
  }

  function drawBoard() {
    const list = sortRows(filtered());
    const maxOdds = Math.max(0.01, ...rows.map((r) => r.odds));
    const maxVal = Math.max(1, ...rows.map((r) => r.implied_value_usd));
    $('bcount').textContent = `${list.length} of ${rows.length} rows`;
    $('rows').innerHTML = list
      .map(
        (r) => `<tr data-slug="${esc(r.slug)}">
          <td class="num dim">${r.rank}</td>
          <td class="name">${esc(r.name)}${r.chains.length > 1 ? ` <span class="tag">${r.chains.length} chains</span>` : ''}</td>
          <td class="dim">${esc(r.category ?? '—')}</td>
          <td class="dim">${esc(r.chains[0] ?? '—')}</td>
          <td class="num">${money(r.tvl_usd)}</td>
          <td class="num"><span class="odds ${r.odds >= 0.6 ? 'hi' : ''}">${pct(r.odds)}</span><div class="bar"><i style="width:${Math.round((r.odds / maxOdds) * 100)}%"></i></div></td>
          <td class="num mult">${r.multiple.toFixed(3)}×</td>
          <td class="num">${money(r.value_if_launches_usd)}</td>
          <td class="num value">${money(r.implied_value_usd)}<div class="bar val"><i style="width:${Math.max(2, Math.round((r.implied_value_usd / maxVal) * 100))}%"></i></div></td>
          <td class="num dim">${money(r.position_expected_usd)}</td>
          <td class="num dim">${r.age_days === null ? '—' : `${Math.round(r.age_days / 30)}mo`}</td>
        </tr>`,
      )
      .join('');
  }

  for (const th of document.querySelectorAll('#board thead th')) {
    th.addEventListener('click', () => {
      const key = th.dataset.sort;
      if (sortKey === key) sortDir = -sortDir;
      else {
        sortKey = key;
        sortDir = key === 'rank' ? 1 : -1;
      }
      drawBoard();
    });
  }
  for (const id of ['q', 'fcat', 'fchain', 'fodds', 'fval']) $(id).addEventListener('input', drawBoard);
  $('freset').addEventListener('click', () => {
    $('q').value = '';
    $('fcat').value = '';
    $('fchain').value = '';
    $('fodds').value = '0';
    $('fval').value = '0';
    drawBoard();
  });

  // ---------------------------------------------------------------- detail
  const bySlug = new Map(rows.map((r) => [r.slug, r]));
  function openDetail(slug) {
    const r = bySlug.get(slug);
    if (!r) return;
    const cat = D.categories.find((c) => c.category === (r.category ?? 'Uncategorised'));
    $('dbody').innerHTML = `
      <div class="dhead">
        <h3>${esc(r.name)}</h3>
        <span class="dsub">rank ${r.rank} · ${esc(r.slug)} · ${esc(r.category ?? 'no category')}</span>
      </div>
      <div class="dsub">${esc(r.chains.join(' · ') || 'no chain on record')} · ${r.age_days === null ? 'no start date' : `${Math.round(r.age_days / 30)} months on record`}</div>
      <div class="dvalues">
        <div class="dval wide"><div class="k">Implied cap if it launches</div><div class="v value big">${money(r.implied_value_usd)}</div></div>
        <div class="dval"><div class="k">Token if it launches</div><div class="v">${money(r.value_if_launches_usd)}</div></div>
        <div class="dval"><div class="k">Launch odds</div><div class="v odds">${pct(r.odds, 1)}</div></div>
        <div class="dval"><div class="k">Odds interval</div><div class="v">${pct(r.odds_lo, 0)}–${pct(r.odds_hi, 0)}</div></div>
        <div class="dval"><div class="k">Multiple</div><div class="v">${r.multiple.toFixed(3)}×</div></div>
        <div class="dval"><div class="k">Value band</div><div class="v">${money(r.value_p10_usd)}–${money(r.value_p90_usd)}</div></div>
        <div class="dval"><div class="k">TVL</div><div class="v">${money(r.tvl_usd)}</div></div>
        <div class="dval"><div class="k">$1K position</div><div class="v">${money(r.position_payout_usd)} if it launches · ${money(r.position_expected_usd)} expected</div></div>
      </div>
      <p class="muted small">
        ${cat
          ? `Priced in <strong>${esc(cat.category)}</strong> with ${cat.peers} priced peer${cat.peers === 1 ? '' : 's'}: median ${cat.median.toFixed(3)}×, centre ${cat.used.toFixed(3)}×, sigma ${cat.sigma.toFixed(2)} log units, an 80% band ${cat.dispersion.toFixed(0)}× wide. The category's own protocols answer "has a token" ${pct(cat.rate_yes)} of the time.`
          : `No priced peer in this category, so the multiple comes from the size curve alone.`}
      </p>
      <h2 class="small" style="margin-top:24px">Farm route — what a keeper would do, in order</h2>
      <ol class="steps">${r.farm_steps.map((s) => `<li>${esc(s)}</li>`).join('')}</ol>
    `;
    $('detail').hidden = false;
    $('dclose').focus();
  }
  $('rows').addEventListener('click', (e) => {
    const tr = e.target.closest('tr[data-slug]');
    if (tr) openDetail(tr.dataset.slug);
  });
  $('dclose').addEventListener('click', () => { $('detail').hidden = true; });
  $('detail').addEventListener('click', (e) => { if (e.target === $('detail')) $('detail').hidden = true; });
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape') $('detail').hidden = true; });

  // ---------------------------------------------------------------- model panel
  $('comparison').innerHTML =
    `<tr><th>Model</th><th class="num">log MAE</th><th class="num">within 2×</th></tr>` +
    D.validation.models
      .map((m, i) => `<tr class="${i === 0 ? 'best' : ''}"><td>${esc(m.title)}</td><td class="num">${m.mae_log.toFixed(3)}</td><td class="num">${pct(m.within_2x)}</td></tr>`)
      .join('');

  $('cats').innerHTML =
    `<thead><tr><th>Category</th><th class="num">Peers</th><th class="num">Median</th><th class="num">Centre used</th><th class="num">Sigma</th><th class="num">Band</th><th class="num">Answer rate</th></tr></thead><tbody>` +
    D.categories
      .map((c) => `<tr><td>${esc(c.category)}</td><td class="num">${c.peers}</td><td class="num">${c.median.toFixed(3)}×</td><td class="num">${c.used.toFixed(3)}×</td><td class="num">${c.sigma.toFixed(2)}</td><td class="num">${c.dispersion.toFixed(0)}×</td><td class="num">${pct(c.rate_yes)}</td></tr>`)
      .join('') +
    `</tbody>`;

  // size curve
  {
    const svg = $('sizecurve');
    const W = 560;
    const H = 320;
    const pad = { l: 46, r: 12, t: 12, b: 34 };
    const pts = D.peers.filter((p) => p.tvl_usd > 0 && p.multiple > 0);
    const xs = pts.map((p) => Math.log10(p.tvl_usd));
    const ys = pts.map((p) => Math.log10(p.multiple));
    const x0 = Math.min(...xs);
    const x1 = Math.max(...xs);
    const y0 = Math.min(...ys);
    const y1 = Math.max(...ys);
    const sx = (x) => pad.l + ((x - x0) / Math.max(1e-9, x1 - x0)) * (W - pad.l - pad.r);
    const sy = (y) => H - pad.b - ((y - y0) / Math.max(1e-9, y1 - y0)) * (H - pad.t - pad.b);
    let g = '';
    for (let i = 0; i <= 4; i += 1) {
      const x = pad.l + ((W - pad.l - pad.r) * i) / 4;
      g += `<line x1="${x}" y1="${pad.t}" x2="${x}" y2="${H - pad.b}" stroke="#262b34"/>`;
      g += `<text x="${x}" y="${H - pad.b + 14}" text-anchor="middle">${money(Math.pow(10, x0 + ((x1 - x0) * i) / 4))}</text>`;
    }
    for (let e = Math.ceil(y0); e <= Math.floor(y1); e += 1) {
      const y = sy(e);
      const v = Math.pow(10, e);
      g += `<line x1="${pad.l}" y1="${y}" x2="${W - pad.r}" y2="${y}" stroke="#262b34"/>`;
      g += `<text x="${pad.l - 6}" y="${y + 3}" text-anchor="end">${v >= 1 ? `${v.toLocaleString('en-US')}×` : `${v.toFixed(2)}×`}</text>`;
    }
    for (const p of pts) g += `<circle cx="${sx(Math.log10(p.tvl_usd)).toFixed(1)}" cy="${sy(Math.log10(p.multiple)).toFixed(1)}" r="2.4" fill="#52d0e0" opacity="0.55"/>`;
    const curveY = (logTvl) => D.size_curve.intercept + D.size_curve.slope * logTvl;
    const c0 = curveY(x0 * Math.LN10);
    const c1 = curveY(x1 * Math.LN10);
    g += `<line x1="${sx(x0)}" y1="${sy(Math.log10(Math.exp(c0)))}" x2="${sx(x1)}" y2="${sy(Math.log10(Math.exp(c1)))}" stroke="#c2f24a" stroke-width="1.6"/>`;
    g += `<text x="${pad.l + 4}" y="${pad.t + 12}" fill="#9aa4b2">slope ${D.size_curve.slope.toFixed(2)}, R² ${D.size_curve.r2.toFixed(2)}, ${D.size_curve.rows} peers</text>`;
    svg.innerHTML = g;
  }

  // rank vs TVL rank
  {
    const svg = $('scatter');
    const W = 300;
    const H = 240;
    const pad = 22;
    const tvlRank = new Map(rows.slice().sort((a, b) => b.tvl_usd - a.tvl_usd).map((r, i) => [r.slug, i + 1]));
    const n = rows.length;
    const s = (v) => pad + ((v - 1) / Math.max(1, n - 1)) * (W - pad * 2);
    let g = `<line x1="${pad}" y1="${H - pad}" x2="${W - pad}" y2="${pad}" stroke="#333a46"/>`;
    g += `<line x1="${pad}" y1="${H - pad}" x2="${W - pad}" y2="${H - pad}" stroke="#262b34"/><line x1="${pad}" y1="${pad}" x2="${pad}" y2="${H - pad}" stroke="#262b34"/>`;
    for (const r of rows) g += `<circle cx="${s(r.rank).toFixed(1)}" cy="${s(tvlRank.get(r.slug)).toFixed(1)}" r="1.9" fill="#f2b04a" opacity="0.6"/>`;
    g += `<text x="${W - pad}" y="${H - 6}" text-anchor="end">board rank →</text>`;
    g += `<text x="${pad - 14}" y="${pad + 40}" transform="rotate(-90 ${pad - 14} ${pad + 40})" text-anchor="middle">TVL rank ↑</text>`;
    svg.innerHTML = g;
    const offs = rows.map((r) => Math.abs(r.rank - tvlRank.get(r.slug)));
    const corr = (() => {
      const a = rows.map((r) => r.rank);
      const b = rows.map((r) => tvlRank.get(r.slug));
      const ma = sum(a) / n;
      const mb = sum(b) / n;
      let num = 0;
      let da = 0;
      let db = 0;
      for (let i = 0; i < n; i += 1) {
        num += (a[i] - ma) * (b[i] - mb);
        da += (a[i] - ma) ** 2;
        db += (b[i] - mb) ** 2;
      }
      return num / Math.sqrt(da * db);
    })();
    $('scatterstat').textContent = `mean |board rank − TVL rank| = ${(sum(offs) / n).toFixed(1)} places of ${n}; correlation ${corr.toFixed(3)}`;
  }

  // ---------------------------------------------------------------- odds panel
  $('otrees').textContent = D.odds.trees;
  $('otrees2').textContent = D.odds.trees;
  $('odepth').textContent = D.odds.tuning.depth;
  $('features').innerHTML = D.odds.features.map((f) => `<li>${esc(f)}</li>`).join('');

  const lin = D.odds.linear;
  $('ablation').innerHTML =
    `<tr><th>Fit</th><th class="num">AUC</th><th class="num">Brier</th></tr>` +
    `<tr class="best"><td>${D.odds.trees} regression trees, depth ${D.odds.tuning.depth}</td><td class="num">${held.auc.toFixed(3)}</td><td class="num">${held.brier.toFixed(3)}</td></tr>` +
    `<tr><td>L2 logistic, one linear score</td><td class="num">${lin.auc.toFixed(3)}</td><td class="num">${lin.brier.toFixed(3)}</td></tr>` +
    `<tr><td class="muted">trees minus linear</td><td class="num value">+${((held.auc - lin.auc) * 100).toFixed(1)} pts</td><td class="num">−${((lin.brier - held.brier) * 100).toFixed(1)} pts</td></tr>`;

  const oddsFacts = [
    ['held-out AUC', held.auc.toFixed(3)],
    ['held-out Brier', held.brier.toFixed(3)],
    ['refits', held.folds],
    ['seeds', held.seeds],
    ['in-sample AUC', D.odds.in_sample.auc.toFixed(3)],
    ['field answer rate', pct(D.odds.field_rate)],
    ['median row lift', `${D.odds.lift_median.toFixed(2)}×`],
  ];
  $('oddsfacts').innerHTML = oddsFacts.map(([k, v]) => `<div><dt>${esc(k)}</dt><dd>${esc(v)}</dd></div>`).join('');

  const rates = [...D.categories].sort((a, b) => b.rate_yes - a.rate_yes || b.peers - a.peers);
  $('rates').innerHTML =
    `<thead><tr><th>Category</th><th class="num">Protocols</th><th class="num">With a token</th><th class="num">Answer rate</th></tr></thead><tbody>` +
    rates.map((c) => `<tr><td>${esc(c.category)}</td><td class="num">${c.peers}</td><td class="num">${Math.round(c.rate_yes * c.peers)}</td><td class="num">${pct(c.rate_yes)}</td></tr>`).join('') +
    `</tbody>`;

  // ---------------------------------------------------------------- live panel
  $('live').innerHTML =
    `<thead><tr><th>Protocol</th><th>Category</th><th class="num">Market cap</th><th class="num">TVL</th><th class="num">Multiple</th></tr></thead><tbody>` +
    D.live.slice(0, 120).map((p) => `<tr><td class="name">${esc(p.name)}</td><td class="dim">${esc(p.category ?? '—')}</td><td class="num">${money(p.mcap_usd)}</td><td class="num">${money(p.tvl_usd)}</td><td class="num mult">${p.multiple.toFixed(3)}×</td></tr>`).join('') +
    `</tbody>`;

  // ---------------------------------------------------------------- method panel
  $('mslope').textContent = D.size_curve.slope.toFixed(3);
  $('mr2').textContent = D.size_curve.r2.toFixed(3);
  $('mchain').textContent = `${held.folds} refits across ${held.seeds} seeds produced the odds; the value band is the model's residual, not a market quote.`;
  $('mauc').textContent = held.auc.toFixed(3);
  $('mbrier').textContent = held.brier.toFixed(3);
  $('mfolds').textContent = held.folds;
  $('msource').textContent = `${D.source}, as of ${D.as_of}`;
  $('mfloor').textContent = money(D.floor_usd);
  $('mrows').textContent = D.board_size;
  $('mwatch').textContent = D.watchlist_size;
  $('mledger').textContent = D.ledger.sum;

  drawBoard();
})();
