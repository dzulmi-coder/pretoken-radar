// The radar's page. Every byte it shows comes from window.RADAR, which main.ts writes from the sealed
// snapshot beside dashboard/. No network, no framework, no fetch. Views are chosen by the query string
// (?view=board|model|detail), so one link is one screenshot with no clicks.
(function () {
  'use strict';

  var D = window.RADAR;
  var ROWS = D.rows || [];
  var LIVE = D.live || [];
  var CATS = D.categories || [];
  var PEERS = D.peers || [];
  var WATCH = {};
  (D.watchlist_slugs || []).forEach(function (s) { WATCH[s] = true; });
  var M = D.model;

  var P = new URLSearchParams(window.location.search);
  var state = {
    view: P.get('view') || 'board',
    status: P.get('status') || 'pre',
    category: P.get('category') || 'all',
    q: P.get('q') || '',
    sort: P.get('sort') || 'rank',
    dir: P.get('dir') === '-1' ? -1 : 1,
    slug: P.get('slug') || ''
  };

  function money(n) {
    if (n === null || n === undefined || !isFinite(n)) return '—';
    var a = Math.abs(n);
    if (a >= 1e12) return '$' + (n / 1e12).toFixed(2) + 'T';
    if (a >= 1e9) return '$' + (n / 1e9).toFixed(2) + 'B';
    if (a >= 1e6) return '$' + (n / 1e6).toFixed(1) + 'M';
    if (a >= 1e3) return '$' + Math.round(n / 1e3) + 'K';
    return '$' + n.toFixed(0);
  }
  function mult(n) {
    if (n === null || n === undefined || !isFinite(n)) return '—';
    if (n >= 1) return n.toFixed(2) + '×';
    if (n >= 0.01) return n.toFixed(3) + '×';
    return n.toFixed(4) + '×';
  }
  function growth(n) {
    if (n === null || n === undefined || !isFinite(n)) return '—';
    return (n > 0 ? '+' : '') + n.toFixed(2) + '%';
  }
  function age(days) {
    if (days === null || days === undefined) return '—';
    if (days < 90) return days + 'd';
    if (days < 365) return (days / 30.4).toFixed(0) + 'mo';
    return (days / 365).toFixed(1) + 'y';
  }
  function farm(s) {
    var a = s.split(' Cost: ');
    var b = (a[1] || '').split(' Time: ');
    return { action: a[0], cost: (b[0] || '').replace(/\.$/, ''), time: (b[1] || '').replace(/\.$/, '') };
  }
  function esc(s) {
    return String(s).replace(/[&<>"]/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]; });
  }
  function qs(obj) {
    var p = new URLSearchParams();
    Object.keys(obj).forEach(function (k) { if (obj[k] !== '' && obj[k] !== 'all' && obj[k] !== null) p.set(k, obj[k]); });
    var s = p.toString();
    return s ? '?' + s : '?view=board';
  }
  function basis(cat) {
    for (var i = 0; i < CATS.length; i++) if (CATS[i].category === cat) return CATS[i];
    return null;
  }
  function atSize(tvl) {
    var S = D.size_curve;
    return S.intercept + S.slope * (Math.log(tvl) - S.median_log_tvl);
  }
  function band(row) { return money(row.implied_p10_usd) + ' – ' + money(row.implied_p90_usd); }

  var MAXMULT = Math.max.apply(null, LIVE.map(function (r) { return r.multiple; }).concat([0.01]));
  var MAXLOG = Math.log(Math.max.apply(null, ROWS.map(function (r) { return r.implied_value_usd; })));
  var MINLOG = Math.log(Math.min.apply(null, ROWS.map(function (r) { return r.implied_value_usd; })));
  var PEAK = Math.max.apply(null, ROWS.map(function (r) { return r.implied_value_usd; }));
  function barPct(v) { return 8 + 92 * Math.pow(v / PEAK, 0.42); }

  function header() {
    document.getElementById('meta').innerHTML =
      'Snapshot <b>' + D.as_of + '</b> · DefiLlama · <b>' + D.priced_count + '</b> priced peers · model <b>' + esc(D.model_version) + '</b>';
    var on = state.view === 'model' ? 'model' : (state.view === 'board' && state.status === 'live') ? 'live' : 'board';
    Array.prototype.forEach.call(document.querySelectorAll('.tabs a'), function (a) {
      if (a.getAttribute('data-nav') === on) a.setAttribute('data-on', '1');
    });
  }

  /* ---- the value landscape: every row's implied value on a log scale, watchlist picked out ---- */
  function landscape() {
    var W = 1360, H = 84, n = ROWS.length, bw = W / n;
    var parts = [];
    for (var i = 0; i < n; i++) {
      var r = ROWS[i];
      var h = 8 + 68 * (Math.log(r.implied_value_usd) - MINLOG) / (MAXLOG - MINLOG);
      var w = WATCH[r.slug] ? '#f2c14e' : '#2d8f83';
      parts.push('<rect x="' + (i * bw).toFixed(2) + '" y="' + (H - h).toFixed(1) + '" width="' + Math.max(1.4, bw - 0.9).toFixed(2) +
        '" height="' + h.toFixed(1) + '" fill="' + w + '" opacity="' + (WATCH[r.slug] ? '1' : '.92') + '"/>');
    }
    parts.push('<line x1="0" y1="83.5" x2="' + W + '" y2="83.5" stroke="#2b3a3e"/>');
    return '<svg viewBox="0 0 ' + W + ' ' + H + '" preserveAspectRatio="none" aria-label="implied launch value by rank, log scale">' +
      parts.join('') + '</svg>';
  }

  /* ---- board ---- */
  function board() {
    var live = state.status === 'live';
    var counts = { pre: ROWS.length, live: LIVE.length, all: ROWS.length + LIVE.length };
    var rows = live ? LIVE.slice() : ROWS.slice();

    if (!live) {
      if (state.category !== 'all') rows = rows.filter(function (r) { return (r.category || 'Uncategorised') === state.category; });
      if (state.q) {
        var q = state.q.toLowerCase();
        rows = rows.filter(function (r) {
          return (r.name + ' ' + (r.category || '') + ' ' + (r.chains || []).join(' ') + ' ' + r.slug).toLowerCase().indexOf(q) >= 0;
        });
      }
      var key = state.sort;
      rows.sort(function (a, b) {
        var x = a[key], y = b[key];
        if (typeof x === 'string') return x < y ? -1 : x > y ? 1 : 0;
        return (x || 0) - (y || 0);
      });
      // rank and age read ascending; every value reads biggest first
      if (key !== 'rank' && key !== 'age_days') rows.reverse();
    }

    var catOpts = '<option value="all">All ' + CATS.length + ' categories</option>' +
      CATS.slice().sort(function (a, b) { return a.category < b.category ? -1 : 1; }).map(function (c) {
        return '<option value="' + esc(c.category) + '"' + (state.category === c.category ? ' selected' : '') + '>' + esc(c.category) + ' · ' + c.peers + '</option>';
      }).join('');
    var sortOpts = [['rank', 'Rank'], ['implied_value_usd', 'Implied value'], ['tvl_usd', 'TVL'], ['change_7d', '7d growth'], ['age_days', 'Age']]
      .map(function (o) { return '<option value="' + o[0] + '"' + (state.sort === o[0] ? ' selected' : '') + '>' + o[1] + '</option>'; }).join('');

    var head = live
      ? '<tr><th>#</th><th>Protocol</th><th>Category</th><th class="num">TVL</th><th class="num">Market cap</th><th class="num">Market cap / TVL</th></tr>'
      : '<tr><th>#</th><th>Protocol</th><th class="num">TVL</th><th class="num">7d</th><th class="num">Age</th><th class="num">Implied launch value</th><th class="num">80% band</th><th>Status</th></tr>';

    var body = rows.map(function (r, i) {
      if (live) {
        return '<tr><td class="rank">' + (i + 1) + '</td>' +
          '<td class="who"><b>' + esc(r.name) + '</b><span>' + esc(r.slug) + '</span></td>' +
          '<td><span class="band">' + esc(r.category || 'Uncategorised') + '</span></td>' +
          '<td class="num">' + money(r.tvl_usd) + '</td>' +
          '<td class="num">' + money(r.mcap_usd) + '</td>' +
          '<td><div class="val"><span class="bar"><i style="width:' + Math.min(100, 8 + r.multiple / MAXMULT * 92).toFixed(1) + '%"></i></span><b>' + mult(r.multiple) + '</b></div></td></tr>';
      }
      return '<tr><td class="rank">' + r.rank + '<i>' + r.rank_p10 + '–' + r.rank_p90 + '</i></td>' +
        '<td class="who"><b>' + esc(r.name) + '</b><span>' + (WATCH[r.slug] ? '<i class="dot w"></i>' : '') + esc(r.category || 'Uncategorised') +
        ' · ' + esc((r.chains || []).slice(0, 3).join(', ')) + '</span></td>' +
        '<td class="num">' + money(r.tvl_usd) + '</td>' +
        '<td class="num ' + (r.change_7d >= 0 ? 'up' : 'down') + '">' + growth(r.change_7d) + '</td>' +
        '<td class="num">' + age(r.age_days) + '</td>' +
        '<td><div class="val"><span class="bar"><i style="width:' + barPct(r.implied_value_usd).toFixed(1) + '%"></i></span><b>' + money(r.implied_value_usd) + '</b></div></td>' +
        '<td class="num band">' + band(r) + '</td>' +
        '<td>' + (WATCH[r.slug] ? '<span class="watch">watchlist</span>' : '<span class="no">below floor</span>') + '</td></tr>';
    }).join('');

    var html = '';
    if (!live) {
      html += '<section class="hero"><div>' +
        '<h1>198 pre-token protocols,<br>priced by what the field <em>pays</em></h1>' +
        '<p class="dek">Every protocol on the snapshot&rsquo;s watchlist, then every pre-token protocol below its $50M floor, ranked by an implied launch value read off the ' + D.priced_count + ' priced protocols in the same snapshot — with the band it is honest to put around it, and a farm plan for each.</p>' +
        '</div><dl class="kpis">' +
        '<div class="kpi"><dt>Watchlist covered</dt><dd>' + D.watchlist_size + ' <small>/ ' + D.watchlist_size + '</small></dd><span>the floor, never the ceiling</span></div>' +
        '<div class="kpi"><dt>Pre-token rows scored</dt><dd>' + D.board_size + '</dd><span>' + D.early_size + ' below the $' + (D.floor_usd / 1e6) + 'M floor</span></div>' +
        '<div class="kpi"><dt>Median multiple</dt><dd>' + mult(D.field_median) + '</dd><span>market cap / TVL, priced field</span></div>' +
        '<div class="kpi"><dt>80% band hit rate</dt><dd>' + Math.round(D.coverage.hits / D.coverage.rows * 100) + '<small>%</small></dd><span>held-out peers, ' + D.coverage.rows + ' tested</span></div>' +
        '</dl></section>' +
        '<section class="strip">' + landscape() +
        '<div class="cap"><span>implied launch value by rank · log scale · ' + money(Math.exp(MINLOG)) + ' to ' + money(Math.exp(MAXLOG)) + '</span>' +
        '<span class="legend"><i style="background:#f2c14e"></i>on the watchlist<i style="background:#2d8f83"></i>early, below the floor</span></div></section>';
    } else {
      html += '<section class="hero"><div>' +
        '<h1>Tokens that already trade,<br>and the multiple the field gives them</h1>' +
        '<p class="dek">The board ranks what has no token. This is the other side of that ledger: the protocols in the same snapshot whose token trades, each with its market cap over TVL. That measured multiple is the only source of every number on the board.</p>' +
        '</div><dl class="kpis">' +
        '<div class="kpi"><dt>Live-token protocols</dt><dd>' + LIVE.length + '</dd><span>set aside from the board</span></div>' +
        '<div class="kpi"><dt>Priced peers used</dt><dd>' + D.priced_count + '</dd><span>fitted on market cap / TVL</span></div>' +
        '<div class="kpi"><dt>Median multiple</dt><dd>' + mult(D.field_median) + '</dd><span>the field, before the model</span></div>' +
        '<div class="kpi"><dt>Size curve slope</dt><dd>' + D.size_curve.slope.toFixed(2) + '</dd><span>log multiple per log TVL</span></div>' +
        '</dl></section>';
    }

    html += '<section class="controls">' +
      '<label class="field"><span>Find</span><input id="q" value="' + esc(state.q) + '" placeholder="protocol, category or chain"' + (live ? ' disabled' : '') + '></label>' +
      '<select id="category"' + (live ? ' disabled' : '') + '>' + catOpts + '</select>' +
      '<nav class="seg" aria-label="Token status">' +
      '<a href="' + qs({ view: 'board' }) + '" data-on="' + (!live ? 1 : 0) + '">Pre-token <b>' + counts.pre + '</b></a>' +
      '<a href="' + qs({ view: 'board', status: 'live' }) + '" data-on="' + (live ? 1 : 0) + '">Live token <b>' + counts.live + '</b></a>' +
      '</nav>' +
      (live ? '' : '<select id="sort" aria-label="Sort">' + sortOpts + '</select>') +
      '<span class="count"><b>' + rows.length + '</b> rows shown · sorted by <b>' + (live ? 'market cap / TVL' : state.sort.replace(/_/g, ' ')) + '</b></span>' +
      '</section>' +
      '<div class="table-wrap"><table><thead>' + head + '</thead><tbody>' + body + '</tbody></table></div>' +
      (live ? '<p class="foot">A live token\'s multiple is its market cap over its TVL in the same sealed snapshot, never a price target. The board fits its size curve and its category medians on these rows, then reads every pre-token protocol through that fit — which is why the two views share a palette and a number, and not a guess.</p>' : '');

    document.getElementById('app').innerHTML = html;
    var qi = document.getElementById('q');
    if (qi) qi.addEventListener('input', function () { go({ q: qi.value }); });
    var cs = document.getElementById('category');
    if (cs) cs.addEventListener('change', function () { go({ category: cs.value }); });
    var ss = document.getElementById('sort');
    if (ss) ss.addEventListener('change', function () { go({ sort: ss.value }); });
    if (!live) document.querySelectorAll('tbody tr').forEach(function (tr, i) {
      var r = rows[i];
      if (!r) return;
      tr.style.cursor = 'pointer';
      tr.addEventListener('click', function () {
        window.location.href = qs({ view: 'detail', slug: r.slug });
      });
    });
  }

  function go(patch) {
    var next = { view: state.view, status: state.status, category: state.category, q: state.q, sort: state.sort, slug: state.slug };
    Object.keys(patch).forEach(function (k) { next[k] = patch[k]; });
    window.location.href = qs(next);
  }

  /* ---- detail ---- */
  function detail() {
    var r = null;
    for (var i = 0; i < ROWS.length; i++) if (ROWS[i].slug === state.slug) r = ROWS[i];
    if (!r) { window.location.href = qs({ view: 'board' }); return; }
    var b = basis(r.category) || { peers: 0, weight: 0, used: r.multiple, sigma: D.sigma, dispersion: 1, win_share: 0 };
    var e = r.economics;
    var lo = Math.log(r.implied_p10_usd), hi = Math.log(r.implied_p90_usd), mid = Math.log(r.implied_value_usd);
    var span = hi - lo || 1;
    var px = function (v) { return 20 + 960 * (Math.log(v) - lo) / span; };
    var ticks = [r.implied_p10_usd, r.implied_p90_usd];
    var bandSvg = '<svg viewBox="0 0 1000 56" preserveAspectRatio="none">' +
      '<rect x="' + px(r.implied_p10_usd).toFixed(1) + '" y="20" width="' + (px(r.implied_p90_usd) - px(r.implied_p10_usd)).toFixed(1) + '" height="10" fill="#173b38"/>' +
      '<rect x="' + px(r.implied_p10_usd).toFixed(1) + '" y="24" width="' + (px(r.implied_value_usd) - px(r.implied_p10_usd)).toFixed(1) + '" height="2" fill="#5eead4" opacity=".55"/>' +
      '<line x1="' + px(r.implied_value_usd).toFixed(1) + '" y1="12" x2="' + px(r.implied_value_usd).toFixed(1) + '" y2="38" stroke="#5eead4" stroke-width="2"/>' +
      ticks.map(function (v, k) {
        var x = px(v);
        return '<line x1="' + x.toFixed(1) + '" y1="' + (k === 1 ? 40 : 34) + '" x2="' + x.toFixed(1) + '" y2="44" stroke="#2b3a3e"/>';
      }).join('') +
      '</svg>' +
      '<div class="axis">' +
      '<span style="left:' + (px(r.implied_p10_usd) / 10).toFixed(1) + '%">p10 ' + money(r.implied_p10_usd) + '</span>' +
      '<span style="left:' + (px(r.implied_value_usd) / 10).toFixed(1) + '%;color:#5eead4">median ' + money(r.implied_value_usd) + '</span>' +
      '<span style="left:' + (px(r.implied_p90_usd) / 10).toFixed(1) + '%">p90 ' + money(r.implied_p90_usd) + '</span></div>';

    var peers = PEERS.filter(function (p) { return p.category === r.category && p.slug !== r.slug; });
    var sameCat = peers.length > 0;
    if (!sameCat) {
      peers = PEERS.filter(function (p) { return p.slug !== r.slug; })
        .sort(function (a, b2) { return Math.abs(Math.log(a.tvl_usd / r.tvl_usd)) - Math.abs(Math.log(b2.tvl_usd / r.tvl_usd)); });
    }
    peers = peers.sort(function (a, b2) { return b2.tvl_usd - a.tvl_usd; }).slice(0, 5);

    var html = '<section class="detail">' +
      '<a class="back" href="' + qs({ view: 'board' }) + '">← all 198 pre-token rows</a>' +
      '<div class="dhead"><div>' +
      '<div class="eyebrow">' + esc(r.category || 'Uncategorised') + ' · ' + (WATCH[r.slug] ? '<i>on the watchlist</i>' : 'early, below the $' + (D.floor_usd / 1e6) + 'M floor') + ' · no token</div>' +
      '<h1>' + esc(r.name) + '</h1>' +
      '<div class="chips"><span class="chip">' + esc(r.slug) + '</span>' + (r.chains || []).slice(0, 6).map(function (c) { return '<span class="chip">' + esc(c) + '</span>'; }).join('') +
      '<span class="chip tok">rank ' + r.rank + ' of ' + D.board_size + '</span></div>' +
      '</div><div class="big"><div class="lab">Implied launch value</div><div class="v">' + money(r.implied_value_usd) + '</div>' +
      '<div class="b">80% band ' + money(r.implied_p10_usd) + ' – ' + money(r.implied_p90_usd) + '</div></div></div>' +
      '<div class="bandviz">' + bandSvg + '</div>' +
      '<div class="cols"><div>' +
      '<h3>How the number is built</h3><table class="deriv"><tbody>' +
      '<tr><td class="k">TVL, snapshot</td><td class="v">' + money(r.tvl_usd) + '</td><td class="n">sealed DefiLlama read, ' + D.as_of + '</td></tr>' +
      '<tr><td class="k">Category multiple</td><td class="v">' + mult(r.category_median_multiple) + '</td><td class="n">' + b.peers + ' priced peer' + (b.peers === 1 ? '' : 's') + ', weight ' + b.weight.toFixed(2) + '</td></tr>' +
      '<tr><td class="k">Size curve at TVL</td><td class="v">' + mult(Math.exp(atSize(r.tvl_usd))) + '</td><td class="n">' + D.size_curve.slope.toFixed(2) + ' per log TVL, R² ' + D.size_curve.r2.toFixed(2) + '</td></tr>' +
      '<tr><td class="k">Blended multiple</td><td class="v">' + mult(r.multiple) + '</td><td class="n">clamped to ' + M.min_multiple + '–' + M.max_multiple + '×</td></tr>' +
      '<tr><td class="k">7d growth</td><td class="v">' + growth(r.change_7d) + ' → ' + r.growth_multiplier.toFixed(3) + '×</td><td class="n">half weight, capped ' + M.growth_floor + '% to ' + M.growth_cap + '%</td></tr>' +
      '<tr><td class="k">Time without token</td><td class="v">' + age(r.age_days) + ' → ' + r.maturity_multiplier.toFixed(3) + '×</td><td class="n">listed ' + esc(r.listed_at) + ', matures over ' + M.maturity_days + ' days</td></tr>' +
      '<tr><td class="k">Implied value</td><td class="v" style="color:#5eead4">' + money(r.implied_value_usd) + '</td><td class="n">TVL × multiple × growth × maturity</td></tr>' +
      '</tbody></table>' +
      '<p class="note">Farm economics: $' + e.capital_usd + ' deposited, ' + money(e.gas_usd) + ' of gas either way, ' + e.hold_days + ' days held. The median launch pays $' + e.payoff_median_usd.toFixed(2) +
      ' (net $' + e.net_median_usd.toFixed(2) + ', ' + (e.roi_median * 100).toFixed(2) + '% ROI); break-even is ' + e.breakeven_multiple.toFixed(3) + '× and ' + Math.round(e.win_share * 100) + ' of every 100 priced peers in the category price at 1× or better.</p>' +
      '</div><div>' +
      '<h3>Farm it, step by step</h3><ol class="farm">' + r.farm_steps.slice(0, 6).map(function (raw) {
        var s = farm(raw);
        return '<li><p>' + esc(s.action) + '</p><div class="ct"><span>cost <b>' + esc(s.cost) + '</b></span><span>time <b>' + esc(s.time) + '</b></span></div></li>';
      }).join('') + '</ol>' +
      '</div></div>' +
      '<div class="peers"><h3 style="margin:14px 0 0;font-size:10px;letter-spacing:.14em;text-transform:uppercase;color:#647a7d">' + (sameCat ? 'Priced peers in ' + esc(r.category || 'Uncategorised') : 'Priced peers nearest this row\'s size') + '</h3>' +
      '<table><thead><tr><th>Protocol</th><th class="num">TVL</th><th class="num">Market cap</th><th class="num">MC / TVL</th><th class="num">size curve</th></tr></thead><tbody>' +
      peers.map(function (p) {
        return '<tr><td class="who"><b>' + esc(p.name) + '</b></td><td class="num">' + money(p.tvl_usd) + '</td><td class="num">' + money(p.mcap_usd) + '</td>' +
          '<td class="num mults">' + mult(p.multiple) + '</td>' +
          '<td class="num">' + mult(Math.exp(atSize(p.tvl_usd))) + '</td></tr>';
      }).join('') +
      '</tbody></table></div></section>';

    document.getElementById('app').innerHTML = html;
  }

  /* ---- model ---- */
  function model() {
    var V = D.validation, best = Infinity;
    V.models.forEach(function (m) { best = Math.min(best, m.mae_log); });
    var S = D.size_curve;
    var html = '<section class="page">' +
      '<h2>One number, fitted on ' + D.priced_count + ' priced peers, tested on the ones it never saw</h2>' +
      '<p class="lede">A protocol with no token has no market cap, so its launch value is read off the protocols that do. Two patterns are measured from the ' + D.as_of + ' snapshot: size, because a $2B vault is worth a fraction of a $20M one, and category, because a lending book and a meme coin do not price alike. Everything is in log space, because the multiple runs from 0.004× to 30×.</p>' +
      '<div class="grid2"><div class="card"><h3>Five models, every one held out from its own fit</h3><div class="models">' +
      V.models.map(function (m) {
        var win = m.mae_log === best;
        return '<div class="model' + (win ? ' win' : '') + '"><span class="t">' + esc(m.title) + '</span>' +
          '<span class="mae">' + m.mae_log.toFixed(3) + '</span>' +
          '<span class="track"><i style="width:' + Math.round(m.mae_log / V.models[0].mae_log * 100) + '%"></i></span>' +
          '<span class="hits">' + Math.round(m.within_2x * 100) + '% / ' + Math.round(m.within_4x * 100) + '%</span></div>';
      }).join('') +
      '</div><p class="note">Mean absolute error in log(market cap / TVL) on ' + V.rows + ' priced protocols in a category of three or more, each priced by a model fitted without it. 0.69 is a factor of two. Right column: within 2× and within 4×.</p></div>' +
      '<div class="card"><h3>The arithmetic, as the board runs it</h3><pre>' +
      'logR      = ln(mcap / tvl)                over <b>' + D.priced_count + '</b> priced peers\n' +
      'size(t)   = ' + S.intercept.toFixed(3) + ' ' + (S.slope < 0 ? '−' : '+') + ' ' + Math.abs(S.slope).toFixed(3) + ' × (ln t − ' + S.median_log_tvl.toFixed(2) + ')\n' +
      'w         = n / (n + ' + M.size_shrink + ')              n = category priced peers\n' +
      'centre    = w × median(logR | cat) + (1 − w) × size(tvl)\n' +
      'sigmaEff  = sigma × √(1 + 1/(n + 2))\n' +
      '            sigma held out = ' + D.sigma.toFixed(3) + '\n' +
      'multiple  = clamp(exp(centre), ' + M.min_multiple + ', ' + M.max_multiple + ')\n' +
      'growth    = 1 + clamp(7d, ' + M.growth_floor + ', ' + M.growth_cap + ')/100 × ' + M.growth_weight + '\n' +
      'maturity  = ' + M.maturity_floor + ' + min(age, ' + M.maturity_days + ')/' + M.maturity_days + ' × ' + M.maturity_range + '\n' +
      'implied   = tvl × multiple × growth × maturity\n' +
      'band      = exp(centre ∓ ' + M.z80 + ' × sigmaEff)   → 80% band</pre>' +
      '<p class="note">Size curve: ' + S.rows + ' priced peers, slope 90% interval ' + S.lo.toFixed(2) + ' to ' + S.hi.toFixed(2) + ', R² ' + S.r2.toFixed(2) +
      '. The category adds ' + V.vs_size.delta_log.toFixed(2) + ' log units on top of size across held-out peers — size does most of the work, and the category corrects it.</p></div></div>' +
      '<div class="card cats"><h3>The ' + CATS.length + ' category medians the blend weights by peer count</h3><div class="catgrid">' +
      CATS.slice().sort(function (a, b) { return b.peers - a.peers || (a.category < b.category ? -1 : 1); }).map(function (c) {
        return '<div class="cat"><span>' + esc(c.category) + '</span><b>' + mult(c.used) + '</b><i>' + c.peers + 'p</i></div>';
      }).join('') + '</div></div>' +
      '<div class="pills"><span class="pill"><b>' + D.watchlist_size + '/40</b> watchlist covered</span>' +
      '<span class="pill"><b>' + D.board_size + '</b> pre-token rows</span>' +
      '<span class="pill"><b>' + D.early_size + '</b> below the $' + (D.floor_usd / 1e6) + 'M floor</span>' +
      '<span class="pill"><b>' + D.coverage.hits + '/' + D.coverage.rows + '</b> held-out peers inside the 80% band</span>' +
      '<span class="pill"><b>' + LIVE.length + '</b> live-token protocols set aside</span></div>' +
      '</section>';
    document.getElementById('app').innerHTML = html;
  }

  header();
  if (state.view === 'detail') detail();
  else if (state.view === 'model') model();
  else board();
})();