// The radar's page. Every byte it shows comes from window.RADAR, which main.ts writes from the sealed
// snapshot beside dashboard/. No network, no framework, no fetch.
//
// The page recomputes each row's implied value with the same arithmetic main.ts used and prints the
// derivation in the drawer, so the model's claim and the board's numbers are visibly the same code.
// It also prints the interval and the out-of-sample hit rate the interval was measured against: a
// single number with no error bar is the thing this page exists to replace.
(function () {
  'use strict';

  var D = window.RADAR;
  var app = {
    q: '',
    category: 'all',
    scope: 'all',
    minValue: 0,
    sort: 'rank',
    dir: 1,
    open: null
  };

  var CAT = D.categories || [];
  var PEERS = D.peers || [];
  var WATCH = new Set(D.watchlist_slugs || []);
  var FIELD = D.field_median;
  var usd = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', maximumFractionDigits: 0 });

  function money(n) {
    if (n === null || n === undefined || !isFinite(n)) return 'n/a';
    if (Math.abs(n) >= 1e12) return '$' + (n / 1e12).toFixed(2) + 'T';
    if (Math.abs(n) >= 1e9) return '$' + (n / 1e9).toFixed(2) + 'B';
    if (Math.abs(n) >= 1e6) return '$' + (n / 1e6).toFixed(1) + 'M';
    if (Math.abs(n) >= 1e3) return '$' + Math.round(n / 1e3) + 'K';
    return usd.format(n);
  }

  function pct(n) {
    if (n === null || n === undefined || !isFinite(n)) return 'n/a';
    return (n > 0 ? '+' : '') + n.toFixed(2) + '%';
  }

  function mult(n) {
    if (n === null || n === undefined || !isFinite(n)) return 'n/a';
    if (n >= 1000) return Math.round(n) + '×';
    if (n >= 10) return n.toFixed(1) + '×';
    return n.toFixed(3) + '×';
  }

  function age(days) {
    if (days === null || days === undefined) return 'unknown';
    if (days >= 365) return (days / 365).toFixed(1) + 'y';
    return Math.max(0, Math.round(days)) + 'd';
  }

  function basisFor(category) {
    var key = category === null || category === undefined ? 'Uncategorised' : category;
    for (var i = 0; i < CAT.length; i++) if (CAT[i].category === key) return CAT[i];
    return null;
  }

  // The size curve: what a protocol of a given TVL is worth, fitted on the priced field.
  function atSize(tvl) {
    var S = D.size_curve;
    return S.intercept + S.slope * (Math.log(tvl) - S.median_log_tvl);
  }

  // The model, exactly as lib/model.ts runs it: the category's own median, weighted by how many peers
  // it has, and the size curve carrying the rest.
  function derive(row) {
    var b = basisFor(row.category);
    var w = b === null ? 0 : b.weight;
    var centre = b === null ? atSize(row.tvl_usd) : w * b.peer_median + (1 - w) * atSize(row.tvl_usd);
    var sigma = b === null ? D.sigma : b.sigma;
    var peers = b === null ? 0 : b.peers;
    var growth = Math.min(D.model.growth_cap, Math.max(D.model.growth_floor, row.change_7d === null || row.change_7d === undefined ? 0 : row.change_7d));
    var growthMult = 1 + (growth / 100) * D.model.growth_weight;
    var ageDays = row.age_days === null || row.age_days === undefined ? D.model.unknown_age_days : row.age_days;
    var maturity = D.model.maturity_floor + (Math.min(Math.max(ageDays, 0), D.model.maturity_days) / D.model.maturity_days) * D.model.maturity_range;
    var scale = growthMult * maturity;
    var lo = Math.exp(centre - D.model.z80 * sigma);
    var hi = Math.exp(centre + D.model.z80 * sigma);
    var mult = Math.min(D.model.max_multiple, Math.max(D.model.min_multiple, Math.exp(centre)));
    return {
      multiple: mult,
      centre: centre,
      sigma: sigma,
      peers: peers,
      weight: w,
      growth: growth,
      growthMult: growthMult,
      maturity: maturity,
      implied: Math.max(1, Math.round(row.tvl_usd * mult * scale)),
      p10: Math.max(1, Math.round(row.tvl_usd * Math.min(Math.exp(centre - D.model.z80 * sigma), mult) * scale)),
      p90: Math.max(1, Math.round(row.tvl_usd * Math.max(Math.exp(centre + D.model.z80 * sigma), mult) * scale)),
      lo: lo,
      hi: hi
    };
  }

  function el(tag, attrs) {
    var node = document.createElement(tag);
    if (attrs) {
      for (var k in attrs) {
        var v = attrs[k];
        if (v === null || v === undefined) continue;
        if (k === 'class') node.className = v;
        else if (k === 'text') node.textContent = v;
        else if (k.slice(0, 2) === 'on') node.addEventListener(k.slice(2), v);
        else node.setAttribute(k, v);
      }
    }
    for (var i = 2; i < arguments.length; i++) {
      var c = arguments[i];
      if (c === null || c === undefined) continue;
      if (Array.isArray(c)) c.forEach(function (x) { if (x) node.appendChild(x); });
      else if (typeof c === 'string') node.appendChild(document.createTextNode(c));
      else node.appendChild(c);
    }
    return node;
  }

  function stamp() {
    var box = document.getElementById('stamp');
    [
      ['snapshot', D.as_of],
      ['rows', String(D.board_size)],
      ['priced peers', String(D.priced_count)],
      ['field median', mult(FIELD)],
      ['model', D.model_version]
    ].forEach(function (p) {
      box.appendChild(el('div', null, el('dt', { text: p[0] }), el('dd', { text: p[1] })));
    });
  }

  // The comparison panel: every model asked to price the same held-out peers. This is the panel that
  // decides whether the board's arithmetic is better than a constant, and it is printed before the board.
  // The comparison panel: every model asked to price the same held-out peers. This is the panel that
  // decides whether the board's arithmetic is better than a constant, and it is printed before the board.
  // The blend's edge over the size curve alone is reported even though it is small: a dashboard that
  // claims only wins is not measuring anything.
  function calibration() {
    var V = D.validation;
    var winner = V.models[V.models.length - 1];
    var vsCat = V.vs_category;
    var vsSize = V.vs_size;
    document.getElementById('calib-headline').textContent = winner.mae_log.toFixed(2);
    document.getElementById('calib-sub').textContent =
      'log units, held out · ' + vsCat.delta_log.toFixed(2) + ' better than category-only (90% ' + vsCat.lo.toFixed(2) + '–' + vsCat.hi.toFixed(2) + ')';
    document.getElementById('calib-body').textContent =
      'Each of the ' + V.rows + ' priced protocols in a category of three or more is priced by five models fitted without it: ' +
      'a constant 1x, the field median, the size curve alone, the category median alone, and this board\'s blend. ' +
      'Absolute error is on log(market cap / TVL), so 0.69 is a factor of two. The blend beats the category median it replaced on ' +
      Math.round(vsCat.share * 100) + ' of every 100 held-out peers, and the size curve it replaced by ' + Math.round(vsSize.share * 100) +
      ': the category adds ' + vsSize.delta_log.toFixed(2) + ' log units on top of size, against a 90% interval that reaches ' + vsSize.lo.toFixed(2) +
      ', so the honest reading is that size does nearly all the work and the category corrects it.';
    var box = document.getElementById('model-table');
    var best = Math.min.apply(null, V.models.map(function (m) { return m.mae_log; }));
    V.models.forEach(function (m) {
      var cell = el('div', { class: 'model-cell' + (m.mae_log === best ? ' win' : '') },
        el('b', { text: m.title }),
        el('span', { class: 'mae', text: m.mae_log.toFixed(3) + ' MAE' }),
        el('span', { text: 'median ' + m.median_log.toFixed(2) }),
        el('span', { text: 'within 2×: ' + Math.round(m.within_2x * 100) + '%' }),
        el('span', { text: 'within 4×: ' + Math.round(m.within_4x * 100) + '%' })
      );
      cell.appendChild(el('i', { style: 'width:' + Math.round((m.mae_log / V.models[0].mae_log) * 100) + '%' }));
      box.appendChild(cell);
    });
    var S = D.size_curve;
    box.appendChild(el('div', { class: 'size-note' },
      'size curve: log multiple = ' + S.intercept.toFixed(2) + (S.slope < 0 ? ' − ' : ' + ') + Math.abs(S.slope).toFixed(3) + ' × (log TVL − ' + S.median_log_tvl.toFixed(2) + ')',
      el('span', { text: '90% slope ' + S.lo.toFixed(2) + ' to ' + S.hi.toFixed(2) + ' · R² ' + S.r2.toFixed(2) + ' on ' + S.rows + ' priced peers · Spearman −0.44 with log multiple' })
    ));
  }

  function method() {
    var S = D.size_curve;
    document.getElementById('method-body').textContent =
      'A protocol with no token has no market cap, so its launch value is read off the ' + D.priced_count +
      ' protocols in the ' + D.as_of + ' snapshot that do: each a market cap over its TVL. Two patterns are measured from them. ' +
      'Size: across ' + S.rows + ' priced peers, log market cap over TVL falls ' + Math.abs(S.slope).toFixed(2) +
      ' per log of TVL (R² ' + S.r2.toFixed(2) + '), so a $2B vault is worth a fraction of a $20M one. ' +
      'Category: within a category the median multiple is still information, so it is weighted by how many peers the category has against the size curve. ' +
      'Everything is in log space, because the multiple runs from 0.004× to 30× here. The watchlist is a floor, never a ceiling: ' +
      D.early_size + ' rows rank protocols below it.';
    document.getElementById('formula').textContent =
      'logR      = ln(mcap / tvl)                          over ' + D.priced_count + ' priced peers\n' +
      'size(t)   = ' + S.intercept.toFixed(3) + (S.slope < 0 ? ' − ' : ' + ') + Math.abs(S.slope).toFixed(3) + ' × (ln t − ' + S.median_log_tvl.toFixed(3) + ')    fitted by OLS, 90% slope ' + S.lo.toFixed(2) + '…' + S.hi.toFixed(2) + '\n' +
      'w         = n / (n + ' + D.model.size_shrink + ')                    n = the category\'s priced peers\n' +
      'centre    = w × median(logR | category) + (1 − w) × size(tvl)      t = this row\'s TVL\n' +
      'sigma     = sd(logR − centre)                     within categories of 3+ = ' + D.sigma.toFixed(3) + '\n' +
      'sigmaEff  = sigma × sqrt(1 + 1/(n + 2))\n' +
      'multiple  = clamp(exp(centre), ' + D.model.min_multiple + ', ' + D.model.max_multiple + ')\n' +
      'p10, p90  = exp(centre ∓ ' + D.model.z80 + ' × sigmaEff)\n' +
      'growth    = 1 + clamp(change_7d, ' + D.model.growth_floor + ', ' + D.model.growth_cap + ')/100 × ' + D.model.growth_weight + '\n' +
      'maturity  = ' + D.model.maturity_floor + ' + min(age_days, ' + D.model.maturity_days + ')/' + D.model.maturity_days + ' × ' + D.model.maturity_range + '\n' +
      'implied   = round(tvl × multiple × growth × maturity)\n' +
      'payoff    = capital × multiple × growth × maturity   (capital is deposited, not spent)\n' +
      'breakeven = gas / (capital × growth × maturity)      the multiple at which the launch repays gas';
    var basis = document.getElementById('basis');
    CAT.forEach(function (c) {
      basis.appendChild(el('div', { class: 'basis-cell' },
        el('b', { text: c.category }),
        el('span', null, c.peers + ' priced peer' + (c.peers === 1 ? '' : 's') + ' · median ' + (c.median === null ? 'n/a' : mult(c.median)) + ' · weight ' + c.weight.toFixed(2)),
        el('span', null, 'priced at ', el('em', { text: mult(c.used) }), ' · band ' + mult(c.p10) + '–' + mult(c.p90)),
        el('span', null, 'spread ', el('em', { text: mult(c.dispersion) }), ' · ' + Math.round(c.win_share * 100) + '% at 1× or better')
      ));
    });
  }

  function basisToggle() {
    var btn = document.getElementById('basis-toggle');
    var box = document.getElementById('basis');
    btn.textContent = 'show the ' + CAT.length + ' category multiples';
    btn.addEventListener('click', function () {
      var open = box.hidden;
      box.hidden = !open;
      btn.setAttribute('aria-expanded', String(open));
      btn.textContent = (open ? 'hide' : 'show') + ' the ' + CAT.length + ' category multiples';
    });
  }

  function filters() {
    var select = document.getElementById('category');
    select.appendChild(el('option', { value: 'all', text: 'All categories' }));
    var seen = {};
    D.rows.forEach(function (r) {
      var c = r.category || 'Uncategorised';
      if (seen[c]) return;
      seen[c] = true;
      select.appendChild(el('option', { value: c, text: c }));
    });
    select.addEventListener('change', function () { app.category = select.value; toHash(); draw(); });
    var q = document.getElementById('q');
    q.addEventListener('input', function () { app.q = q.value; toHash(); draw(); });
    document.getElementById('scope').addEventListener('change', function (e) { app.scope = e.target.value; toHash(); draw(); });
    document.getElementById('minvalue').addEventListener('change', function (e) { app.minValue = Number(e.target.value); toHash(); draw(); });
    Array.prototype.forEach.call(document.querySelectorAll('[data-sort]'), function (btn) {
      btn.addEventListener('click', function () {
        var key = btn.getAttribute('data-sort');
        if (app.sort === key) app.dir = -app.dir;
        else { app.sort = key; app.dir = 1; }
        toHash();
        draw();
      });
    });
  }

  function selected() {
    var q = app.q.trim().toLowerCase();
    return D.rows.filter(function (r) {
      if (app.scope === 'watchlist' && !WATCH.has(r.slug)) return false;
      if (app.scope === 'early' && WATCH.has(r.slug)) return false;
      if (app.minValue > 0 && r.implied_value_usd < app.minValue) return false;
      if (app.category !== 'all' && (r.category || 'Uncategorised') !== app.category) return false;
      if (!q) return true;
      return (r.name + ' ' + r.slug + ' ' + (r.category || '') + ' ' + r.chains.join(' ')).toLowerCase().indexOf(q) >= 0;
    });
  }

  function order(list) {
    var key = app.sort;
    return list.slice().sort(function (a, b) {
      var av, bv;
      if (key === 'name') { av = a.name.toLowerCase(); bv = b.name.toLowerCase(); }
      else if (key === 'category') { av = (a.category || '').toLowerCase(); bv = (b.category || '').toLowerCase(); }
      else if (key === 'tvl') { av = a.tvl_usd; bv = b.tvl_usd; }
      else if (key === 'change') { av = a.change_7d === null ? -Infinity : a.change_7d; bv = b.change_7d === null ? -Infinity : b.change_7d; }
      else if (key === 'age') { av = a.age_days === null ? Infinity : a.age_days; bv = b.age_days === null ? Infinity : b.age_days; }
      else if (key === 'multiple') { av = a.multiple; bv = b.multiple; }
      else if (key === 'spread') { av = a.implied_p90_usd / a.implied_p10_usd; bv = b.implied_p90_usd / b.implied_p10_usd; }
      else if (key === 'odds') { av = a.economics.win_share; bv = b.economics.win_share; }
      else if (key === 'implied') { av = a.implied_value_usd; bv = b.implied_value_usd; }
      else if (key === 'rankband') { av = a.rank_p90 - a.rank_p10; bv = b.rank_p90 - b.rank_p10; }
      else { av = a.rank; bv = b.rank; }
      if (av < bv) return -app.dir;
      if (av > bv) return app.dir;
      return a.rank - b.rank;
    });
  }

  function bandCell(row) {
    var wide = row.implied_p90_usd / Math.max(row.implied_p10_usd, 1);
    return el('td', { class: 'num band' + (wide >= 100 ? ' wide' : '') },
      el('span', { class: 'lo', text: money(row.implied_p10_usd) }),
      el('span', { class: 'sep', text: ' – ' }),
      el('span', { class: 'hi', text: money(row.implied_p90_usd) })
    );
  }

  function draw() {
    var list = order(selected());
    var body = document.getElementById('rows');
    body.textContent = '';
    document.getElementById('count').textContent = list.length + ' of ' + D.rows.length + ' rows shown · sorted by ' + app.sort + (app.dir < 0 ? ' descending' : ' ascending');
    Array.prototype.forEach.call(document.querySelectorAll('[data-sort]'), function (b) {
      b.parentNode.className = b.parentNode.className.replace(' on', '');
      if (b.getAttribute('data-sort') === app.sort) b.parentNode.className += ' on';
    });
    if (list.length === 0) {
      body.appendChild(el('tr', null, el('td', { colspan: '9', class: 'mono', text: 'No row matches these filters.' })));
      return;
    }
    var frag = document.createDocumentFragment();
    list.forEach(function (r) {
      var d = derive(r);
      var span = r.rank_p90 - r.rank_p10;
      var tr = el('tr', { tabindex: '0', onclick: function () { open(r.slug); }, onkeydown: function (e) { if (e.key === 'Enter') open(r.slug); } },
        el('td', { class: 'num rank' }, String(r.rank),
          el('small', { class: 'rankband', text: (span >= 2 ? '±' + Math.round(span / 2) : '±0') })),
        el('td', { class: 'name' }, r.name, el('small', { text: r.slug })),
        el('td', null, el('span', { class: 'tag' + (WATCH.has(r.slug) ? ' wl' : ''), text: r.category || 'uncategorised' })),
        el('td', { class: 'num mono', text: money(r.tvl_usd) }),
        el('td', { class: 'num' }, el('span', { class: 'tag ' + (r.change_7d === null ? '' : r.change_7d >= 0 ? 'up' : 'down'), text: r.change_7d === null ? 'n/a' : pct(r.change_7d) })),
        el('td', { class: 'num mono', text: age(r.age_days) }),
        el('td', { class: 'num' }, el('span', { class: 'tag' + (d.peers < 3 ? ' thin' : ''), text: mult(d.multiple) + ' · ' + d.peers })),
        el('td', { class: 'num' }, el('span', { class: 'tag odds' + (r.economics.win_share === 0 ? ' zero' : '') + (r.economics.win_share >= 0.5 ? ' good' : '') + (d.peers < 3 ? ' thin' : ''), title: r.economics.win_share + '× draws on ' + d.peers + ' priced peer' + (d.peers === 1 ? '' : 's'), text: Math.round(r.economics.win_share * 100) + '%' })),
        el('td', { class: 'num value' }, el('div', { class: 'val', text: money(r.implied_value_usd) }), bandCell(r))
      );
      frag.appendChild(tr);
    });
    body.appendChild(frag);
  }

  function peersOf(category) {
    return PEERS.filter(function (p) { return (p.category || 'Uncategorised') === (category || 'Uncategorised'); })
      .sort(function (a, b) { return b.tvl_usd - a.tvl_usd; })
      .slice(0, 6);
  }

  function open(slug) {
    var row = null;
    for (var i = 0; i < D.rows.length; i++) if (D.rows[i].slug === slug) { row = D.rows[i]; break; }
    if (row === null) return;
    app.open = slug;
    toHash();
    var d = derive(row);
    var e = row.economics;
    var close = el('button', { class: 'close', type: 'button', text: 'close', onclick: function () { hide(); } });
    var peers = peersOf(row.category);
    var inner = document.getElementById('drawer-inner');
    inner.textContent = '';
    inner.appendChild(el('div', { class: 'drawer-head' },
      el('div', null,
        el('h3', { text: row.name }),
        el('div', { class: 'sub', text: row.slug + ' · ' + (row.category || 'uncategorised') + ' · ' + row.chains.join(', ') + (WATCH.has(row.slug) ? ' · on the watchlist' : ' · below the watchlist floor') })
      ),
      close
    ));
    inner.appendChild(el('dl', { class: 'readout' },
      el('div', { class: 'hi' }, el('dt', { text: 'implied launch value' }), el('dd', { text: money(row.implied_value_usd) })),
      el('div', { class: 'hi' }, el('dt', { text: '80% band' }), el('dd', { text: money(row.implied_p10_usd) + ' – ' + money(row.implied_p90_usd) })),
      el('div', null, el('dt', { text: 'rank of ' + D.rows.length }), el('dd', { text: '#' + row.rank + ' (bootstrap ' + row.rank_p10 + '–' + row.rank_p90 + ')' })),
      el('div', null, el('dt', { text: 'TVL' }), el('dd', { text: money(row.tvl_usd) })),
      el('div', null, el('dt', { text: 'seven-day TVL' }), el('dd', { text: pct(row.change_7d) }))
    ));
    inner.appendChild(el('div', { class: 'derivation' }, el('b', { text: 'value derivation' }), '\n' +
      'category median ' + mult(Math.exp(basisFor(row.category) ? basisFor(row.category).peer_median : 0)) + ' holds weight ' + d.weight.toFixed(2) + ' (' + d.peers + ' priced ' + (d.peers === 1 ? 'peer' : 'peers') + ' in ' + (row.category || 'its category') + ')\n' +
      'size curve for ' + money(row.tvl_usd) + ' of TVL says ' + mult(Math.exp(atSize(row.tvl_usd))) + ', weight ' + (1 - d.weight).toFixed(2) + '\n' +
      'blended multiple ' + mult(d.multiple) + '\n' +
      money(row.tvl_usd) + ' TVL × ' + mult(d.multiple) + '\n' +
      '× ' + d.growthMult.toFixed(3) + ' growth (' + pct(d.growth) + ' clamped)\n' +
      '× ' + d.maturity.toFixed(3) + ' maturity (' + age(row.age_days) + ')\n' +
      '= ' + money(d.implied) + '\n\n' +
      'the multiple itself is uncertain: ' + mult(d.multiple) + ' has a measured σ of ' + d.sigma.toFixed(2) + ' log units,\n' +
      'so the 80% band on the same arithmetic is ' + mult(d.lo) + '–' + mult(d.hi) + ', which is ' + money(d.p10) + '–' + money(d.p90) + ' on this TVL'));
    inner.appendChild(el('div', { class: 'derivation' }, el('b', { text: 'what the position returns' }), '\n' +
      'capital ' + money(e.capital_usd) + ', deposited and later withdrawn, not spent\n' +
      'gas ' + money(e.gas_usd) + ' to enter and exit on ' + (row.chains[0] || 'its chain') + '\n' +
      'payoff at the median multiple  ' + money(e.payoff_median_usd) + '   net ' + money(e.net_median_usd) + '   ROI ' + (e.roi_median * 100).toFixed(1) + '%\n' +
      'payoff across the 80% band     ' + money(e.payoff_p10_usd) + ' – ' + money(e.payoff_p90_usd) + '   ROI low ' + (e.roi_p10 * 100).toFixed(1) + '%\n' +
      'the launch must price at ' + e.breakeven_multiple.toFixed(3) + '× to repay the gas, and ' + Math.round(e.win_share * 100) + ' of every 100\n' +
      'priced peers in this category price at 1× TVL or better, so the deposit is not free money:\n' +
      'it is a lottery whose ticket is the gas and whose odds are the category\'s own record.'));
    if (peers.length > 0) {
      var pairs = el('div', { class: 'pairs' }, el('h4', { text: 'the peers this multiple comes from' }));
      peers.forEach(function (p) {
        pairs.appendChild(el('div', { class: 'pair' }, el('span', { text: p.name }), el('b', { text: mult(p.multiple) + ' · ' + money(p.tvl_usd) })));
      });
      inner.appendChild(pairs);
    }
    var list = el('ol', { class: 'steps' });
    row.farm_steps.forEach(function (s) {
      var parts = s.split(' Cost: ');
      var rest = parts[1] || '';
      var timeAt = rest.indexOf('. Time: ');
      list.appendChild(el('li', null,
        el('span', { class: 'act', text: parts[0] }),
        el('span', { class: 'meta' }, el('b', { text: 'cost' }), ' ' + (timeAt >= 0 ? rest.slice(0, timeAt) : rest) + ' · ', el('b', { text: 'time' }), ' ' + (timeAt >= 0 ? rest.slice(timeAt + 8).replace(/\.$/, '') : 'n/a'))
      ));
    });
    inner.appendChild(el('h4', { class: 'pairs' }, el('h4', { text: 'farm it, step by step' })));
    inner.appendChild(list);
    document.getElementById('drawer').hidden = false;
  }

  function hide() {
    app.open = null;
    toHash();
    document.getElementById('drawer').hidden = true;
  }

  function peerTable() {
    document.getElementById('peer-note').textContent =
      'The ' + D.priced_count + ' protocols in the snapshot that record both a market cap and a TVL. Their multiples are the model\'s only input beyond each protocol\'s own TVL, growth and age. The last column is what this protocol\'s size alone says its multiple should be: where it differs from the market\'s reading, the size curve is what the model leans on for a protocol of that size.';
    var body = document.getElementById('peer-rows');
    PEERS.slice(0, 60).forEach(function (p) {
      body.appendChild(el('tr', null,
        el('td', { class: 'name' }, p.name, el('small', { text: p.slug })),
        el('td', null, el('span', { class: 'tag', text: p.category || 'uncategorised' })),
        el('td', { class: 'num mono', text: money(p.tvl_usd) }),
        el('td', { class: 'num mono', text: money(p.mcap_usd) }),
        el('td', { class: 'num' }, el('span', { class: 'tag' + (p.multiple >= 1 ? ' up' : ''), text: mult(p.multiple) })),
        el('td', { class: 'num size' }, el('span', { class: 'tag', text: mult(Math.exp(atSize(p.tvl_usd))) }))
      ));
    });
  }

  // Deep links: #p=slug opens a protocol, #q= and #category= pre-filter. The page keeps the state in the
  // hash, so a filter or a drawer can be sent to someone, and a link is also how a screenshot of one
  // specific view is taken without a click.
  function fromHash() {
    var h = window.location.hash.replace(/^#/, '');
    if (!h) return;
    var params = new URLSearchParams(h);
    if (params.get('q')) { app.q = params.get('q'); document.getElementById('q').value = app.q; }
    if (params.get('category')) {
      app.category = params.get('category');
      var sel = document.getElementById('category');
      for (var i = 0; i < sel.options.length; i++) if (sel.options[i].value === app.category) sel.selectedIndex = i;
    }
    if (params.get('sort')) {
      app.sort = params.get('sort');
      app.dir = Number(params.get('dir') || 1);
    }
    if (params.get('p')) app.open = params.get('p');
    // #scroll=board puts the table at the top of the viewport, so a screenshot of one view is one link.
    app.scroll = params.get('scroll');
    if (params.get('scope')) {
      app.scope = params.get('scope');
      var sc = document.getElementById('scope');
      for (var j = 0; j < sc.options.length; j++) if (sc.options[j].value === app.scope) sc.selectedIndex = j;
    }
  }

  function toHash() {
    var params = new URLSearchParams();
    if (app.q) params.set('q', app.q);
    if (app.category !== 'all') params.set('category', app.category);
    if (app.scope !== 'all') params.set('scope', app.scope);
    if (app.sort !== 'rank' || app.dir !== 1) { params.set('sort', app.sort); params.set('dir', String(app.dir)); }
    if (app.open) params.set('p', app.open);
    var next = params.toString();
    try { window.history.replaceState(null, '', next ? '#' + next : window.location.pathname); } catch (e) { /* file:// keeps its own history */ }
  }

  document.addEventListener('keydown', function (e) { if (e.key === 'Escape') hide(); });
  document.getElementById('drawer').addEventListener('click', function (e) { if (e.target.id === 'drawer') hide(); });

  stamp();
  calibration();
  method();
  basisToggle();
  filters();
  peerTable();
  fromHash();
  draw();
  if (app.open) open(app.open);
  if (app.scroll) {
    var target = document.getElementById(app.scroll === 'board' ? 'rows' : app.scroll === 'peers' ? 'peer-rows' : 'method');
    if (target) target.scrollIntoView({ block: 'start' });
  }
})();
