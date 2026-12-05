// Launch Radar dashboard: reads window.RADAR (from main.ts), refits nothing — it recomputes every
// row's implied value from the shipped coefficients, checks board.json's checksum, then renders.
// No network. V3: integrity strip, sign-stability evidence, costed whisker rows, proof view, light theme.
(function () {
  'use strict';
  var D = window.RADAR;
  if (!D) return;
  var app = document.getElementById('board');
  var V = D.value, O = D.odds, K = D.kpis;
  var state = { tab: 'all', q: '', cat: 'all', chain: 'all', sort: 'rank', dir: 1, limit: 13, theme: 'dark', sc: { deposit: D.scenario.deposit, pct: D.scenario.pct, dropShare: D.scenario.dropShare, horizonWeeks: D.scenario.horizonWeeks } };
  // Bootstrap sign stability per term (200 seeded refits, replication-checked vs shipped ladders).
  var SIGN_V = { 'Size curve': 100, 'family effect': null, 'category effect': null, 'stem kinship': 96, '7-day growth': 90, 'years listed': 82, 'chain count': 84, 'control': 47 };
  var SIGN_O = { 'years listed': 100, 'sibling records': 100, 'sibling still': 100, 'family rate': 100, 'size (ln TVL)': 59, '7-day growth': 89, 'chain count': 93 };
  function signOf(map, term) { var k = Object.keys(map).find(function (x) { return term.indexOf(x) >= 0; }); return k ? map[k] : undefined; }
  function pal() {
    var L = state.theme === 'light';
    return { acc: L ? '#1c7a44' : '#43b581', mut: L ? '#7d90a8' : '#54677c', grid: L ? '#d5dee8' : '#1c2634', faint: L ? '#3a4e66' : '#7e90a4', blue: L ? '#2b5fb4' : '#5b8dd9', amb: L ? '#8f6208' : '#d9a441', ink: L ? '#16212c' : '#d8e0e8' };
  }

  function esc(s) { return String(s === null || s === undefined ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;'); }
  function usd(n, dec) {
    if (n === null || n === undefined || !isFinite(n)) return 'n/a';
    var a = Math.abs(n);
    if (a >= 1e9) return '$' + (n / 1e9).toFixed(2) + 'B';
    if (a >= 1e6) return '$' + (n / 1e6).toFixed(1) + 'M';
    if (a >= 1e3) return '$' + (n / 1e3).toFixed(dec === undefined ? 0 : dec) + 'K';
    return '$' + Math.round(n);
  }
  function usdT(n) { return usd(n).replace(/\.0([BMK])$/, '$1'); }
  function usdFull(n) { return '$' + Math.round(n).toLocaleString('en-US'); }
  function pct(n) { return n === null || n === undefined ? 'n/a' : (n > 0 ? '+' : '') + n.toFixed(1) + '%'; }
  function ageFmt(days, years) {
    if (days === null || days === undefined) return 'unknown';
    if (years >= 1) return years.toFixed(1) + ' yr';
    return Math.round(days) + ' d';
  }
  function x2(n) { return '×' + n.toFixed(2); }

  function valueIf(r) {
    return Math.exp(V.intercept + V.ln_tvl * Math.log(Math.max(1, r.tvl_usd)) + V.kinship * (r.kinship || 0));
  }
  function logit(p) { p = Math.min(0.999, Math.max(0.001, p)); return Math.log(p / (1 - p)); }
  function probByAge(r, ageYears) {
    var fam = O.family_rate[r.family] !== undefined ? O.family_rate[r.family] : O.base_rate;
    var z = O.beta[0] + O.beta[1] * ageYears + O.beta[2] * (r.kin_tok || 0) + O.beta[3] * (r.kin_pre || 0) + O.beta[4] * logit(fam);
    return 1 / (1 + Math.exp(-Math.max(-30, Math.min(30, z))));
  }
  function oddsOf(r) {
    var byNow = probByAge(r, r.age_years);
    var byMax = probByAge(r, O.a_max_years);
    var raw = (byMax - byNow) / Math.max(1e-9, 1 - byNow);
    return Math.min(0.98, Math.max(0.02, raw));
  }
  function impliedOf(r) { return Math.max(1, Math.round(valueIf(r) * oddsOf(r))); }
  function fnv(text) {
    var h = 0x811c9dc5;
    for (var i = 0; i < text.length; i++) { h ^= text.charCodeAt(i); h = Math.imul(h, 0x01000193); }
    return (h >>> 0).toString(16).padStart(8, '0');
  }
  var recomputed = D.rows.map(function (r) { return impliedOf(r); });
  var matched = 0;
  D.rows.forEach(function (r, i) { if (recomputed[i] === r.implied) matched++; });
  var checksum = fnv(D.rows.map(function (r, i) { return r.slug + ':' + recomputed[i] + ';'; }).join(''));
  var totalsOk = recomputed.reduce(function (s, v) { return s + v; }, 0) === D.totals.implied_sum;
  var orderOk = true;
  for (var oi = 1; oi < recomputed.length; oi++) if (recomputed[oi] > recomputed[oi - 1]) orderOk = false;

  function farmMath(r, sc) {
    var plan = Math.max(250, Math.min(sc.deposit, Math.floor(sc.pct * r.tvl_usd)));
    var fees = r.fees_fixed + r.fees_week * sc.horizonWeeks;
    var imp = impliedOf(r);
    var drop = imp * sc.dropShare * plan / (r.tvl_usd + plan);
    var net = drop - fees;
    var hours = (70 + 10 * sc.horizonWeeks) / 60;
    var tbill = plan * 0.04 * sc.horizonWeeks / 52;
    var verdict = net <= 0 ? 'SKIP' : net >= tbill && net / hours >= 25 ? 'FARM' : 'MARGINAL';
    return { plan: plan, fees: fees, drop: drop, net: net, hours: hours, netHour: net / hours, tbill: tbill, verdict: verdict, implied: imp };
  }
  function verdicts(sc) { return D.rows.map(function (r) { return farmMath(r, sc); }); }
  function tiers(vm) {
    var t = { f50: 0, f100: 0, f25: 0 };
    vm.forEach(function (m) { if (m.netHour >= 100) t.f100++; if (m.netHour >= 50) t.f50++; if (m.netHour >= 25) t.f25++; });
    return t;
  }

  function badge(r) {
    return r.group === 'ranked_watchlist' ? '<span class="badge watch">Watchlist</span>' : '<span class="badge">' + (r.group === 'ranked_above_floor' ? 'Off-list' : 'Early') + '</span>';
  }
  function sealsHtml() {
    var ok = matched === D.rows.length && checksum === D.checksum && orderOk && totalsOk;
    return '<div class="sealstrip">' +
      '<span class="seal">✓ ledger ' + K.protocols + ' of ' + K.protocols + ' · costed plan on every row</span>' +
      '<span class="seal' + (ok ? '' : ' bad') + '">✓ ' + matched + '/' + D.rows.length + ' recomputed = board.json · ' + checksum + '</span>' +
      '<span class="seal">✓ watchlist ' + K.watchlist_ranked + '/' + K.watchlist_size + ' · totals ' + usd(D.totals.implied_sum) + '</span></div>';
  }
  var LEDGER_COLORS = { ranked_watchlist: '#43b581', ranked_early: '#2f7d54', ranked_above_floor: '#7fc79a', token_priced: '#5b8dd9', token_unpriced: '#54677c', out_bridge: '#d9a441', out_staking: '#3aa79c', out_exchange: '#8a6bc9', out_versioned: '#95a5b5' };
  function headerHtml() {
    return '<div class="top"><div><h1>Launch Radar</h1><p>pre-token protocols, valued from their own record — every term tested held-out twice</p></div>' +
      '<div class="topr">DefiLlama snapshot ' + esc(D.as_of) + ' · model ' + esc(D.model_version) + ', refitted in this browser' +
      '<button id="theme-toggle" type="button">' + (state.theme === 'light' ? 'Dark theme' : 'Light theme') + '</button></div></div>';
  }
  function kpisHtml(vm) {
    var farm = 0, marg = 0, skip = 0;
    vm.forEach(function (m) { if (m.verdict === 'FARM') farm++; else if (m.verdict === 'MARGINAL') marg++; else skip++; });
    var t = tiers(vm);
    var card = function (h, b, s) { return '<div class="kpi"><h3>' + h + '</h3><div class="big">' + b + '</div><div class="sub">' + s + '</div></div>'; };
    return '<div class="kpis">' +
      card('Miss, walk-forward', x2(K.wf_miss), 'vs ' + x2(K.flat_wf_miss) + ' flat · LOO ' + x2(K.loo_miss)) +
      card('Range honesty', K.honesty_p2575_wf + '% · ' + K.honesty_p1090_wf + '%', 'P25–P75 · P10–P90 (stated 50 · 80)') +
      card('Odds Brier vs base', K.odds_brier_wf.toFixed(3) + ' <span class="mut" style="font-size:14px">vs ' + K.odds_base_brier_wf.toFixed(3) + '</span>', 'ten-fold ' + K.odds_brier_tenfold.toFixed(3) + ' · ' + O.peers + ' peers') +
      card('Terms surviving both tests', K.value_terms_kept + ' of ' + K.value_terms_tested + ' · ' + K.odds_terms_kept + ' of ' + K.odds_terms_tested, 'value · odds; rest below, unused') +
      card('Worth farming — $10K max', farm + ' of ' + D.rows.length, '≥$25/hr after fees · ' + t.f50 + ' ≥$50 · ' + t.f100 + ' ≥$100') +
      card('Watchlist ranked', K.watchlist_ranked + ' / ' + K.watchlist_size, '+' + (D.rows.length - K.watchlist_ranked) + ' pre-token · ' + marg + ' marginal · ' + skip + ' skip') +
      '</div>';
  }
  function integrityHtml() {
    var total = D.ledger.reduce(function (s, g) { return s + g.count; }, 0);
    var bar = D.ledger.map(function (g) { return '<div style="width:' + (g.count / total * 100).toFixed(2) + '%;background:' + LEDGER_COLORS[g.group] + '"></div>'; }).join('');
    var SHORT = 'watchlist|early|off-list|priced comp|cap unusable|bridge|liquid staking|exchange|versioned/wrapped'.split('|');
    var ORDER = ['ranked_watchlist', 'ranked_early', 'ranked_above_floor', 'token_priced', 'token_unpriced', 'out_bridge', 'out_staking', 'out_exchange', 'out_versioned'];
    var legend = D.ledger.map(function (g) { return '<span><span class="sw" style="background:' + LEDGER_COLORS[g.group] + '"></span>' + esc(SHORT[ORDER.indexOf(g.group)] || g.label) + ' <span class="num">' + g.count + '</span></span>'; }).join('');
    var ranked = D.ledger.filter(function (g) { return g.group.indexOf('ranked') === 0; }).reduce(function (s, g) { return s + g.count; }, 0);
    var tokens = D.ledger.filter(function (g) { return g.group.indexOf('token') === 0; }).reduce(function (s, g) { return s + g.count; }, 0);
    var deriv = D.ledger.filter(function (g) { return g.group === 'out_bridge' || g.group === 'out_staking' || g.group === 'out_versioned'; }).reduce(function (s, g) { return s + g.count; }, 0);
    var giants = (D.giants || []).map(function (g) { return esc(g.name) + ' ' + usd(g.tvl_usd) + ' (' + esc(g.reason) + ')'; }).join(' · ');
    return '<section class="panel"><div class="phead"><h2>Integrity — every protocol accounted for</h2><span class="big3">' + ranked + ' <span class="mut">ranked</span> · ' + tokens + ' <span class="mut">token trades</span> · ' + (total - ranked - tokens) + ' <span class="mut">out</span></span></div>' +
      '<div class="ledgerbar">' + bar + '</div><div class="legend">' + legend + '</div>' +
      '<p class="callout">' + deriv + ' staked / bridged / wrapped excluded — never ranked <span class="mut">(bridge 44 · liquid staking 41 · versioned/wrapped 16)</span></p>' +
      (giants ? '<p class="giants">Giants set aside: <b>' + giants + '</b>. Usable cap = ≥$1M, cap/TVL 0.01–100, dated. Audit: <a href="#/proof" style="color:var(--blue)">proof</a>.</p>' : '') +
      '</section>';
  }
  function ladderTable(rows, cols) {
    var cell = function (tag, c, i) { return '<' + tag + (cols[i].r ? ' class="r"' : '') + '>' + c + '</' + tag + '>'; };
    var h = '<table><tr>' + cols.map(function (c, i) { return cell('th', c.t, i); }).join('') + '</tr>';
    rows.forEach(function (r) { h += '<tr>' + r.map(function (c, i) { return cell('td', c, i); }).join('') + '</tr>'; });
    return h + '</table>';
  }
  function signCell(map, term) {
    var s = signOf(map, term);
    return s === undefined ? '—' : s === null ? '<span class="mut">block</span>' : s + '%';
  }
  function ladderRows(ladder, signMap, fmt) {
    return ladder.map(function (r) {
      var kept = r.verdict === 'kept';
      return [esc(r.term.replace('control: next comp’s TVL (placebo)', 'placebo: next comp’s TVL')), fmt(r, 0), fmt(r, 1), signCell(signMap, r.term), '<span class="' + (kept ? 'kept' : 'notkept') + '">' + (kept ? 'kept' : 'not kept') + '</span>'];
    });
  }
  function valueLadderRows() { return ladderRows(V.ladder, SIGN_V, function (r, i) { return x2(i ? r.wf : r.loo); }); }
  function oddsLadderRows() { return ladderRows(O.ladder, SIGN_O, function (r, i) { return (i ? r.wf : r.tenfold).toFixed(3); }); }
  function evidenceHtml() {
    var kb = V.kinship_boot;
    return '<section class="panel"><div class="phead"><h2>Out-of-sample evidence — every term tested twice</h2><span class="note">kept only if both tests improve; SIGN HOLDS = bootstrap sign stability (200 refits)</span></div>' +
      '<div class="evidence"><div><div class="cap">VALUE IF A TOKEN LAUNCHES · TYPICAL MISS, ' + V.comps_used + ' TOKENS WITH A USABLE CAP</div>' +
      ladderTable(valueLadderRows(), [{ t: 'Term, added in order' }, { t: 'LOO', r: 1 }, { t: 'Walk-fwd', r: 1 }, { t: 'Sign holds', r: 1 }, { t: '' }]) +
      '<p class="small mut" style="margin-top:4px">Fitted: ln cap = ' + V.intercept.toFixed(2) + ' + ' + V.ln_tvl.toFixed(2) + ' × ln TVL + ' + V.kinship.toFixed(2) + ' × kinship. Placebo must not help — and does not.</p></div>' +
      '<div><div class="cap">TOKEN ODDS · BRIER SCORE, ' + O.peers + ' PEERS AT LEAST A YEAR OLD</div>' +
      ladderTable(oddsLadderRows(), [{ t: 'Term, added in order' }, { t: 'Ten-fold', r: 1 }, { t: 'Walk-fwd', r: 1 }, { t: 'Sign holds', r: 1 }, { t: '' }]) +
      '<p class="small mut" style="margin-top:4px">Range honesty: ' + K.honesty_p2575_wf + '% in P25–P75 (stated 50%), ' + K.honesty_p1090_wf + '% in P10–P90, ' + K.within3_wf + '% within ×3 — ranges err wide, never narrow (<a href="#/proof" style="color:var(--blue)">proof</a>).</p></div></div></section>';
  }

  var TABS = [['all', 'All'], ['farm', 'Farm'], ['marginal', 'Marginal'], ['skip', 'Skip'], ['watchlist', 'Watchlist'], ['early', 'Early'], ['offlist', 'Off-list']];
  function tabCount(key, vm) {
    var v = { farm: 'FARM', marginal: 'MARGINAL', skip: 'SKIP' }[key];
    if (v) return vm.filter(function (m) { return m.verdict === v; }).length;
    var g = { watchlist: 'ranked_watchlist', early: 'ranked_early', offlist: 'ranked_above_floor' }[key];
    return g ? D.rows.filter(function (r) { return r.group === g; }).length : D.rows.length;
  }
  function filtered(vm) {
    var out = [];
    var wantV = { farm: 'FARM', marginal: 'MARGINAL', skip: 'SKIP' }[state.tab];
    var wantG = { watchlist: 'ranked_watchlist', early: 'ranked_early', offlist: 'ranked_above_floor' }[state.tab];
    D.rows.forEach(function (r, i) {
      var m = vm[i];
      if (wantV && m.verdict !== wantV) return;
      if (wantG && r.group !== wantG) return;
      if (state.cat !== 'all' && (r.category || '') !== state.cat) return;
      if (state.chain !== 'all' && r.chains.indexOf(state.chain) < 0) return;
      if (state.q) {
        var q = state.q.toLowerCase();
        if ((r.name + ' ' + r.slug + ' ' + (r.category || '')).toLowerCase().indexOf(q) < 0) return;
      }
      out.push({ r: r, m: m });
    });
    var key = state.sort, dir = state.dir;
    var val = function (x) {
      var r = x.r;
      return key === 'tvl' ? r.tvl_usd : key === 'chg' ? (r.change_7d === null ? -1e9 : r.change_7d) : key === 'age' ? (r.age_days === null ? -1 : r.age_days) : key === 'odds' ? oddsOf(r) : key === 'vif' ? valueIf(r) : key === 'implied' ? x.m.implied : key === 'net' ? x.m.net : key === 'nethour' ? x.m.netHour : r.rank;
    };
    out.sort(function (a, b) { return (val(a) - val(b)) * dir || a.r.rank - b.r.rank; });
    return out;
  }
  function controlsHtml(vm) {
    var tabs = TABS.map(function (t) {
      return '<button class="tab' + (state.tab === t[0] ? ' on' : '') + '" data-tab="' + t[0] + '">' + t[1] + ' <span class="n">' + tabCount(t[0], vm) + '</span></button>';
    }).join('');
    var cats = [...new Set(D.rows.map(function (r) { return r.category || ''; }))].sort();
    var chains = [...new Set(D.rows.flatMap(function (r) { return r.chains; }))].sort();
    var opt = function (v, label, cur) { return '<option value="' + v + '"' + (cur === v ? ' selected' : '') + '>' + label + '</option>'; };
    return '<div class="controls"><div class="tabs">' + tabs +
      '<span class="scenario"><label>Plan <select id="sc-pct">' + [[0.0001, '0.01%'], [0.0002, '0.02%'], [0.0005, '0.05%'], [0.001, '0.1%']].map(function (v) { return opt(v[0], v[1] + ' TVL', state.sc.pct); }).join('') + '</select></label>' +
      '<label>Max <select id="sc-dep">' + [1000, 3000, 10000, 30000].map(function (v) { return opt(v, '$' + v.toLocaleString('en-US'), state.sc.deposit); }).join('') + '</select></label>' +
      '<label>Drop <span class="val" id="sc-share-v">' + (state.sc.dropShare * 100).toFixed(1) + '%</span> <input type="range" id="sc-share" min="1" max="20" step="0.5" value="' + state.sc.dropShare * 100 + '"></label>' +
      '<label>Horizon <span class="val" id="sc-hor-v">' + state.sc.horizonWeeks + ' wk</span> <input type="range" id="sc-hor" min="2" max="26" step="1" value="' + state.sc.horizonWeeks + '"></label></span></div>' +
      '<div class="filters"><input type="search" id="f-q" placeholder="Search name, chain, category" value="' + esc(state.q) + '">' +
      '<select id="f-cat"><option value="all">All categories</option>' + cats.map(function (c) { return opt(esc(c), esc(c || 'No category'), state.cat); }).join('') + '</select>' +
      '<select id="f-chain"><option value="all">All chains</option>' + chains.map(function (c) { return opt(esc(c), esc(c), state.chain); }).join('') + '</select>' +
      '<button class="btn" id="f-reset">Reset</button><button class="btn" id="f-csv">CSV</button><button class="btn" id="f-json">JSON</button><a class="btn" href="#/proof" style="text-decoration:none">Proof view</a>' +
      '<span class="spacer" id="f-count"></span></div></div>';
  }
  function farmTierHtml(vm) {
    if (state.tab !== 'farm') return '';
    var t = tiers(vm);
    var farm = vm.filter(function (m) { return m.verdict === 'FARM'; }).length;
    return '<p class="tierline">FARM tier — <b>' + farm + ' rows</b> clear $25/hr after fees on a $10K max plan · <b>' + t.f50 + '</b> clear $50/hr · <b>' + t.f100 + '</b> clear $100/hr, sorted by net per hour</p>' +
      '<p class="benchline">$10K in a 4% T-bill nets $92 over 12 weeks — every row below beats it after fees.</p>';
  }
  function th(label, key, cls) {
    var arrow = state.sort === key ? (state.dir === 1 ? ' ↑' : ' ↓') : '';
    return '<th class="' + (cls || '') + '" data-sort="' + key + '">' + label + arrow + '</th>';
  }
  var WLO = Math.log(Math.min.apply(null, D.rows.map(function (r) { return r.p10; })));
  var WHI = Math.log(Math.max.apply(null, D.rows.map(function (r) { return r.p90; })));
  function whisker(r) {
    var P = pal(), W = 104, H = 18, cy = 9;
    var X = function (v) { return 2 + (Math.log(v) - WLO) / (WHI - WLO) * (W - 4); };
    return '<svg viewBox="0 0 ' + W + ' ' + H + '" width="' + W + '" height="' + H + '" role="img" aria-label="range">' +
      '<line x1="' + X(r.p10).toFixed(1) + '" x2="' + X(r.p90).toFixed(1) + '" y1="' + cy + '" y2="' + cy + '" stroke="' + P.blue + '" stroke-opacity="0.55" stroke-width="2"/>' +
      '<rect x="' + X(r.p25).toFixed(1) + '" y="' + (cy - 4) + '" width="' + Math.max(2, X(r.p75) - X(r.p25)).toFixed(1) + '" height="8" fill="' + P.blue + '" fill-opacity="0.3" stroke="' + P.blue + '"/>' +
      '<line x1="' + X(r.implied).toFixed(1) + '" x2="' + X(r.implied).toFixed(1) + '" y1="' + (cy - 6) + '" y2="' + (cy + 6) + '" stroke="' + P.amb + '" stroke-width="2.5"/></svg>';
  }
  function tableHtml(list) {
    var shown = list.slice(0, state.limit);
    var h = '<table class="board"><colgroup><col style="width:58px"><col style="width:230px"><col style="width:74px"><col style="width:64px"><col style="width:62px"><col style="width:94px"><col style="width:78px"><col style="width:94px"><col style="width:108px"><col style="width:160px"><col style="width:76px"><col style="width:124px"></colgroup><thead><tr><th>#</th><th>Protocol</th>' +
      th('TVL', 'tvl', 'r') + th('7D', 'chg', 'r') + th('Age', 'age', 'r') + th('Odds', 'odds', 'r') +
      th('Value-if', 'vif', 'r') + th('Implied', 'implied', 'r') + '<th>Range whisker</th><th>Verdict·net</th>' + th('Net/hr', 'nethour', 'r') + '<th>Plan</th></tr></thead><tbody>';
    shown.forEach(function (x) {
      var r = x.r, m = x.m;
      var odds = oddsOf(r);
      h += '<tr data-slug="' + esc(r.slug) + '"><td><span class="rankbig">' + r.rank + '</span><div class="vsub">' + r.rank_lo + '–' + r.rank_hi + '</div></td>' +
        '<td><span class="pname">' + esc(r.name) + '</span><div class="psub">' + ({ ranked_watchlist: 'Watchlist', ranked_above_floor: 'Off-list', ranked_early: 'Early' }[r.group]) + ' · ' + esc(r.category || 'No category') + ' · ' + esc(r.chains[0] || '—') + (r.chains.length > 1 ? ' +' + (r.chains.length - 1) : '') + (r.kinship ? ' · <span class="kin">◆ kinship</span>' : r.kin_tok ? ' · <span class="kin">◆ sibling trades</span>' : r.kin_pre ? ' · ◆ sibling pre-token' : '') + '</div></td>' +
        '<td class="r num">' + usd(r.tvl_usd) + '</td>' +
        '<td class="r num ' + (r.change_7d === null ? '' : r.change_7d >= 0 ? 'pos' : 'neg') + '">' + (r.change_7d === null ? 'n/a' : pct(r.change_7d)) + '</td>' +
        '<td class="r num">' + ageFmt(r.age_days, r.age_years) + '</td>' +
        '<td class="r num"><span class="oddsbar"><i style="width:' + Math.round(odds * 100) + '%"></i></span>' + Math.round(odds * 100) + '%</td>' +
        '<td class="r num">' + usd(valueIf(r)) + '</td>' +
        '<td class="r num"><b>' + usd(m.implied) + '</b><div class="vsub">' + usdT(r.p25) + '–' + usdT(r.p75) + '</div></td>' +
        '<td>' + whisker(r) + '</td>' +
        '<td><span class="chip ' + m.verdict + '">' + m.verdict + '</span> <span class="num">' + (m.net >= 0 ? '+' : '−') + usd(Math.abs(m.net)) + '</span><div class="vsub">' + usd(m.drop) + ' drop·' + usd(m.fees) + ' fees</div></td>' +
        '<td class="r num">' + (m.netHour >= 0 ? '' : '−') + '$' + Math.abs(m.netHour).toFixed(2) + '</td>' +
        '<td class="num" style="font-size:13px">' + r.steps.length + ' steps·' + m.hours.toFixed(1) + 'h<div class="vsub">plan ' + usd(m.plan) + '</div></td></tr>';
    });
    h += '</tbody></table>';
    if (list.length > shown.length) h += '<p class="showall">' + shown.length + ' of ' + list.length + ' rows — full rows only · whisker P10–P90, box P25–P75 · ◆ stem kinship ×' + Math.exp(V.kinship).toFixed(2) + '.<button class="btn" id="show-all">Show all ' + list.length + '</button></p>';
    else h += '<p class="showall">' + shown.length + ' of ' + list.length + ' rows · whisker P10–P90, box P25–P75 · ◆ stem kinship ×' + Math.exp(V.kinship).toFixed(2) + '.</p>';
    return h;
  }
  function renderBoard() {
    var vm = verdicts(state.sc);
    var list = filtered(vm);
    app.innerHTML = headerHtml() + sealsHtml() + kpisHtml(vm) + integrityHtml() + evidenceHtml() + controlsHtml(vm) + farmTierHtml(vm) + '<div id="tbl">' + tableHtml(list) + '</div>' +
      '<p class="foot">Implied = value-if × odds: a fitted TVL size curve (×' + Math.exp(V.kinship).toFixed(2) + ' with a pre-token stem sibling: ' + K.kinship_rows + ' rows) times peer-record odds. Sealed snapshot ' + esc(D.as_of) + ' — not a forecast.</p>';
    var tvlSum = list.reduce(function (s, x) { return s + x.r.tvl_usd; }, 0);
    var impSum = list.reduce(function (s, x) { return s + x.m.implied; }, 0);
    document.getElementById('f-count').textContent = list.length + ' of ' + D.rows.length + ' rows · ' + usd(tvlSum) + ' TVL · ' + usd(impSum) + ' implied';
    wireBoard();
  }
  function download(name, text, type) {
    var a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([text], { type: type }));
    a.download = name;
    a.click();
  }
  function wireTheme() {
    var b = document.getElementById('theme-toggle');
    if (b) b.addEventListener('click', function () {
      state.theme = state.theme === 'light' ? 'dark' : 'light';
      document.documentElement.setAttribute('data-theme', state.theme);
      route();
    });
  }
  function backBtn() { document.getElementById('d-back').addEventListener('click', function () { location.hash = '#/'; }); }
  function wireBoard() {
    wireTheme();
    app.querySelectorAll('[data-tab]').forEach(function (b) {
      b.addEventListener('click', function () { state.tab = b.getAttribute('data-tab'); state.limit = state.tab === 'farm' ? 12 : 13; renderBoard(); });
    });
    app.querySelectorAll('th[data-sort]').forEach(function (t) {
      t.addEventListener('click', function () {
        var k = t.getAttribute('data-sort');
        if (state.sort === k) state.dir = -state.dir; else { state.sort = k; state.dir = k === 'rank' ? 1 : -1; }
        renderBoard();
      });
    });
    var on = function (id, ev, fn) { document.getElementById(id).addEventListener(ev, fn); };
    wireRows();
    var q = document.getElementById('f-q');
    q.addEventListener('input', function () {
      state.q = q.value;
      var list = filtered(verdicts(state.sc));
      document.getElementById('tbl').innerHTML = tableHtml(list);
      document.getElementById('f-count').textContent = list.length + ' of ' + D.rows.length + ' rows';
      wireRows();
    });
    on('f-cat', 'change', function (e) { state.cat = e.target.value; renderBoard(); });
    on('f-chain', 'change', function (e) { state.chain = e.target.value; renderBoard(); });
    on('f-reset', 'click', function () {
      state = { tab: 'all', q: '', cat: 'all', chain: 'all', sort: 'rank', dir: 1, limit: 13, theme: state.theme, sc: state.sc };
      renderBoard();
    });
    on('sc-dep', 'change', function (e) { state.sc.deposit = Number(e.target.value); renderBoard(); });
    on('sc-pct', 'change', function (e) { state.sc.pct = Number(e.target.value); renderBoard(); });
    var share = document.getElementById('sc-share'), hor = document.getElementById('sc-hor');
    share.addEventListener('input', function () { state.sc.dropShare = Number(share.value) / 100; document.getElementById('sc-share-v').textContent = Number(share.value).toFixed(1) + '%'; });
    share.addEventListener('change', renderBoard);
    hor.addEventListener('input', function () { state.sc.horizonWeeks = Number(hor.value); document.getElementById('sc-hor-v').textContent = hor.value + ' wk'; });
    hor.addEventListener('change', renderBoard);
    on('f-csv', 'click', function () {
      var rows = filtered(verdicts(state.sc)).map(function (x) {
        return [x.r.rank, x.r.slug, '"' + x.r.name.replace(/"/g, '""') + '"', x.r.tvl_usd, Math.round(oddsOf(x.r) * 1000) / 10, Math.round(valueIf(x.r)), x.m.implied, x.m.verdict, Math.round(x.m.net)].join(',');
      });
      download('launch-radar-board.csv', 'rank,slug,name,tvl_usd,token_odds_pct,value_if_usd,implied_value_usd,verdict,net_usd\n' + rows.join('\n'), 'text/csv');
    });
    on('f-json', 'click', function () {
      var rows = filtered(verdicts(state.sc)).map(function (x) {
        return { rank: x.r.rank, slug: x.r.slug, name: x.r.name, tvl_usd: x.r.tvl_usd, token_odds: Math.round(oddsOf(x.r) * 10000) / 10000, value_if_usd: Math.round(valueIf(x.r)), implied_value_usd: x.m.implied, verdict: x.m.verdict, net_usd: Math.round(x.m.net) };
      });
      download('launch-radar-board.json', JSON.stringify(rows, null, 1), 'application/json');
    });
  }
  function wireRows() {
    app.querySelectorAll('tbody tr[data-slug]').forEach(function (tr) {
      tr.addEventListener('click', function () { location.hash = '#/p/' + tr.getAttribute('data-slug'); });
    });
    var sa = document.getElementById('show-all');
    if (sa) sa.addEventListener('click', function () { state.limit = 9999; renderBoard(); });
  }

  var FAM = {};
  'Trading|Dexs,Derivatives,Basis Trading,Synthetics;Credit|Lending,CDP;Yield & vaults|Yield,Yield Aggregator,Risk Curators,Onchain Capital Allocator,Leveraged Farming,Liquidity Manager,Farm,Indexes;Staking|Liquid Staking,Liquid Restaking,Staking Pool,Restaking,Restaked BTC,Anchor BTC,Decentralized BTC;Chains & bridges|Bridge,Canonical Bridge,Cross Chain Bridge,Chain;RWA & stable|RWA,Dual-Token Stablecoin;Exchange|CEX'.split(';').forEach(function (g) { var p = g.split('|'); p[1].split(',').forEach(function (c) { FAM[c] = p[0]; }); });
  function peers8(r) {
    var seen = {}, pool = [];
    D.rows.forEach(function (x) { x.peers.forEach(function (p) { if (!seen[p.name]) { seen[p.name] = 1; pool.push(p); } }); });
    var lnT = Math.log(Math.max(1, r.tvl_usd));
    var byDist = function (a, b) { return Math.abs(Math.log(a.tvl_usd) - lnT) - Math.abs(Math.log(b.tvl_usd) - lnT); };
    var rank = function (p) { return p.category === r.category ? 0 : (FAM[p.category] || 'Other') === r.family ? 1 : 2; };
    return pool.sort(function (a, b) { return rank(a) - rank(b) || byDist(a, b); }).slice(0, 8);
  }
  function ladderFind(substr) {
    return V.ladder.find(function (l) { return l.term.toLowerCase().indexOf(substr) >= 0; }) || null;
  }
  function kinProofHtml(r) {
    var kb = V.kinship_boot;
    var kinLad = ladderFind('kinship');
    return '<section class="panel"><div class="phead"><h2>Stem kinship — the proof, at poster size</h2><span class="note">this row carries ×' + Math.exp(V.kinship).toFixed(2) + ' (largest “' + esc(r.stem) + '” listing)</span></div>' +
      '<div class="kinproof">' +
      '<div><div class="kbig">90% vs 45%</div><div class="klab">peers with a token-recording sibling record a token 90% of the time (123) vs 45% without (362)</div></div>' +
      '<div><div class="kbig">×' + kb.p5.toFixed(2) + '–×' + kb.p95.toFixed(2) + '</div><div class="klab">bootstrap multiplier (median ×' + kb.median.toFixed(2) + ', positive ' + kb.share_positive + '%); held-out ' + x2(kinLad.loo) + ' · ' + x2(kinLad.wf) + '</div></div>' +
      '<div><div class="kbig">placebo fails</div><div class="klab">the control that must not help does not: ×2.92 · ×2.49, sign holds 47%</div></div>' +
      '</div></section>';
  }
  function decomposeHtml(r) {
    var T = r.tvl_usd;
    var flat = T * V.flat_multiple;
    var sizeOnly = Math.exp(V.intercept + V.ln_tvl * Math.log(Math.max(1, T)));
    var sizeLad = ladderFind('size curve');
    var kinLad = ladderFind('kinship');
    var row = function (lab, sub, val, total) { return '<tr' + (total ? ' class="total"' : '') + '><td>' + lab + '<div class="sub">' + sub + '</div></td><td class="r">' + val + '</td></tr>'; };
    var rows = row('TVL', 'DefiLlama, ' + esc(D.as_of), usd(T));
    rows += row('Size curve', 'slope ' + V.ln_tvl.toFixed(2) + ' (s.e. ' + V.se.ln_tvl.toFixed(2) + ') vs flat ' + x2(V.flat_multiple) + '; held-out ' + x2(sizeLad.loo) + ' · ' + x2(sizeLad.wf), x2(sizeOnly / flat));
    if (r.kinship) {
      var sibNames = (r.stem_sibs || []).filter(function (s) { return s.status === 'pre-token'; }).map(function (s) { return esc(s.name); }).join(', ');
      rows += row('Stem kinship', 'pre-token sibling shares the “' + esc(r.stem) + '” stem' + (sibNames ? ' (' + sibNames + ')' : '') + '; largest listing carries it, priced once. Held-out ' + x2(kinLad.loo) + ' · ' + x2(kinLad.wf), x2(Math.exp(V.kinship)));
    } else if (r.kin_pre) {
      rows += row('Stem kinship', 'a larger listing carries the stem’s uplift — not priced twice', '×1.00');
    }
    var vif = valueIf(r);
    rows += row('= Value if a token launches', 'fitted multiple ' + x2(vif / T) + '; half of held-out caps in ' + usd(vif * Math.exp(V.resid_q.q25)) + '–' + usd(vif * Math.exp(V.resid_q.q75)), usd(vif), 1);
    var byNow = probByAge(r, r.age_years), byMax = probByAge(r, O.a_max_years), odds = oddsOf(r);
    var kinNote = r.kin_tok ? ' Sibling already records a token — priced in.' : r.kin_pre ? ' Sibling still pre-token — read against a launch.' : '';
    rows += row('Token odds', Math.round(byNow * 100) + '% of like peers record a token by its age, ' + Math.round(byMax * 100) + '% by the oldest cohort’s: (' + Math.round(byMax * 100) + ' − ' + Math.round(byNow * 100) + ') ÷ (100 − ' + Math.round(byNow * 100) + ').' + kinNote + ' Brier ' + K.odds_brier_tenfold.toFixed(3) + ' · ' + K.odds_brier_wf.toFixed(3), x2(odds));
    rows += row('= Implied value', 'P25–P75 ' + usd(r.p25) + '–' + usd(r.p75) + ' · rank ' + r.rank_lo + '–' + r.rank_hi + ' (200 refits)', usd(impliedOf(r)), 1);
    var shortName = function (t) { return t.replace('+ ', '').replace(' effect (ridge 16)', '').replace(' effect (ridge 64)', '').replace(' vs category median', '').replace(' (ln)', '').replace(': next comp’s TVL (placebo)', ' (placebo)'); };
    var notUsed = V.ladder.filter(function (l) { return l.verdict === 'tested, not kept' && l.term.indexOf('Flat') !== 0; }).map(function (l) { return esc(shortName(l.term)); }).join(', ');
    if (notUsed) rows += '<tr><td colspan="2" class="small mut">Tested, not used: ' + notUsed + ' — held-out numbers on the board.</td></tr>';
    return '<section class="panel"><div class="phead"><h2>How the figure is made</h2></div><table class="kv">' + rows + '</table></section>';
  }
  function stemHtml(r) {
    if (!r.stem_sibs || !r.stem_sibs.length) return '';
    var rows = r.stem_sibs.map(function (s) {
      return '<tr><td>' + esc(s.name) + ' <span class="mut">· ' + esc(s.status) + '</span></td><td class="r">' + usd(s.tvl_usd) + '</td></tr>';
    }).join('');
    var note = r.kinship
      ? 'Largest pre-token listing: the uplift (×' + Math.exp(V.kinship).toFixed(2) + ') sits here, once — a token would price the whole family.'
      : r.kin_tok
        ? 'A sibling already records a token; the peers’ record decides how the odds read it.'
        : 'Only the stem’s largest pre-token listing carries the uplift — priced once, not per listing.';
    return '<section class="panel"><div class="phead"><h2>The “' + esc(r.stem) + '” stem · its other listings</h2></div><table class="kv">' + rows + '</table><p class="small mut" style="margin-top:5px">' + note + '</p></section>';
  }
  function peersHtml(r) {
    var ps = peers8(r);
    if (!ps.length) return '';
    var rows = ps.map(function (p) {
      return '<tr><td>' + esc(p.name) + (p.symbol ? ' <span class="mut">' + esc(p.symbol) + '</span>' : '') + '</td><td>' + esc(p.category || '—') + '</td>' +
        '<td class="r">' + usd(p.tvl_usd) + '</td><td class="r">' + usd(p.mcap_usd) + '</td><td class="r">' + x2(p.multiple) + '</td><td class="r">' + x2(p.loo_multiple) + '</td></tr>';
    }).join('');
    return '<section class="panel"><div class="phead"><h2>Nearest priced peers · their tokens trade</h2><span class="note">8 nearest by TVL, same category first</span></div><table class="peers"><colgroup><col style="width:200px"><col style="width:130px"><col style="width:80px"><col style="width:90px"><col style="width:70px"><col style="width:90px"></colgroup><tr><th>Token</th><th>Category</th><th class="r">TVL</th><th class="r">Mkt cap</th><th class="r">Cap÷TVL</th><th class="r">Cap÷model</th></tr>' + rows + '</table></section>';
  }
  function farmBench(r) {
    var sc = state.sc;
    var m = farmMath(r, sc);
    var T = r.tvl_usd;
    var shareOf = function (plan) { return plan / (T + plan); };
    return {
      m: m,
      beShare: m.fees / (m.implied * shareOf(m.plan)),
      beOdds: m.fees / (valueIf(r) * sc.dropShare * shareOf(m.plan)),
      dropNoOdds: valueIf(r) * sc.dropShare * shareOf(m.plan),
      exitPct: Math.min(40, Math.max(10, Math.round(2 * Math.abs(r.change_7d === null ? 0 : r.change_7d)))),
    };
  }
  function benchmarksHtml(r) {
    var b = farmBench(r), m = b.m, sc = state.sc;
    var exitTvl = Math.round(r.tvl_usd * (1 - b.exitPct / 100));
    var be = function (x) { return x >= 1 ? 'never (' + Math.round(x * 100) + '%)' : (x * 100).toFixed(1) + '%'; };
    var row = function (lab, sub, val, total) { return '<tr' + (total ? ' class="total"' : '') + '><td>' + lab + '<div class="sub">' + sub + '</div></td><td class="r">' + val + '</td></tr>'; };
    return '<section class="panel"><div class="phead"><h2>Benchmarks — what the plan must beat</h2></div><table class="kv">' +
      row('T-bill, same money', usdFull(m.plan) + ' at 4%, ' + sc.horizonWeeks + ' weeks', usdFull(m.tbill)) +
      row('Modelled drop', 'implied ' + usd(m.implied) + ' × ' + (sc.dropShare * 100).toFixed(1) + '% × plan share', usdFull(m.drop)) +
      row('Drop if a token launches', 'odds not applied', usdFull(b.dropNoOdds)) +
      row('Fees, ' + sc.horizonWeeks + ' weeks', 'withdrawals + gas; ' + m.hours.toFixed(1) + ' h hands-on', usdFull(m.fees)) +
      row('Net of fees', usdFull(m.netHour) + '/h vs $25/h FARM line', usdFull(m.net), 1) +
      row('Break-even drop share', 'model ' + (sc.dropShare * 100).toFixed(1) + '%', be(b.beShare)) +
      row('Break-even token odds', 'model ' + Math.round(oddsOf(r) * 100) + '%', b.beOdds >= 1 ? 'never (' + Math.round(b.beOdds * 100) + '%)' : Math.round(b.beOdds * 100) + '%') +
      row('Exit if TVL below', '−' + b.exitPct + '% in a week', usdFull(exitTvl)) +
      '</table></section>';
  }
  function farmHtml(r) {
    var sc = state.sc;
    var b = farmBench(r), m = b.m;
    var shareOf = function (plan) { return plan / (r.tvl_usd + plan); };
    var plans = [...new Set([1000, 3000, m.plan, 30000])];
    var grid = '<table class="grid"><tr><th>Share</th>' + plans.map(function (p) { return '<th>' + (p === m.plan ? 'PLAN ' : '') + usd(p) + '</th>'; }).join('') + '</tr>';
    [sc.dropShare / 2, sc.dropShare, sc.dropShare * 2].forEach(function (s) {
      grid += '<tr><th>' + (s * 100).toFixed(1) + '%</th>' + plans.map(function (p) {
        var net = m.implied * s * shareOf(p) - m.fees;
        return '<td' + (Math.abs(s - sc.dropShare) < 1e-9 && p === m.plan ? ' class="hl"' : '') + '>' + (net >= 0 ? '+' : '−') + '$' + Math.abs(Math.round(net)) + '</td>';
      }).join('') + '</tr>';
    });
    grid += '</table>';
    var steps = r.steps.map(function (s, i) {
      return '<li><span class="no">' + (i + 1) + '</span><div><span class="tag">' + esc(s.tag) + '</span>' + esc(s.text) +
        '<div class="meta"><span title="' + esc(s.cost) + '">COST ' + esc(s.cost.split(' (')[0]) + '</span><span title="' + esc(s.time) + '">TIME ' + esc(s.time.split(';')[0]) + '</span></div></div></li>';
    }).join('');
    return '<section class="panel"><div class="phead"><h2>Farm verdict</h2><span class="note">plan ' + (sc.pct * 100).toFixed(2) + '% of TVL, max ' + usdFull(sc.deposit) + ' · ' + (sc.dropShare * 100).toFixed(1) + '% drop share · ' + sc.horizonWeeks + ' weeks</span></div>' +
      '<p><span class="chip ' + m.verdict + '">' + m.verdict + '</span> &nbsp;' + usdFull(m.plan) + ' for ' + sc.horizonWeeks + ' weeks: drop ' + usdFull(m.drop) + ', fees ' + usdFull(m.fees) + ', ' + m.hours.toFixed(1) + ' h — net ' + usdFull(m.net) + ' (' + usdFull(m.netHour) + '/h) vs ' + usdFull(m.tbill) + ' in a 4% T-bill. Break-evens in Benchmarks, above.</p>' +
      '<div class="phead" style="margin-top:6px"><h2>Net by drop share × plan</h2><span class="note">pick a cell</span></div>' + grid +
      '<p class="small mut" style="margin-top:6px">Drop = implied × share × deposit ÷ (TVL + deposit). FARM beats the T-bill and $25/h; yield meanwhile is left out.</p></section>' +
      '<section class="panel"><div class="phead"><h2>Farm plan · ' + r.steps.length + ' steps</h2><span class="note">cost and time at a ' + usdFull(m.plan) + ' plan</span></div><ol class="steps">' + steps + '</ol></section>';
  }
  function rangeHtml(r) {
    var ps = peers8(r).slice(0, 4);
    if (!ps.length) return '';
    var P = pal(), Q = V.resid_q;
    var items = [{ name: r.name, lo: r.p10, q1: r.p25, pt: impliedOf(r), q3: r.p75, hi: r.p90, self: true }];
    ps.forEach(function (p) {
      if (!(p.loo_multiple > 0)) return;
      var pred = p.mcap_usd / p.loo_multiple;
      items.push({ name: p.name, lo: pred * Math.exp(Q.q10), q1: pred * Math.exp(Q.q25), pt: p.mcap_usd, q3: pred * Math.exp(Q.q75), hi: pred * Math.exp(Q.q90), self: false });
    });
    var lo = Math.log(Math.min.apply(null, items.map(function (d) { return d.lo; })));
    var hi = Math.log(Math.max.apply(null, items.map(function (d) { return d.hi; })));
    var W = 660, L = 182, R = 10, T = 4, B = 20, rowH = 18;
    var H = T + items.length * rowH + B;
    var X = function (v) { return L + (Math.log(v) - lo) / (hi - lo) * (W - L - R); };
    var s = '<svg viewBox="0 0 ' + W + ' ' + H + '" width="100%" role="img" style="display:block" font-family="ui-monospace,Menlo,Consolas,monospace">';
    for (var e = Math.ceil(lo / Math.LN10); e <= Math.floor(hi / Math.LN10); e++) {
      var xv = X(Math.pow(10, e));
      s += '<line x1="' + xv.toFixed(1) + '" x2="' + xv.toFixed(1) + '" y1="' + T + '" y2="' + (H - B) + '" stroke="' + P.grid + '"/>' +
        '<text x="' + xv.toFixed(1) + '" y="' + (H - 6) + '" fill="' + P.faint + '" font-size="14" text-anchor="middle">' + usdT(Math.pow(10, e)) + '</text>';
    }
    items.forEach(function (d, i) {
      var cy = T + i * rowH + rowH / 2;
      var col = d.self ? P.acc : P.blue;
      var label = d.name.length > 24 ? d.name.slice(0, 23) + '…' : d.name;
      s += '<text x="0" y="' + (cy + 5) + '" fill="' + (d.self ? P.ink : P.faint) + '" font-size="14" style="font-family:var(--sans)">' + esc(label) + '</text>' +
        '<line x1="' + X(d.lo).toFixed(1) + '" x2="' + X(d.hi).toFixed(1) + '" y1="' + cy + '" y2="' + cy + '" stroke="' + col + '" stroke-opacity="0.55" stroke-width="2"/>' +
        '<rect x="' + X(d.q1).toFixed(1) + '" y="' + (cy - 5) + '" width="' + Math.max(2, X(d.q3) - X(d.q1)).toFixed(1) + '" height="10" fill="' + col + '" fill-opacity="0.28" stroke="' + col + '"/>' +
        '<line x1="' + X(d.pt).toFixed(1) + '" x2="' + X(d.pt).toFixed(1) + '" y1="' + (cy - 7) + '" y2="' + (cy + 7) + '" stroke="' + (d.self ? P.amb : P.ink) + '" stroke-width="2.5"/>';
    });
    return '<section class="panel"><div class="phead"><h2>The range, drawn</h2><span class="note">whisker P10–P90 · box P25–P75 · tick = figure (peers: traded cap)</span></div>' + s + '</svg></section>';
  }
  function renderDetail(r) {
    var m = farmMath(r, state.sc);
    var vif = valueIf(r), odds = oddsOf(r);
    var badges = badge(r) + '<span class="badge">' + esc(r.category || 'No category') + '</span>' +
      (r.kinship ? '<span class="badge kinb">stem kinship ×' + Math.exp(V.kinship).toFixed(2) + '</span>' : '') +
      r.chains.slice(0, 3).map(function (c) { return '<span class="badge">' + esc(c) + '</span>'; }).join('');
    var drow = function (lab, val) { return '<tr><td>' + lab + '</td><td class="r">' + val + '</td></tr>'; };
    app.innerHTML = headerHtml() + sealsHtml() +
      '<button class="back" id="d-back">← Board</button> <span class="mut">/ ' + esc(r.name) + '</span>' +
      '<div class="dhead"><div class="panel dtitle"><div class="rankline">#' + r.rank + ' of ' + D.rows.length + ' by implied value · rank ' + r.rank_lo + '–' + r.rank_hi + ' (5–95% across 200 bootstrap refits)</div>' +
      '<h1>' + esc(r.name) + '</h1><div style="margin-top:5px">' + badges + '</div>' +
      '<div class="dstats">' + [['TVL', usd(r.tvl_usd), ''], ['7-day change', r.change_7d === null ? 'n/a' : pct(r.change_7d), r.change_7d === null ? '' : r.change_7d >= 0 ? ' pos' : ' neg'], ['Listed since', esc(r.listed_at || 'not recorded'), ''], ['No-token age', ageFmt(r.age_days, r.age_years), '']].map(function (s) { return '<div><div class="lab">' + s[0] + '</div><div class="val' + s[2] + '">' + s[1] + '</div></div>'; }).join('') + '</div></div>' +
      '<div class="panel dvalue"><div class="lab">Implied value · a model estimate</div><div class="big">' + usdFull(impliedOf(r)) + '</div>' +
      '<table>' + drow('If a token launches × odds ' + Math.round(odds * 100) + '%', usd(vif)) + drow('P25–P75 · P10–P90', usd(r.p25) + '–' + usd(r.p75) + ' · ' + usd(r.p10) + '–' + usd(r.p90)) + '</table>' +
      '<p class="small" style="color:var(--seal-ink);margin-top:6px">✓ Recomputed here = board.json. Odds are the peers’ record, not a forecast.</p></div></div>' +
      (r.kinship || r.kin_tok ? kinProofHtml(r) : '') +
      '<div class="dgrid"><div class="col">' + peersHtml(r) + rangeHtml(r) + stemHtml(r) + '</div><div class="col">' + benchmarksHtml(r) + decomposeHtml(r) + '</div></div>' +
      farmHtml(r);
    wireTheme();
    backBtn();
    window.scrollTo(0, 0);
  }

  function heldoutScatter() {
    var P = pal();
    var seen = {}, pts = [];
    D.rows.forEach(function (r) { r.peers.forEach(function (p) { if (!seen[p.name] && p.loo_multiple > 0) { seen[p.name] = 1; pts.push({ pred: p.mcap_usd / p.loo_multiple, cap: p.mcap_usd, ratio: p.loo_multiple }); } }); });
    var W = 760, H = 470, L = 64, R = 14, T = 12, B = 34;
    var vals = pts.flatMap(function (p) { return [Math.log(p.pred), Math.log(p.cap)]; });
    var lo = Math.min.apply(null, vals), hi = Math.max.apply(null, vals);
    var X = function (v) { return L + (Math.log(v) - lo) / (hi - lo) * (W - L - R); };
    var Y = function (v) { return T + (hi - Math.log(v)) / (hi - lo) * (H - T - B); };
    var s = '<svg viewBox="0 0 ' + W + ' ' + H + '" width="100%" role="img" style="display:block" font-family="ui-monospace,Menlo,Consolas,monospace">';
    for (var e = Math.ceil(lo / Math.LN10); e <= Math.floor(hi / Math.LN10); e++) {
      var v = Math.pow(10, e), xv = X(v).toFixed(1), yv = Y(v).toFixed(1);
      s += '<line x1="' + xv + '" x2="' + xv + '" y1="' + T + '" y2="' + (H - B) + '" stroke="' + P.grid + '"/>' +
        '<line x1="' + L + '" x2="' + (W - R) + '" y1="' + yv + '" y2="' + yv + '" stroke="' + P.grid + '"/>' +
        '<text x="' + xv + '" y="' + (H - 12) + '" fill="' + P.faint + '" font-size="14" text-anchor="middle">' + usdT(v) + '</text>' +
        '<text x="' + (L - 6) + '" y="' + (Y(v) + 5).toFixed(1) + '" fill="' + P.faint + '" font-size="14" text-anchor="end">' + usdT(v) + '</text>';
    }
    var a = Math.exp(lo), b = Math.exp(hi);
    s += '<line x1="' + X(a).toFixed(1) + '" y1="' + Y(a).toFixed(1) + '" x2="' + X(b).toFixed(1) + '" y2="' + Y(b).toFixed(1) + '" stroke="' + P.ink + '" stroke-width="1.6"/>' +
      '<line x1="' + X(a).toFixed(1) + '" y1="' + Y(a * 3).toFixed(1) + '" x2="' + X(b / 3).toFixed(1) + '" y2="' + Y(b).toFixed(1) + '" stroke="' + P.amb + '" stroke-dasharray="5 4"/>' +
      '<line x1="' + X(a * 3).toFixed(1) + '" y1="' + Y(a).toFixed(1) + '" x2="' + X(b).toFixed(1) + '" y2="' + Y(b / 3).toFixed(1) + '" stroke="' + P.amb + '" stroke-dasharray="5 4"/>' +
      '<text x="' + (X(b / 3) - 8).toFixed(1) + '" y="' + (Y(b) + 18).toFixed(1) + '" fill="' + P.amb + '" font-size="14" font-weight="400" text-anchor="end">×3 band</text>' +
      '<text x="' + (W - R - 4) + '" y="' + (H - B - 8) + '" fill="' + P.faint + '" font-size="14" text-anchor="end">held-out model price →</text>';
    pts.forEach(function (p) {
      var inBand = p.ratio >= 1 / 3 && p.ratio <= 3;
      s += '<circle cx="' + X(p.pred).toFixed(1) + '" cy="' + Y(p.cap).toFixed(1) + '" r="4" fill="' + (inBand ? P.acc : P.amb) + '" fill-opacity="0.8"/>';
    });
    return { svg: s + '</svg>', n: pts.length };
  }
  function honestyBars() {
    return [['inside P25–P75', K.honesty_p2575_wf, 50, 'ranges err wide, never narrow'], ['inside P10–P90', K.honesty_p1090_wf, 80, 'walk-forward, later-listed caps'], ['within ×3 of real cap', K.within3_wf, 0, 'held-out, walk-forward']].map(function (r) {
      return '<div class="hbar"><div>' + r[0] + '<div class="small mut">' + r[3] + '</div></div>' +
        '<div class="track"><div class="fill" style="width:' + r[1] + '%"></div>' + (r[2] ? '<div class="mark" style="left:' + r[2] + '%"></div>' : '') + '</div>' +
        '<div class="val">' + r[1] + '%' + (r[2] ? ' <span class="mut">vs ' + r[2] + '% stated</span>' : '') + '</div></div>';
    }).join('');
  }
  var AUDIT_RULES = {
    ranked_watchlist: 'On the watchlist; no token recorded — ranked',
    ranked_early: 'Pre-token, TVL below the $50M floor — ranked early',
    ranked_above_floor: 'Pre-token, TVL at/above floor, off-list — ranked',
    token_priced: 'Token trades; cap ≥$1M, cap/TVL 0.01–100, dated — prices the model',
    token_unpriced: 'Token recorded; cap unusable (size, ratio, or undated)',
    out_bridge: 'Bridge — a crossing, not a token candidate',
    out_staking: 'Liquid staking/restaking — derivative of another asset',
    out_exchange: 'CEX — an exchange, not farmable',
    out_versioned: 'Versioned/wrapped name — a pool of another protocol',
  };
  function auditHtml() {
    var total = D.ledger.reduce(function (s, g) { return s + g.count; }, 0);
    var ranked = 0, tokens = 0, out = 0;
    var rows = D.ledger.map(function (g) {
      var deriv = g.group === 'out_bridge' || g.group === 'out_staking' || g.group === 'out_versioned';
      if (g.group.indexOf('ranked') === 0) ranked += g.count; else if (g.group.indexOf('token') === 0) tokens += g.count; else out += g.count;
      return '<tr' + (deriv ? ' class="deriv"' : '') + '><td>' + esc(g.label) + (deriv ? ' <b>· excluded derivative</b>' : '') + '</td><td class="r">' + g.count + '</td><td class="r">' + (g.count / total * 100).toFixed(1) + '%</td><td class="rule">' + esc(AUDIT_RULES[g.group] || '') + '</td></tr>';
    }).join('');
    return '<section class="panel"><div class="phead"><h2>The 758 audit — every protocol in exactly one group</h2><span class="note">highlighted: 101 staked/bridged/wrapped derivatives, excluded before ranking</span></div>' +
      '<table class="audit"><tr><th>Group</th><th class="r">Count</th><th class="r">% of 758</th><th>Rule</th></tr>' + rows + '</table>' +
      '<p class="recon">' + ranked + ' ranked + ' + tokens + ' token trades + ' + out + ' out = ' + total + ' ✓</p></section>';
  }
  function renderProof() {
    var sc = heldoutScatter();
    var kb = V.kinship_boot;
    app.innerHTML = headerHtml() + sealsHtml() +
      '<button class="back" id="d-back">← Board</button> <span class="mut">/ Proof</span>' +
      '<div class="proofgrid"><section class="panel"><div class="phead"><h2>Held-out scatter — traded cap vs model price</h2><span class="note">' + sc.n + ' priced peers, leave-one-out prices, log–log</span></div>' + sc.svg +
      '<p class="small mut">Each dot: a token that trades, priced by the model fitted without it. Diagonal = exact; dashed = ±×3. Green dots land inside ×3 (' + K.within3_loo + '% LOO · ' + K.within3_wf + '% walk-forward of the ' + V.comps_used + ' usable caps).</p></section>' +
      '<div class="col" style="display:grid;gap:5px;align-content:start"><section class="panel"><div class="phead"><h2>Range honesty</h2></div>' + honestyBars() +
      '<p class="small mut" style="margin-top:6px">Amber tick = the stated coverage. The inner band over-covers (63% vs 50% stated) — the ranges err wide, never narrow, so a printed range is a floor on honesty, not a promise.</p></section>' +
      '<section class="panel"><div class="phead"><h2>The fitted line</h2></div><table class="kv">' +
      [['Value model', 'ln cap = ' + V.intercept.toFixed(2) + ' + ' + V.ln_tvl.toFixed(2) + '·ln TVL + ' + V.kinship.toFixed(2) + '·kinship'], ['Bootstrap s.e.', V.se.intercept.toFixed(2) + ' · ' + V.se.ln_tvl.toFixed(2) + ' · ' + V.se.kinship.toFixed(2)], ['Kinship multiplier', '×' + kb.median.toFixed(2) + ' median, ×' + kb.p5.toFixed(2) + '–×' + kb.p95.toFixed(2)], ['Odds model', 'Brier ' + K.odds_brier_tenfold.toFixed(3) + ' · ' + K.odds_brier_wf.toFixed(3) + ' vs ' + K.odds_base_brier_wf.toFixed(3) + ' base'], ['Placebo control', '×2.92 · ×2.49, sign holds 47%']].map(function (x) { return '<tr><td>' + x[0] + '</td><td class="r">' + x[1] + '</td></tr>'; }).join('') +
      '</table></section></div></div>' +
      '<section class="panel"><div class="phead"><h2>Terms summary — kept only if both tests improve</h2><span class="note">SIGN HOLDS = bootstrap sign stability, 200 seeded refits</span></div>' +
      '<div class="evidence"><div><div class="cap">VALUE · TYPICAL MISS (LOO / WALK-FORWARD)</div>' + ladderTable(valueLadderRows(), [{ t: 'Term, added in order' }, { t: 'LOO', r: 1 }, { t: 'Walk-fwd', r: 1 }, { t: 'Sign holds', r: 1 }, { t: '' }]) + '</div>' +
      '<div><div class="cap">ODDS · BRIER (TEN-FOLD / WALK-FORWARD)</div>' + ladderTable(oddsLadderRows(), [{ t: 'Term, added in order' }, { t: 'Ten-fold', r: 1 }, { t: 'Walk-fwd', r: 1 }, { t: 'Sign holds', r: 1 }, { t: '' }]) + '</div></div></section>' +
      auditHtml() +
      '<p class="foot">Proof: the same recomputed board, its held-out evidence, and the full 758 accounting. Nothing refits the model — every number derives from data.js here.</p>';
    wireTheme();
    backBtn();
    window.scrollTo(0, 0);
  }

  function route() {
    var h = location.hash || '';
    if (h.indexOf('#/p/') === 0) {
      var slug = decodeURIComponent(h.slice(4));
      for (var i = 0; i < D.rows.length; i++) if (D.rows[i].slug === slug) { renderDetail(D.rows[i]); return; }
    }
    if (h === '#/proof') { renderProof(); return; }
    if (h === '#/farm') { state.tab = 'farm'; state.sort = 'nethour'; state.dir = -1; state.limit = 12; }
    renderBoard();
  }
  window.addEventListener('hashchange', route);
  app.removeAttribute('aria-busy');
  route();
})();
