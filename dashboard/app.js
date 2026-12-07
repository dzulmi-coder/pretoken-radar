// The radar's page. Every byte it shows comes from window.RADAR, which main.ts writes from the sealed
// snapshot beside dashboard/. No network, no framework, no fetch.
//
// The page recomputes each row's implied value with the same arithmetic main.ts used and prints the
// derivation in the drawer, so the model's claim and the board's numbers are visibly the same code.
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

  // The model, exactly as lib/model.ts runs it.
  function derive(row) {
    var b = basisFor(row.category);
    var multiple = b === null ? D.global_median : b.used;
    var peers = b === null ? 0 : b.peers;
    var growth = Math.min(D.model.growth_cap, Math.max(D.model.growth_floor, row.change_7d === null || row.change_7d === undefined ? 0 : row.change_7d));
    var growthMult = 1 + (growth / 100) * D.model.growth_weight;
    var ageDays = row.age_days === null || row.age_days === undefined ? D.model.unknown_age_days : row.age_days;
    var maturity = D.model.maturity_floor + (Math.min(Math.max(ageDays, 0), D.model.maturity_days) / D.model.maturity_days) * D.model.maturity_range;
    var implied = Math.max(1, Math.round(row.tvl_usd * multiple * growthMult * maturity));
    return { multiple: multiple, peers: peers, growth: growth, growthMult: growthMult, maturity: maturity, implied: implied };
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
      ['protocols', String(D.watchlist_size + D.early_size > 0 ? D.board_size : 0)],
      ['priced peers', String(D.priced_count)],
      ['field median', D.global_median.toFixed(3) + '×']
    ].forEach(function (p) {
      box.appendChild(el('div', null, el('dt', { text: p[0] }), el('dd', { text: p[1] })));
    });
  }

  function method() {
    document.getElementById('method-body').textContent =
      'A protocol with no token has no market cap, so its launch value is read off the protocols that do trade in the same category of this snapshot: ' +
      D.priced_count + ' priced protocols, each a market cap over its TVL. A category\'s median is shrunk toward the whole field\'s median (' +
      D.global_median.toFixed(3) + '×) by how many peers it has, so one 9× peer cannot carry a category of ones. The watchlist is the floor, never the ceiling: ' +
      D.early_size + ' rows rank protocols below it.';
    document.getElementById('formula').textContent =
      'peerMass  = peers / (peers + ' + D.model.shrink + ')\n' +
      'multiple  = clamp( peerMass × median(peers) + (1 − peerMass) × ' + D.global_median.toFixed(3) + ', ' + D.model.min_multiple + ', ' + D.model.max_multiple + ' )\n' +
      'growth    = 1 + clamp(change_7d, ' + D.model.growth_floor + ', ' + D.model.growth_cap + ') / 100 × ' + D.model.growth_weight + '\n' +
      'maturity  = ' + D.model.maturity_floor + ' + min(age_days, ' + D.model.maturity_days + ') / ' + D.model.maturity_days + ' × ' + D.model.maturity_range + '\n' +
      'implied   = round( tvl_usd × multiple × growth × maturity )';
    var basis = document.getElementById('basis');
    CAT.forEach(function (c) {
      basis.appendChild(el('div', { class: 'basis-cell' },
        el('b', { text: c.category }),
        el('span', null, c.peers + ' priced peer' + (c.peers === 1 ? '' : 's') + ' · median ' + (c.median === null ? 'n/a' : c.median.toFixed(3) + '×')),
        el('span', null, 'used ', el('em', { text: c.used.toFixed(3) + '×' }))
      ));
    });
  }

  function basisToggle() {
    var btn = document.getElementById('basis-toggle');
    var box = document.getElementById('basis');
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
    select.addEventListener('change', function () { app.category = select.value; draw(); });
    var q = document.getElementById('q');
    q.addEventListener('input', function () { app.q = q.value; toHash(); draw(); });
    document.getElementById('scope').addEventListener('change', function (e) { app.scope = e.target.value; draw(); });
    document.getElementById('minvalue').addEventListener('change', function (e) { app.minValue = Number(e.target.value); draw(); });
    Array.prototype.forEach.call(document.querySelectorAll('[data-sort]'), function (btn) {
      btn.addEventListener('click', function () {
        var key = btn.getAttribute('data-sort');
        if (app.sort === key) app.dir = -app.dir;
        else { app.sort = key; app.dir = key === 'name' || key === 'category' ? 1 : 1; }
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
      else if (key === 'implied') { av = a.implied_value_usd; bv = b.implied_value_usd; }
      else { av = a.rank; bv = b.rank; }
      if (av < bv) return -app.dir;
      if (av > bv) return app.dir;
      return a.rank - b.rank;
    });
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
      body.appendChild(el('tr', null, el('td', { colspan: '8', class: 'mono', text: 'No row matches these filters.' })));
      return;
    }
    var frag = document.createDocumentFragment();
    list.forEach(function (r) {
      var d = derive(r);
      var tr = el('tr', { tabindex: '0', onclick: function () { open(r.slug); }, onkeydown: function (e) { if (e.key === 'Enter') open(r.slug); } },
        el('td', { class: 'num rank', text: String(r.rank) }),
        el('td', { class: 'name' }, r.name, el('small', { text: r.slug })),
        el('td', null, el('span', { class: 'tag' + (WATCH.has(r.slug) ? ' wl' : ''), text: r.category || 'uncategorised' })),
        el('td', { class: 'num mono', text: money(r.tvl_usd) }),
        el('td', { class: 'num' }, el('span', { class: 'tag ' + (r.change_7d === null ? '' : r.change_7d >= 0 ? 'up' : 'down'), text: r.change_7d === null ? 'n/a' : pct(r.change_7d) })),
        el('td', { class: 'num mono', text: age(r.age_days) }),
        el('td', { class: 'num' }, el('span', { class: 'tag' + (d.peers < 3 ? ' thin' : ''), text: d.multiple.toFixed(3) + '× · ' + d.peers })),
        el('td', { class: 'num value', text: money(r.implied_value_usd) })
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
      el('div', null, el('dt', { text: 'rank of ' + D.rows.length }), el('dd', { text: '#' + row.rank })),
      el('div', null, el('dt', { text: 'TVL' }), el('dd', { text: money(row.tvl_usd) })),
      el('div', null, el('dt', { text: 'seven-day TVL' }), el('dd', { text: pct(row.change_7d) }))
    ));
    inner.appendChild(el('div', { class: 'derivation' }, el('b', { text: 'derivation' }), '\n' +
      money(row.tvl_usd) + ' TVL × ' + d.multiple.toFixed(3) + '× peer multiple (' + d.peers + ' priced ' + (d.peers === 1 ? 'peer' : 'peers') + ' in ' + (row.category || 'its category') + ')\n' +
      '× ' + d.growthMult.toFixed(3) + ' growth (+' + d.growth.toFixed(2) + '% clamped)\n' +
      '× ' + d.maturity.toFixed(3) + ' maturity (' + age(row.age_days) + ')\n' +
      '= ' + money(d.implied)));
    if (peers.length > 0) {
      var pairs = el('div', { class: 'pairs' }, el('h4', { text: 'the peers this multiple comes from' }));
      peers.forEach(function (p) {
        pairs.appendChild(el('div', { class: 'pair' }, el('span', { text: p.name }), el('b', { text: p.multiple.toFixed(3) + '× · ' + money(p.tvl_usd) })));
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
      'The ' + D.priced_count + ' protocols in the snapshot that record both a market cap and a TVL. Their multiples, taken by category, are the model\'s only input beyond each protocol\'s own TVL, growth and age.';
    var body = document.getElementById('peer-rows');
    PEERS.slice(0, 60).forEach(function (p) {
      body.appendChild(el('tr', null,
        el('td', { class: 'name' }, p.name, el('small', { text: p.slug })),
        el('td', null, el('span', { class: 'tag', text: p.category || 'uncategorised' })),
        el('td', { class: 'num mono', text: money(p.tvl_usd) }),
        el('td', { class: 'num mono', text: money(p.mcap_usd) }),
        el('td', { class: 'num' }, el('span', { class: 'tag' + (p.multiple >= 1 ? ' up' : ''), text: p.multiple.toFixed(3) + '×' }))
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
    if (params.get('p')) app.open = params.get('p');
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
    if (app.open) params.set('p', app.open);
    var next = params.toString();
    try { window.history.replaceState(null, '', next ? '#' + next : window.location.pathname); } catch (e) { /* file:// keeps its own history */ }
  }

  document.addEventListener('keydown', function (e) { if (e.key === 'Escape') hide(); });
  document.getElementById('drawer').addEventListener('click', function (e) { if (e.target.id === 'drawer') hide(); });

  stamp();
  method();
  basisToggle();
  filters();
  peerTable();
  fromHash();
  draw();
  if (app.open) open(app.open);
})();
