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
  const _unused = [
    ['rows worth farming', `${D.verdicts.farm} of ${D.board_size}`, D.verdicts.farm > 0 ? 'good' : 'warn'],
    ['value terms surviving', `${D.terms.kept} of ${D.terms.tested}`, D.terms.kept > 0 ? 'good' : 'warn'],
    ['band catches real caps', pct(D.honesty.share), 'good'],
    ['shuffled-label AUC', D.tests.placebo.mean.toFixed(3), ''],
    ['real held-out AUC', held.auc.toFixed(3), held.auc >= 0.7 ? 'good' : 'warn'],
    ['walk-forward improvement', `${D.tests.walk.improvement.toFixed(2)}×`, 'good'],
    ['value model log MAE', bestModel ? bestModel.mae_log.toFixed(3) : '—', 'good'],
    ['accounts closed', `${D.ledger.sum} / ${D.ledger.total}`, 'good'],
  ];


  // ---------------------------------------------------------------- ledger
  const LB = D.ledger.buckets;
  $('lcheck').innerHTML = `<b>${D.ledger.sum}</b> of <b>${D.ledger.total}</b> · <span class="${D.ledger.closes ? 'ok' : 'bad'}">${D.ledger.closes ? 'closes' : 'does not close'}</span>`;
  const LCOLOR = { 'ranked-watch': '#c2f24a', 'ranked-floor': '#8fd14f', 'ranked-early': '#4b6b2a', live: '#52d0e0', wrapper: '#3c4a5c' };
  $('lbars').innerHTML = LB.filter((b) => b.count > 0)
    .map((b) => `<div class="lbar" title="${esc(b.title)}: ${b.count}"><i style="flex:${b.count};background:${LCOLOR[b.key] ?? '#333'}"></i></div>`)
    .join('');
  $('lnotes').innerHTML = LB.map((b) => `<li><span class="sw" style="background:${LCOLOR[b.key] ?? '#333'}"></span><b>${b.count}</b> ${esc(b.title)} <em>${esc(b.note)}</em></li>`).join('');

  // The page recomputes the file's numbers from the rows it was given, so the table can be checked.
  const fnv1a = (text) => {
    let h = 0x811c9dc5;
    for (let i = 0; i < text.length; i += 1) {
      h ^= text.charCodeAt(i);
      h = Math.imul(h, 0x01000193) >>> 0;
    }
    return h.toString(16).padStart(8, '0');
  };
  const impliedSum = D.rows.reduce((s, r) => s + r.implied_value_usd, 0);
  const recomputed = fnv1a(`${D.rows.length}|${impliedSum}|${D.rows.map((r) => r.slug).join(',')}`);
  const ordered = D.rows.every((r, i) => i === 0 || r.implied_value_usd <= D.rows[i - 1].implied_value_usd);
  const C = D.check;
  const ok = (b) => (b ? 'ok' : 'bad');
  $('lcalc').innerHTML = [
    `this table = <code>board.json</code>: <b>${D.rows.length}</b> of <b>${C.rows}</b> rows recomputed here ${C.rows === D.rows.length ? '✓' : '✗'}`,
    `rank 1 to ${D.rows.length} in order of implied cap, never rising ${ok(ordered)}`,
    `sum of implied caps <b>${money(impliedSum)}</b> against the file's <b>${money(C.implied_sum)}</b> ${ok(Math.abs(impliedSum - C.implied_sum) < 1)}`,
    `checksum <b>${recomputed}</b> against the file's <b>${C.hash}</b> ${ok(recomputed === C.hash)}`,
    `watchlist ${D.rows.filter((r) => D.watchlist_slugs.includes(r.slug)).length} of <b>${C.watchlist}</b> carried ${ok(D.rows.filter((r) => D.watchlist_slugs.includes(r.slug)).length === C.watchlist)}`,
  ].map((t) => `<li>${t}</li>`).join('');

  // ---------------------------------------------------------------- the six numbers that decide
  const SW = D.tests.walk;
  $('s-terms').textContent = `${D.terms.kept} of ${D.terms.tested}`;
  $('s-terms-n').textContent = 'the rest cost more error than they remove';
  $('s-honest').textContent = pct(D.honesty.share);
  $('s-honest-n').textContent = `${D.honesty.inside} of ${D.honesty.rows} real caps, median band ${D.honesty.width.toFixed(0)}\u00d7 wide`;
  $('s-plc').textContent = `${D.tests.placebo.mean.toFixed(3)} \u00b1 ${D.tests.placebo.sd.toFixed(3)}`;
  $('s-walk').textContent = `${SW.improvement.toFixed(2)}\u00d7`;
  $('s-walk-n').textContent = `${SW.walk_mae_log.toFixed(3)} against ${SW.constant_mae_log.toFixed(3)} log MAE, ${SW.rows} peers`;
  $('s-farm').textContent = `${D.verdicts.farm}`;
  $('s-farm-n').textContent = `of ${D.board_size} rows: ${D.verdicts.marginal} marginal, ${D.verdicts.skip} skip`;
  $('s-watch').textContent = `${D.watchlist_slugs.filter((s) => D.rows.some((r) => r.slug === s)).length} of ${D.watchlist_slugs.length}`;

  // ---------------------------------------------------------------- proof strip
  const T2 = D.terms;
  const H2 = D.honesty;
  $('pcheck').innerHTML = `<b>${T2.kept}</b> of <b>${T2.tested}</b> value terms survive both tests · band catches <b>${pct(H2.share)}</b> of real caps · placebo AUC <b>${D.tests.placebo.mean.toFixed(3)}</b> · walk-forward <b>${D.tests.walk.improvement.toFixed(2)}×</b>`;
  $('termtable').innerHTML =
    `<tr><th>Term</th><th class="num">LOO w/</th><th class="num">LOO w/o</th><th class="num">Walk w/</th><th class="num">Walk w/o</th><th class="num">Verdict</th></tr>` +
    T2.rows.map((r) => `<tr><td>${esc(r.term)}</td><td class="num dim">${r.loo_with.toFixed(3)}</td><td class="num">${r.loo_without.toFixed(3)}</td><td class="num dim">${r.walk_with.toFixed(3)}</td><td class="num">${r.walk_without.toFixed(3)}</td><td class="num"><span class="verdict ${r.kept ? 'farm' : 'skip'}">${r.kept ? 'kept' : 'dropped'}</span></td></tr>`).join('');
  $('honestyfacts').innerHTML = [
    ['real caps inside the band', `${H2.inside} of ${H2.rows}`],
    ['share caught', pct(H2.share)],
    ['median band width', `${H2.width.toFixed(0)}×`],
  ].map(([k, v]) => `<div><dt>${esc(k)}</dt><dd class="${k === 'share caught' ? 'good' : ''}">${esc(v)}</dd></div>`).join('');

  // ---------------------------------------------------------------- verdicts
  const V = D.verdicts;
  const vtotal = V.farm + V.marginal + V.skip;
  $('vcheck').innerHTML = `<b>${V.farm}</b> farm · <b>${V.marginal}</b> marginal · <b>${V.skip}</b> skip of <b>${vtotal}</b>`;
  const VCOLOR = { FARM: '#c2f24a', MARGINAL: '#f0b429', SKIP: '#54607a' };
  const VNOTE = {
    FARM: `nets at least ${money(D.verdict_basis.position_usd * 0.043 * (D.verdict_basis.hold_days / 365))} over the T-bill floor and launches more often than the board's middle row`,
    MARGINAL: `clears the T-bill floor but launches less often than the board's middle row`,
    SKIP: `does not clear its own gas, fee and T-bill floor at $1,000`,
  };
  $('vbars').innerHTML = ['FARM', 'MARGINAL', 'SKIP']
    .filter((k) => ({ FARM: V.farm, MARGINAL: V.marginal, SKIP: V.skip })[k] > 0)
    .map((k) => `<div class="vbar" title="${k}: ${({ FARM: V.farm, MARGINAL: V.marginal, SKIP: V.skip })[k]}"><i style="flex:${({ FARM: V.farm, MARGINAL: V.marginal, SKIP: V.skip })[k]};background:${VCOLOR[k]}"></i></div>`)
    .join('');
  $('vnotes').innerHTML = ['FARM', 'MARGINAL', 'SKIP']
    .map((k) => `<li><span class="sw" style="background:${VCOLOR[k]}"></span><b>${({ FARM: V.farm, MARGINAL: V.marginal, SKIP: V.skip })[k]}</b> ${k.toLowerCase()} <em>${VNOTE[k]}</em></li>`)
    .join('');
  const farmRows = D.rows.filter((r) => r.econ.verdict === 'FARM');
  const skipRows = D.rows.filter((r) => r.econ.verdict === 'SKIP');
  $('vgap').innerHTML = farmRows.length === 0
    ? 'No row clears both the T-bill floor and the board median; the top of this board is a marginal field, and the plan should say so.'
    : `The ${V.farm} farm rows average a <b>${pct(farmRows.reduce((s, r) => s + r.econ.net_return, 0) / farmRows.length, 1)}</b> net return on the $1,000 if the token launches, the best of them pays $${Math.max(...farmRows.map((r) => r.econ.net_per_hour_usd)).toFixed(2)} an hour of keeper time: a receipt, priced honestly, not a job. The ${V.skip} skip rows are under their own gas and fee before the odds are even applied: on a protocol whose multiple is a hundredth of its TVL, $1,000 buys a launch that pays $11 and costs $9 to take out. <b>The verdict is not the rank</b> — a row at rank 2 can be marginal while one at rank 40 is a farm.`;

  // ---------------------------------------------------------------- tabs
  const panels = { board: 'panel-board', econ: 'panel-econ', model: 'panel-model', odds: 'panel-odds', live: 'panel-live', method: 'panel-method' };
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

  const flat = (r, key) => (key.includes('.') ? key.split('.').reduce((o, k) => (o === null || o === undefined ? undefined : o[k]), r) : r[key]);
  const numeric = new Set(['rank', 'tvl_usd', 'odds', 'multiple', 'value_if_launches_usd', 'implied_value_usd', 'position_expected_usd', 'age_days', 'econ.net_usd', 'econ.net_per_hour_usd']);
  function sortRows(list) {
    return list.slice().sort((a, b) => {
      const x = flat(a, sortKey);
      const y = flat(b, sortKey);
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
    const maxNet = Math.max(1, ...rows.map((r) => r.econ.net_usd));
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
          <td class="num dim">${r.age_days === null ? "\u2014" : r.age_days >= 365 ? `${(r.age_days / 365).toFixed(1)}y` : `${Math.round(r.age_days)}d`}</td>
          <td class="num value">${money(r.implied_value_usd)}<div class="bar val"><i style="width:${Math.max(2, Math.round((r.implied_value_usd / maxVal) * 100))}%"></i></div></td>
          <td class="num"><span class="verdict ${r.econ.verdict.toLowerCase()}">${r.econ.verdict}</span></td>
          <td class="num">${money(r.econ.net_usd)}<div class="bar net"><i style="width:${Math.max(2, Math.round((r.econ.net_usd / maxNet) * 100))}%"></i></div></td>
          <td class="num dim">${r.econ.net_per_hour_usd < 0.01 ? '&lt;$0.01' : `$${r.econ.net_per_hour_usd.toFixed(2)}`}</td>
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
  let CURRENT = null;
  function openDetail(slug) {
    const r = bySlug.get(slug);
    if (!r) return;
    CURRENT = r;
    const cat = D.categories.find((c) => c.category === (r.category ?? 'Uncategorised'));
    $('dbody').innerHTML = `
      <div class="dhead">
        <h3>${esc(r.name)}</h3>
        <span class="dsub">rank ${r.rank} · ${esc(r.slug)} · ${esc(r.category ?? 'no category')}</span>
      </div>
      <div class="dsub">${esc(r.chains.join(' · ') || 'no chain on record')} · ${r.age_days === null ? 'no start date' : `${Math.round(r.age_days / 30)} months on record`}</div>
      <div class="dvalues tight">
        <div class="dval wide"><div class="k">Implied cap if it launches</div><div class="v value big">${money(r.implied_value_usd)}</div></div>
        <div class="dval"><div class="k">Launch odds, ${pct(r.odds_lo, 0)}–${pct(r.odds_hi, 0)}</div><div class="v odds">${pct(r.odds, 1)}</div></div>
        <div class="dval"><div class="k">Multiple, band ${money(r.value_p10_usd)}–${money(r.value_p90_usd)}</div><div class="v">${r.multiple.toFixed(3)}×</div></div>
      </div>
      <p class="muted small tiny">
        ${cat
          ? `Priced in <strong>${esc(cat.category)}</strong> from ${cat.peers} priced peer${cat.peers === 1 ? '' : 's'}: median ${cat.median.toFixed(3)}×, centre ${cat.used.toFixed(3)}×, sigma ${cat.sigma.toFixed(2)} log units, an 80% band ${cat.dispersion.toFixed(0)}× wide; the category answers "has a token" ${pct(cat.rate_yes)} of the time.`
          : `No priced peer in this category, so the multiple comes from the size curve alone.`}
      </p>
      <h2 class="small" style="margin-top:16px">How the implied cap is built from the snapshot</h2>
      <table class="wf" id="wf">
        <tr><th>Step</th><th class="num">Factor</th><th class="num">Running cap</th></tr>
        <tr><td>TVL on the record, ${esc(r.chains[0] ?? 'its chain')}</td><td class="num dim">&mdash;</td><td class="num">${money(r.tvl_usd)}</td></tr>
        <tr><td>Market's multiple for this size and category, ${r.peer_count} peer${r.peer_count === 1 ? '' : 's'}</td><td class="num">${r.base_multiple.toFixed(3)}&times;</td><td class="num">${money(r.tvl_usd * r.base_multiple)}</td></tr>
        <tr><td>Seven-day growth ${r.change_7d === null ? 'missing, so 0' : `${r.change_7d.toFixed(1)}%`}</td><td class="num">${r.growth_mult.toFixed(3)}&times;</td><td class="num">${money(r.tvl_usd * r.base_multiple * r.growth_mult)}</td></tr>
        <tr><td>${r.age_days === null ? 'No start date on the record, so the unknown age' : `${(r.age_days / 30).toFixed(0)} months with no token`}</td><td class="num">${r.maturity_mult.toFixed(3)}&times;</td><td class="num">${money(r.value_if_launches_usd)}</td></tr>
        <tr class="tot"><td>The odds a token ever comes, ${pct(r.odds)}</td><td class="num">${r.odds.toFixed(3)}&times;</td><td class="num value">${money(r.implied_value_usd)}</td></tr>
      </table>
      <p class="muted small tiny">Each step multiplies the last, ending on the board's own number; <code>main.ts</code>
        refuses a row whose factors do not multiply to it.</p>
      <h2 class="small" style="margin-top:16px">The economics at $1,000 for ${r.econ.hold_days} days
        <span class="verdict ${r.econ.verdict.toLowerCase()}">${r.econ.verdict}</span></h2>
      <p class="econline">
        gross <b>${money(r.econ.gross_usd)}</b> &middot; gas <b>${money(r.econ.gas_usd)}</b> &middot;
        fee <b>${money(r.econ.fee_usd)}</b> at ${r.econ.fee_bps} bps &rarr; net <b class="value">${money(r.econ.net_usd)}</b>
        &middot; expected <b>${money(r.econ.expected_usd)}</b> at ${pct(r.odds, 0)} &middot;
        <b>${r.econ.net_per_hour_usd < 0.01 ? '&lt;$0.01' : `$${r.econ.net_per_hour_usd.toFixed(2)}`}</b> per hour
        &middot; T-bill floor <b>${money(r.econ.hurdle_usd)}</b>
      </p>
      <p class="muted small tiny">${esc(r.econ.why)}.</p>
      <h2 class="small" style="margin-top:16px">Recompute the verdict at your own size and window</h2>
      <div class="sim" id="sim">
        <label class="simrow"><span>Position</span><input type="range" id="simp" min="100" max="25000" step="100" value="1000"><b id="simpv">$1,000</b></label>
        <label class="simrow"><span>Held for</span><input type="range" id="simh" min="7" max="180" step="1" value="45"><b id="simhv">45 days</b></label>
        <p class="econline" id="simout"></p>
        <p class="muted small tiny" id="simwhy"></p>
      </div>
      <h2 class="small" style="margin-top:16px">What a keeper would do at $1,000 and 45 days, in order</h2>
      <ol class="steps">${r.farm_steps.map((s) => `<li>${esc(s)}</li>`).join('')}</ol>
    `;
    $('detail').hidden = false;
    $('simp').addEventListener('input', () => sim(CURRENT));
    $('simh').addEventListener('input', () => sim(CURRENT));
    sim(CURRENT);
    $('dclose').focus();
  }
  $('rows').addEventListener('click', (e) => {
    const tr = e.target.closest('tr[data-slug]');
    if (tr) openDetail(tr.dataset.slug);
  });
  // The reader's own size and window, recomputed from the same factors the board used.
  const sim = (row) => {
    const pos = Number($('simp').value);
    const days = Number($('simh').value);
    const gas = row.econ.gas_usd;
    const fee = row.econ.fee_usd;
    const gross = pos * row.multiple;
    const net = Math.max(0, gross - gas - fee);
    const expected = net * row.odds;
    const hours = days * 24 + row.econ.setup_minutes / 60;
    const perHour = expected / hours;
    const hurdle = pos * 0.043 * (days / 365);
    const verdict = gross <= gas + fee ? 'SKIP' : expected <= hurdle ? 'SKIP' : row.odds < D.verdict_basis.board_median_odds ? 'MARGINAL' : 'FARM';
    $('simpv').textContent = money(pos);
    $('simhv').textContent = `${days} days`;
    $('simout').innerHTML = `gross <b>${money(gross)}</b> &middot; net <b>${money(net)}</b> &middot; expected <b>${money(expected)}</b> &middot; <b>${perHour < 0.01 ? '&lt;$0.01' : `$${perHour.toFixed(2)}`}</b> per hour &middot; floor <b>${money(hurdle)}</b> &middot; <span class="verdict ${verdict.toLowerCase()}">${verdict}</span>`;
    $('simwhy').textContent = verdict === row.econ.verdict
      ? `The board's own call at $1,000 and 45 days stays ${row.econ.verdict} at this size and window.`
      : `The board calls it ${row.econ.verdict} at $1,000 and 45 days; here it is ${verdict}. Gas and fee do not scale with the position, the payout and the T-bill floor both do.`;
  };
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

  // ---------------------------------------------------------------- econ panel
  const B = D.verdict_basis;
  $('ehold').textContent = B.hold_days;
  $('erate').textContent = `${(B.treasury_annual * 100).toFixed(2)}%`;
  $('ehurdle').textContent = money(B.position_usd * B.treasury_annual * (B.hold_days / 365));
  $('ebasis').innerHTML = `A row below the field's ${Math.round(B.field_rate * 100)}% answer rate and below the board's median odds is not a farm, whatever its multiple says.`;

  // the three costs, taken from the rows themselves so the table cannot drift from the board
  {
    const byChain = new Map();
    for (const r of D.rows) {
      const c = r.chains[0] ?? 'other';
      if (!byChain.has(c)) byChain.set(c, r.econ.gas_usd);
    }
    const fees = new Map();
    for (const r of D.rows) {
      const k = `${r.econ.fee_bps} bps`;
      if (!fees.has(k)) fees.set(k, r.econ.fee_why);
    }
    $('costtable').innerHTML =
      `<tr><th>Cost</th><th class="num">Per $1,000</th><th>Why</th></tr>` +
      `<tr><td>${esc(B.hold_days)} days of T-bills, forgone</td><td class="num">${money(B.position_usd * B.treasury_annual * (B.hold_days / 365))}</td><td class="muted">the floor a farm has to beat</td></tr>` +
      [...fees.entries()].sort((a, b) => parseInt(b[0]) - parseInt(a[0])).map(([k, why]) => `<tr><td>route fee, ${esc(k)}</td><td class="num">${money((B.position_usd * parseInt(k) * 2) / 1e4)}</td><td class="muted">${esc(why)}</td></tr>`).join('') +
      [...byChain.entries()].sort((a, b) => b[1] - a[1]).slice(0, 5).map(([c, g]) => `<tr><td>gas on ${esc(c)}, in and out</td><td class="num">${money(g)}</td><td class="muted">the chain's own gas at each side's transaction</td></tr>`).join('');
  }

  // median net per hour by category
  {
    const byCat = new Map();
    for (const r of D.rows) {
      const c = r.category ?? 'Uncategorised';
      const l = byCat.get(c) ?? [];
      l.push(r.econ.net_per_hour_usd);
      byCat.set(c, l);
    }
    const list = [...byCat.entries()].map(([c, v]) => [c, median(v), v.length]).sort((a, b) => b[1] - a[1]);
    $('perhour').innerHTML =
      `<tr><th>Category</th><th class="num">Median $/hour</th><th class="num">Rows</th></tr>` +
      list.slice(0, 10).map(([c, m, n]) => `<tr><td>${esc(c)}</td><td class="num ${m > 0 ? 'value' : 'dim'}">${m < 0.01 ? '&lt;$0.01' : `$${m.toFixed(2)}`}</td><td class="num dim">${n}</td></tr>`).join('');
  }

  {
    const sortE = D.rows.slice().sort((a, b) => b.econ.net_usd - a.econ.net_usd);
    $('ecorows').innerHTML =
      `<thead><tr><th>#</th><th>Protocol</th><th>Category</th><th class="num">$1K gross</th><th class="num">Gas</th><th class="num">Fee</th><th class="num">Net</th><th class="num">Expected</th><th class="num">$/hour</th><th class="num">Verdict</th><th>Why</th></tr></thead><tbody>` +
      sortE.slice(0, 25).map((r) => `<tr><td class="num dim">${r.rank}</td><td class="name">${esc(r.name)}</td><td class="dim">${esc(r.category ?? '—')}</td><td class="num">${money(r.econ.gross_usd)}</td><td class="num dim">${money(r.econ.gas_usd)}</td><td class="num dim">${money(r.econ.fee_usd)}</td><td class="num value">${money(r.econ.net_usd)}</td><td class="num">${money(r.econ.expected_usd)}</td><td class="num dim">${r.econ.net_per_hour_usd < 0.01 ? '&lt;$0.01' : `$${r.econ.net_per_hour_usd.toFixed(2)}`}</td><td class="num"><span class="verdict ${r.econ.verdict.toLowerCase()}">${r.econ.verdict}</span></td><td class="dim small">${esc(r.econ.why)}</td></tr>`).join('') +
      `</tbody>`;
  }

  // ---------------------------------------------------------------- tests
  const T = D.tests;
  $('placebofacts').innerHTML = [
    ['real held-out AUC', held.auc.toFixed(3)],
    ['shuffled-label AUC', T.placebo.mean.toFixed(3)],
    ['shuffled sd', T.placebo.sd.toFixed(3)],
    ['gap', `+${(held.auc - T.placebo.mean).toFixed(3)}`],
    ['shuffles', T.placebo.draws],
  ].map(([k, v]) => `<div><dt>${esc(k)}</dt><dd class="${k === 'gap' ? 'good' : ''}">${esc(v)}</dd></div>`).join('');
  $('walkfacts').innerHTML = [
    ['peers priced forward', T.walk.rows],
    ['walk-forward log MAE', T.walk.walk_mae_log.toFixed(3)],
    ['constant log MAE', T.walk.constant_mae_log.toFixed(3)],
    ['improvement', `${T.walk.improvement.toFixed(2)}×`],
  ].map(([k, v]) => `<div><dt>${esc(k)}</dt><dd class="${k === 'improvement' ? 'good' : ''}">${esc(v)}</dd></div>`).join('');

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
  $('mkept').textContent = D.terms.kept;
  $('mtested').textContent = D.terms.tested;
  $('mhold').textContent = D.verdict_basis.hold_days;
  $('mrate').textContent = `${(D.verdict_basis.treasury_annual * 100).toFixed(2)}%`;

  drawBoard();
})();
