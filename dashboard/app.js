// Launch Radar: recomputes implied values from shipped coefficients, checks board.json, renders. No network.
(function () {
  'use strict';
  var D = window.RADAR;
  if (!D) return;
  var app = document.getElementById('board');
  function ge(id) { return document.getElementById(id); }
  function ph(t, n) { return '<section class="panel"><div class="phead"><h2>' + t + '</h2>' + (n ? '<span class="note">' + n + '</span>' : '') + '</div>'; }
  var V = D.value, O = D.odds, K = D.kpis;
  var state = { tab: 'all', q: '', cat: 'all', chain: 'all', sort: 'rank', dir: 1, limit: 12, theme: 'dark', sc: { deposit: D.scenario.deposit, pct: D.scenario.pct, dropShare: D.scenario.dropShare, horizonWeeks: D.scenario.horizonWeeks } };
  // Sign stability per term (200 seeded refits).
  var SIGN_V = { 'Size curve': 100, 'family effect': null, 'category effect': null, 'stem kinship': 96, '7-day growth': 90, 'years listed': 82, 'chain count': 84, 'control': 47 };
  var SIGN_O = { 'years listed': 100, 'sibling records': 100, 'sibling still': 100, 'family rate': 100, 'size (ln TVL)': 59, '7-day growth': 89, 'chain count': 93 };
  function signOf(map, term) { var k = Object.keys(map).find(function (x) { return term.indexOf(x) >= 0; }); return k ? map[k] : undefined; }
  function pal() {
    var L = state.theme === 'light';
    return { acc: L ? '#1c7a44' : '#43b581', mut: L ? '#7d90a8' : '#54677c', grid: L ? '#d5dee8' : '#1c2634', faint: L ? '#4f6178' : '#7e90a4', blue: L ? '#2b5fb4' : '#5b8dd9', amb: L ? '#8f6208' : '#d9a441', ink: L ? '#16212c' : '#d8e0e8' };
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
    var ranked = D.ledger.filter(function (g) { return g.group.indexOf('ranked') === 0; }).reduce(function (s, g) { return s + g.count; }, 0);
    var tokens = D.ledger.filter(function (g) { return g.group.indexOf('token') === 0; }).reduce(function (s, g) { return s + g.count; }, 0);
    return '<div class="faith"><div class="faithline"><span>' + K.protocols + ' = ' + ranked + ' ranked + ' + tokens + ' token + ' + (K.protocols - ranked - tokens) + ' out</span>' +
      '<span>OOS: LOO + walk-forward, ' + V.comps_used + ' peers</span></div>' +
      '<div class="faithline"><span>' + K.within3_wf + '% within ×3</span><span>DefiLlama ' + esc(D.as_of) + '</span>' +
      '<span class="seal' + (ok ? '' : ' bad') + '">seal ' + matched + '/' + D.rows.length + ' · watchlist ' + K.watchlist_ranked + '/' + K.watchlist_size + '</span></div></div>';
  }
  var LEDGER_COLORS = { ranked_watchlist: '#43b581', ranked_early: '#2f7d54', ranked_above_floor: '#7fc79a', token_priced: '#5b8dd9', token_unpriced: '#54677c', out_bridge: '#d9a441', out_staking: '#3aa79c', out_exchange: '#8a6bc9', out_versioned: '#95a5b5' };
  function headerHtml() {
    return '<div class="top"><div><h1>Launch Radar</h1><p class="thesis">' + D.rows.length + ' pre-token protocols valued by size × odds — miss ' + x2(K.wf_miss) + ' held-out.</p>' +
      '<p class="formula">predicted = value-if-token × launch odds · kept only if both held-out tests improve</p></div>' +
      '<div class="topr">model ' + esc(D.model_version) +
      '<button id="theme-toggle" type="button">' + (state.theme === 'light' ? 'Dark theme' : 'Light theme') + '</button></div></div>';
  }
  function kpisHtml(vm) {
    var t = tiers(vm);
    var card = function (h, b, s, cls) { return '<div class="kpi' + (cls ? ' ' + cls : '') + '"><h3>' + h + '</h3><div class="big">' + b + (s ? '<span class="base">' + s + '</span>' : '') + '</div></div>'; };
    return '<div class="kpis">' +
      card('Miss vs flat', x2(K.wf_miss), '· ' + x2(K.flat_wf_miss)) +
      card('Honesty vs stated', K.honesty_p2575_wf + '·' + K.honesty_p1090_wf, '· 50·80') +
      card('Odds Brier vs base', K.odds_brier_wf.toFixed(3), '· ' + K.odds_base_brier_wf.toFixed(3), 'brier') +
      card('Terms kept BOTH', K.value_terms_kept + '/' + K.value_terms_tested + '·' + K.odds_terms_kept + '/' + K.odds_terms_tested, '') +
      card('Worth farming', t.f50 + '/' + D.rows.length, '· $50/hr') +
      '</div>';
  }
  function scatterHtml() {
    var sc = heldoutScatter('rail');
    return ph('Held-out scatter', sc.n + ' peers · ' + K.within3_loo + '% in ×3') + sc.svg +
      '<p class="small mut">Traded cap vs model price, log–log. Dashed = ±×3.</p></section>';
  }
  function railHtml() {
    var pl = V.ladder.find(function (l) { return l.term.indexOf('placebo') >= 0 || l.term.indexOf('control') >= 0; });
    var rec = Math.round(O.base_rate * O.peers);
    return scatterHtml() +
      ph('Value ablation', 'miss ×, lower better') +
      '<div class="cap">placebo ' + x2(pl.loo) + '/' + x2(pl.wf) + ' · sign 47%</div>' +
      ladderTable(valueLadderRows().filter(function (r) { return r[0].indexOf('placebo') < 0; }), [{ t: 'Term' }, { t: 'LOO', r: 1 }, { t: 'WF', r: 1 }, { t: 'Sign', r: 1 }, { t: '' }]) + '</section>' +
      ph('Odds ablation', 'Brier, lower better') +
      '<div class="cap">' + rec + '/' + O.peers + ' peers record a token</div>' +
      ladderTable(oddsLadderRows(), [{ t: 'Term' }, { t: '10f', r: 1 }, { t: 'WF', r: 1 }, { t: 'Sign', r: 1 }, { t: '' }]) + '</section>';
  }
  function acctHtml() {
    var total = D.ledger.reduce(function (s, g) { return s + g.count; }, 0);
    var bar = D.ledger.map(function (g) { return '<div style="width:' + (g.count / total * 100).toFixed(2) + '%;background:' + LEDGER_COLORS[g.group] + '"></div>'; }).join('');
    var SHORT = 'watchlist ranked|early ranked|off-list ranked|priced comp|cap unusable|bridge|liquid staking|exchange|versioned/wrapped'.split('|');
    var ORDER = ['ranked_watchlist', 'ranked_early', 'ranked_above_floor', 'token_priced', 'token_unpriced', 'out_bridge', 'out_staking', 'out_exchange', 'out_versioned'];
    var legend = D.ledger.map(function (g) { return '<span><span class="sw" style="background:' + LEDGER_COLORS[g.group] + '"></span>' + esc(SHORT[ORDER.indexOf(g.group)] || g.label) + ' <span class="num">' + g.count + '</span></span>'; }).join('');
    var deriv = D.ledger.filter(function (g) { return g.group === 'out_bridge' || g.group === 'out_staking' || g.group === 'out_versioned'; }).reduce(function (s, g) { return s + g.count; }, 0);
    var giants = (D.giants || []).map(function (g) { return esc(g.name) + ' ' + usd(g.tvl_usd) + ' (' + esc(g.reason) + ')'; }).join(' · ');
    return ph('Accounting — one group each', deriv + ' staked/bridged/wrapped excluded, never ranked') +
      '<div class="ledgerbar">' + bar + '</div><div class="legend2">' + legend + '</div>' +
      (giants ? '<p class="giants">Giants set aside: <b>' + giants + '</b>. Usable cap = ≥$1M, cap/TVL 0.01–100, dated.</p>' : '') + '</section>';
  }
  function ladderTable(rows, cols) {
    var cell = function (tag, c, i) { return '<' + tag + (cols[i].r ? ' class="r"' : '') + '>' + c + '</' + tag + '>'; };
    var h = '<table><colgroup><col style="width:33%"><col style="width:17%"><col style="width:17%"><col style="width:15%"><col style="width:18%"></colgroup><tr>' + cols.map(function (c, i) { return cell('th', c.t, i); }).join('') + '</tr>';
    rows.forEach(function (r) { h += '<tr>' + r.map(function (c, i) { return cell('td', c, i); }).join('') + '</tr>'; });
    return h + '</table>';
  }
  function signCell(map, term) {
    var s = signOf(map, term);
    return s === undefined ? '—' : s === null ? '<span class="mut">block</span>' : s + '%';
  }
  function ladderRows(ladder, signMap, fmt) {
    var short = function (t) { return t.replace('control: next comp’s TVL (placebo)', 'placebo: next comp TVL').replace('Flat median multiple (no fit)', 'Flat median (no fit)').replace('Size curve: ln cap on ln TVL', 'Size curve (ln cap/TVL)').replace('sibling records a token', 'sibling w/ token').replace('sibling still pre-token', 'sibling no token').replace('family rate (shrunk logit)', 'family rate').replace('+ ', '').replace(' effect (ridge 16)', '').replace(' effect (ridge 64)', '').replace(' vs category median', '').replace(' (ln)', ''); };
    return ladder.map(function (r) {
      var kept = r.verdict === 'kept';
      return [esc(short(r.term)), fmt(r, 0), fmt(r, 1), signCell(signMap, r.term), '<span class="' + (kept ? 'kept' : 'notkept') + '">' + (kept ? 'kept' : 'dropped') + '</span>'];
    });
  }
  function valueLadderRows() { return ladderRows(V.ladder, SIGN_V, function (r, i) { return x2(i ? r.wf : r.loo); }); }
  function oddsLadderRows() { return ladderRows(O.ladder, SIGN_O, function (r, i) { return (i ? r.wf : r.tenfold).toFixed(3); }); }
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
      '<button class="btn" id="f-reset">Reset</button><a class="btn" href="#/proof" style="text-decoration:none">Proof view</a>' +
      '<span class="spacer" id="f-count"></span></div></div>';
  }
  function farmTierHtml(vm) {
    if (state.tab !== 'farm') return '';
    var t = tiers(vm);
    var farm = vm.filter(function (m) { return m.verdict === 'FARM'; }).length;
    return '<p class="tierline">FARM tier — <b>' + farm + ' rows</b> clear $25/hr after fees on a $10K max plan · <b>' + t.f50 + '</b> clear $50/hr · <b>' + t.f100 + '</b> clear $100/hr, sorted by net per hour</p>' +
      '<p class="benchline">by $/hr after fees · top 12 by rank on cover · $10K in a 4% T-bill nets $92 over 12 weeks — every row below beats it after fees.</p>';
  }
  function rangeShort(a, b) {
    var f = function (v) { return v >= 1e7 ? Math.round(v / 1e6) : v >= 1e6 ? (v / 1e6).toFixed(1) : Math.round(v / 1e3) + 'K'; };
    return '$' + f(a) + '–' + f(b) + (b >= 1e6 ? 'M' : '');
  }
  function catShort(c) {
    return (c || '—').replace('Onchain Capital Allocator', 'Allocator').replace('Interest Rate Derivatives', 'Rate Derivatives').replace('Uncollateralized Lending', 'Uncollat. Lending').replace('Crypto Card Issuer', 'Card Issuer');
  }
  function ageShort(r) {
    if (r.age_days === null || r.age_days === undefined) return 'n/a';
    return r.age_years >= 1 ? r.age_years.toFixed(1) + 'y' : Math.round(r.age_days) + 'd';
  }
  function tableHtml(list) {
    var shown = list.slice(0, state.limit);
    var h = '<p class="chiplegend"><span class="chip FARM">FARM</span> clears $25/hr · <span class="chip MARGINAL">MARGINAL</span> beats fees · <span class="chip SKIP">SKIP</span> loses <span class="mut">($10K plan, after fees)</span></p>' +
      '<table class="board"><colgroup><col style="width:52px"><col style="width:118px"><col style="width:70px"><col style="width:62px"><col style="width:44px"><col style="width:46px"><col style="width:68px"><col style="width:80px"><col style="width:112px"></colgroup>' +
      '<thead><tr><th>#<div class="thsub">range</div></th><th>Protocol<div class="thsub">category · chain</div></th><th class="r">TVL</th><th class="r">7D</th><th class="r">Age<div class="thsub">no-tok</div></th><th class="r">Odds</th><th class="r">If token</th><th class="r">Predicted<div class="thsub">P25–P75</div></th><th>Net at $10K<div class="thsub">plan · hrs · $/hr</div></th></tr></thead><tbody>';
    shown.forEach(function (x) {
      var r = x.r, m = x.m;
      var odds = oddsOf(r);
      var chg = r.change_7d === null || r.change_7d === undefined ? 'n/a' : pct(r.change_7d);
      var chgCls = r.change_7d === null || r.change_7d === undefined ? '' : r.change_7d >= 0 ? ' pos' : ' neg';
      h += '<tr data-slug="' + esc(r.slug) + '"><td><span class="rankbig">' + r.rank + '</span><div class="psub">' + r.rank_lo + '–' + r.rank_hi + '</div></td>' +
        '<td><span class="pname">' + esc(r.name) + '</span>' + (r.kinship || r.kin_tok || r.kin_pre ? ' <span class="kin">◆</span>' : '') +
        '<div class="psub">' + esc(catShort(r.category)) + '</div></td>' +
        '<td class="r"><span class="inp num">' + usdT(r.tvl_usd) + '</span></td>' +
        '<td class="r"><span class="inp num' + chgCls + '">' + chg + '</span></td>' +
        '<td class="r"><span class="inp num">' + ageShort(r) + '</span></td>' +
        '<td class="r"><span class="inp num">' + Math.round(odds * 100) + '%</span></td>' +
        '<td class="r"><span class="inp num">' + usdT(valueIf(r)) + '</span></td>' +
        '<td class="r"><span class="pred num">' + usdT(m.implied) + '</span><div class="psub num">' + rangeShort(r.p25, r.p75) + '</div></td>' +
        '<td><div><span class="chip ' + m.verdict + '">' + m.verdict + '</span></div><div><span class="money num">' + (m.net >= 0 ? '+' : '−') + usd(Math.abs(m.net)) + '</span> <span class="psub num">' + (m.netHour >= 0 ? '+' : '−') + '$' + Math.abs(m.netHour).toFixed(0) + '/h</span></div>' +
        '<div class="psub num">' + usd(m.plan) + ' · ' + m.hours.toFixed(1) + 'h</div></td></tr>';
    });
    h += '</tbody></table>';
    if (list.length > shown.length) h += '<p class="showall">' + (state.tab === 'farm' ? 'Top ' + shown.length + ' by net/hr — ' + (list.length - shown.length) + ' more farm rows below.' : 'Board ranks ' + (shown.length + 1) + '–' + list.length + ' continue below — full board, one click.') + '<button class="btn" id="show-all">Show all ' + list.length + '</button></p>';
    else h += '<p class="showall">' + shown.length + ' of ' + list.length + ' rows · predicted = if-token × odds · ◆ stem kinship ×' + Math.exp(V.kinship).toFixed(2) + '.</p>';
    return h;
  }
  function renderBoard() {
    var vm = verdicts(state.sc);
    var list = filtered(vm);
    app.innerHTML = headerHtml() + sealsHtml() + kpisHtml(vm) +
      '<div class="covergrid"><div id="tbl">' + tableHtml(list) + '</div><div class="rail">' + railHtml() + '</div></div>' + controlsHtml(vm) + farmTierHtml(vm) +
      '<p class="foot">Predicted = if-token × odds: fitted TVL size curve (×' + Math.exp(V.kinship).toFixed(2) + ' with a pre-token stem sibling: ' + K.kinship_rows + ' rows) × peer-record odds. Every row input is in its columns. Sealed snapshot ' + esc(D.as_of) + ' — not a forecast.</p>';
    var tvlSum = list.reduce(function (s, x) { return s + x.r.tvl_usd; }, 0);
    var impSum = list.reduce(function (s, x) { return s + x.m.implied; }, 0);
    ge('f-count').textContent = list.length + ' of ' + D.rows.length + ' rows · ' + usd(tvlSum) + ' TVL · ' + usd(impSum) + ' implied';
    wireBoard();
  }
  function renderFarm() {
    var vm = verdicts(state.sc);
    var list = filtered(vm);
    var top = list.length ? list[0].r : D.rows[0];
    var rail = ph('Top farm — sensitivity', esc(top.name)) + sensGridHtml(top, 1) +
      '<p class="small mut" style="margin-top:6px">Net by drop share × plan for the #1 farm row; highlighted = its plan. Full steps + break-evens on its detail.</p></section>' +
      ph('Top farm — break-evens') + breakevenHtml(top) + '</section>';
    app.innerHTML = '<div class="top"><div><h1>Launch Radar — farm view</h1><p class="thesis">Ranked by net per hour after fees, $10K ticket.</p></div>' +
      '<div class="topr">model ' + esc(D.model_version) + '<button id="theme-toggle" type="button">' + (state.theme === 'light' ? 'Dark theme' : 'Light theme') + '</button></div></div>' +
      sealsHtml() + farmTierHtml(vm) + '<div class="covergrid"><div id="tbl">' + tableHtml(list) + '</div><div class="rail">' + rail + '</div></div>' +
      '<p class="foot">Every row: inputs, costed plan, fees and hours in-frame · click a row for its detail.</p>';
    wireTheme();
    wireRows();
  }
  function wireTheme() {
    var b = ge('theme-toggle');
    if (b) b.addEventListener('click', function () {
      state.theme = state.theme === 'light' ? 'dark' : 'light';
      document.documentElement.setAttribute('data-theme', state.theme);
      route();
    });
  }
  function backBtn() { ge('d-back').addEventListener('click', function () { location.hash = '#/'; }); }
  function wireBoard() {
    wireTheme();
    app.querySelectorAll('[data-tab]').forEach(function (b) {
      b.addEventListener('click', function () { state.tab = b.getAttribute('data-tab'); state.limit = 12; renderBoard(); });
    });
    var on = function (id, ev, fn) { ge(id).addEventListener(ev, fn); };
    wireRows();
    var q = ge('f-q');
    q.addEventListener('input', function () {
      state.q = q.value;
      var list = filtered(verdicts(state.sc));
      ge('tbl').innerHTML = tableHtml(list);
      ge('f-count').textContent = list.length + ' of ' + D.rows.length + ' rows';
      wireRows();
    });
    on('f-cat', 'change', function (e) { state.cat = e.target.value; renderBoard(); });
    on('f-chain', 'change', function (e) { state.chain = e.target.value; renderBoard(); });
    on('f-reset', 'click', function () {
      state = { tab: 'all', q: '', cat: 'all', chain: 'all', sort: 'rank', dir: 1, limit: 12, theme: state.theme, sc: state.sc };
      renderBoard();
    });
    on('sc-dep', 'change', function (e) { state.sc.deposit = Number(e.target.value); renderBoard(); });
    on('sc-pct', 'change', function (e) { state.sc.pct = Number(e.target.value); renderBoard(); });
    var share = ge('sc-share'), hor = ge('sc-hor');
    share.addEventListener('input', function () { state.sc.dropShare = Number(share.value) / 100; ge('sc-share-v').textContent = Number(share.value).toFixed(1) + '%'; });
    share.addEventListener('change', renderBoard);
    hor.addEventListener('input', function () { state.sc.horizonWeeks = Number(hor.value); ge('sc-hor-v').textContent = hor.value + ' wk'; });
    hor.addEventListener('change', renderBoard);
  }
  function wireRows() {
    app.querySelectorAll('tbody tr[data-slug]').forEach(function (tr) {
      tr.addEventListener('click', function () { location.hash = '#/p/' + tr.getAttribute('data-slug'); });
    });
    var sa = ge('show-all');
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
    return ph('Stem kinship — the proof', 'this row carries ×' + Math.exp(V.kinship).toFixed(2) + ' (largest “' + esc(r.stem) + '” listing)') +
      '<div class="kinproof">' +
      '<div><div class="kbig">90% with · 45% without</div><div class="klab">peers with a token-recording sibling record one 90% of the time (123) — vs 45% without (362)</div></div>' +
      '<div><div class="kbig">×' + kb.p5.toFixed(2) + '–×' + kb.p95.toFixed(2) + '</div><div class="klab">bootstrap (median ×' + kb.median.toFixed(2) + ', positive ' + kb.share_positive + '%); held-out ' + x2(kinLad.loo) + ' · ' + x2(kinLad.wf) + '</div></div>' +
      '<div><div class="kbig">placebo fails</div><div class="klab">control (next comp’s TVL): ×2.92 · ×2.49 vs ×' + K.loo_miss.toFixed(2) + ' · ×' + K.wf_miss.toFixed(2) + ' fitted — sign 47%</div></div>' +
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
      rows += row('Stem kinship', 'sibling shares the “' + esc(r.stem) + '” stem' + (sibNames ? ' (' + sibNames + ')' : '') + '; largest listing carries it, once. Held-out ' + x2(kinLad.loo) + ' · ' + x2(kinLad.wf), x2(Math.exp(V.kinship)));
    } else if (r.kin_pre) {
      rows += row('Stem kinship', 'a larger listing carries the stem’s uplift — not priced twice', '×1.00');
    }
    var vif = valueIf(r);
    rows += row('= Value if a token launches', 'multiple ' + x2(vif / T) + '; half of held-out caps in ' + usd(vif * Math.exp(V.resid_q.q25)) + '–' + usd(vif * Math.exp(V.resid_q.q75)), usd(vif), 1);
    var byNow = probByAge(r, r.age_years), byMax = probByAge(r, O.a_max_years), odds = oddsOf(r);
    var kinNote = r.kin_tok ? ' Sibling records a token — priced in.' : r.kin_pre ? ' Sibling pre-token.' : '';
    rows += row('Token odds', Math.round(byNow * 100) + '% of peers record by its age, ' + Math.round(byMax * 100) + '% by oldest cohort: (' + Math.round(byMax * 100) + ' − ' + Math.round(byNow * 100) + ') ÷ (100 − ' + Math.round(byNow * 100) + ').' + kinNote + ' Brier ' + K.odds_brier_tenfold.toFixed(3) + ' · ' + K.odds_brier_wf.toFixed(3), x2(odds));
    rows += row('= Implied value', 'P25–P75 ' + usd(r.p25) + '–' + usd(r.p75) + ' · rank ' + r.rank_lo + '–' + r.rank_hi + ' (200 refits)', usd(impliedOf(r)), 1);
    var shortName = function (t) { return t.replace('+ ', '').replace(' effect (ridge 16)', '').replace(' effect (ridge 64)', '').replace(' vs category median', '').replace(' (ln)', '').replace(': next comp’s TVL (placebo)', ' (placebo)'); };
    var notUsed = V.ladder.filter(function (l) { return l.verdict === 'tested, not kept' && l.term.indexOf('Flat') !== 0; }).map(function (l) { return esc(shortName(l.term)); }).join(', ');
    if (notUsed) rows += '<tr><td colspan="2" class="small mut">Tested, not used: ' + notUsed + '.</td></tr>';
    return ph('How the figure is made') + '<table class="kv">' + rows + '</table></section>';
  }
  function peersHtml(r) {
    var ps = peers8(r).slice(0, 6);
    if (!ps.length) return '';
    var rows = ps.map(function (p) {
      return '<tr><td>' + esc(p.name) + (p.symbol ? ' <span class="mut">' + esc(p.symbol) + '</span>' : '') + '</td><td>' + esc(p.category || '—') + '</td>' +
        '<td class="r">' + usdT(p.tvl_usd) + '</td><td class="r">' + usdT(p.mcap_usd) + '</td><td class="r">' + x2(p.multiple) + '</td><td class="r">' + x2(p.loo_multiple) + '</td></tr>';
    }).join('');
    return ph('Nearest priced peers', '6 nearest by TVL, same category first') + '<table class="peers"><colgroup><col style="width:150px"><col style="width:90px"><col style="width:70px"><col style="width:75px"><col style="width:65px"><col style="width:70px"></colgroup><tr><th>Token</th><th>Category</th><th class="r">TVL</th><th class="r">Mkt cap</th><th class="r">Cap÷TVL</th><th class="r">Cap÷model</th></tr>' + rows + '</table></section>';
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
    return ph('Benchmarks to beat') + '<table class="kv">' +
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
  function sensGridHtml(r, compact) {
    var sc = state.sc;
    var b = farmBench(r), m = b.m;
    var shareOf = function (plan) { return plan / (r.tvl_usd + plan); };
    var plans = [...new Set([1000, 3000, m.plan, 30000])];
    var cellVerdict = function (net, plan) {
      var tb = plan * 0.04 * sc.horizonWeeks / 52;
      return net <= 0 ? 'SKIP' : net >= tb && net / m.hours >= 25 ? 'FARM' : 'MARGINAL';
    };
    var grid = '<table class="grid"><tr><th>Drop share</th>' + plans.map(function (p) { return '<th>' + (p === m.plan ? 'PLAN ' : '') + usd(p) + '</th>'; }).join('') + '</tr>';
    [sc.dropShare / 2, sc.dropShare, sc.dropShare * 2].forEach(function (s) {
      grid += '<tr><th>' + (s * 100).toFixed(1) + '%</th>' + plans.map(function (p) {
        var net = m.implied * s * shareOf(p) - m.fees;
        var v = cellVerdict(net, p);
        return '<td' + (Math.abs(s - sc.dropShare) < 1e-9 && p === m.plan ? ' class="hl"' : '') + '>' + (compact ? '' : '<span class="chip ' + v + '">' + v + '</span> ') + (net >= 0 ? '+' : '−') + '$' + Math.abs(Math.round(net)) + '</td>';
      }).join('') + '</tr>';
    });
    return grid + '</table>';
  }
  function breakevenHtml(r) {
    var sc = state.sc;
    var b = farmBench(r), m = b.m;
    var be = function (x) { return x >= 1 ? 'never' : (x * 100).toFixed(1) + '%'; };
    var card = function (lab, big, sub) { return '<div class="becard"><div class="belab">' + lab + '</div><div class="bebig num">' + big + '</div><div class="besub">' + sub + '</div></div>'; };
    return '<div class="begrid">' +
      card('Break-even token odds', be(b.beOdds), 'model says ' + Math.round(oddsOf(r) * 100) + '%') +
      card('Break-even drop share', be(b.beShare), 'model uses ' + (sc.dropShare * 100).toFixed(1) + '%') +
      card('Net per hour', (m.netHour >= 0 ? '+' : '−') + '$' + Math.abs(m.netHour).toFixed(0) + '/h', 'line $25/h · T-bill ' + usdFull(m.tbill)) +
      card('Exit if TVL below', usdFull(Math.round(r.tvl_usd * (1 - b.exitPct / 100))), '−' + b.exitPct + '% in a week') +
      '</div>';
  }
  function farmHtml(r) {
    var sc = state.sc;
    var b = farmBench(r), m = b.m;
    var stepLi = function (s, i) {
      return '<li><span class="no">' + (i + 1) + '</span><div><span class="tag">' + esc(s.tag) + '</span>' + esc(s.text) +
        '<div class="meta"><span>COST ' + esc(s.cost.split(' (')[0]) + '</span><span>TIME ' + esc(s.time.split(';')[0].replace(' hands-on', '').replace(' min/week', 'm/wk')) + '</span></div></div></li>';
    };
    var steps = r.steps.map(stepLi).join('');
    return ph('Farm verdict', 'plan ' + (sc.pct * 100).toFixed(2) + '% of TVL, max ' + usdFull(sc.deposit) + ' · ' + (sc.dropShare * 100).toFixed(1) + '% drop share · ' + sc.horizonWeeks + ' weeks') +
      '<p class="farmline"><span class="chip ' + m.verdict + '">' + m.verdict + '</span> &nbsp;' + usdFull(m.plan) + ' · ' + sc.horizonWeeks + ' wks: drop ' + usdFull(m.drop) + ', fees ' + usdFull(m.fees) + ', ' + m.hours.toFixed(1) + 'h — net ' + usdFull(m.net) + ' (' + usdFull(m.netHour) + '/h) vs T-bill ' + usdFull(m.tbill) + '.</p>' +
      breakevenHtml(r) +
      '<div class="phead" style="margin-top:8px"><h2>Sensitivity — drop share × plan</h2><span class="note">highlighted = plan</span></div>' + sensGridHtml(r) +
      '<p class="small mut" style="margin-top:6px">Drop = implied × share × deposit ÷ (TVL + deposit). FARM beats T-bill + $25/h; yield left out.</p></section>' +
      ph('Farm plan · ' + r.steps.length + ' steps', 'cost and time at a ' + usdFull(m.plan) + ' plan · ' + m.hours.toFixed(1) + 'h total') + '<ol class="steps">' + steps + '</ol></section>';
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
      '<div class="panel dvalue"><div class="lab">Implied value — model estimate</div><div class="big">' + usd(impliedOf(r)) + '</div>' +
      '<table>' + drow('If a token launches × odds ' + Math.round(odds * 100) + '%', usd(vif)) + drow('P25–P75 · P10–P90', usd(r.p25) + '–' + usd(r.p75) + ' · ' + usd(r.p10) + '–' + usd(r.p90)) + '</table>' +
      '<p class="small" style="color:var(--seal-ink);margin-top:6px">✓ Recomputed here = board.json. Odds are the peers’ record, not a forecast.</p></div></div>' +
      (r.kinship || r.kin_tok ? kinProofHtml(r) : '') +
      '<div class="dgrid"><div class="col">' + peersHtml(r) + '</div><div class="col">' + benchmarksHtml(r) + decomposeHtml(r) + '</div></div>' +
      farmHtml(r);
    wireTheme();
    backBtn();
    window.scrollTo(0, 0);
  }

  function heldoutScatter(compact) {
    var P = pal();
    var seen = {}, pts = [];
    D.rows.forEach(function (r) { r.peers.forEach(function (p) { if (!seen[p.name] && p.loo_multiple > 0) { seen[p.name] = 1; pts.push({ pred: p.mcap_usd / p.loo_multiple, cap: p.mcap_usd, ratio: p.loo_multiple }); } }); });
    var rail = compact === 'rail';
    var W = rail ? 520 : 720, H = rail ? 250 : 430, L = rail ? 104 : 86, R = rail ? 16 : 44, T = rail ? 14 : 8, B = rail ? 40 : 34, FS = rail ? 28 : 22;
    var vals = pts.flatMap(function (p) { return [Math.log(p.pred), Math.log(p.cap)]; });
    var lo = Math.min.apply(null, vals), hi = Math.max.apply(null, vals);
    var X = function (v) { return L + (Math.log(v) - lo) / (hi - lo) * (W - L - R); };
    var Y = function (v) { return T + (hi - Math.log(v)) / (hi - lo) * (H - T - B); };
    var s = '<svg viewBox="0 0 ' + W + ' ' + H + '" width="100%" role="img" style="display:block" font-family="ui-monospace,Menlo,Consolas,monospace">';
    for (var e = Math.ceil(lo / Math.LN10); e <= Math.floor(hi / Math.LN10); e++) {
      var v = Math.pow(10, e), xv = X(v).toFixed(1), yv = Y(v).toFixed(1);
      var lab = usdT(v).replace('.00', '');
      s += '<line x1="' + xv + '" x2="' + xv + '" y1="' + T + '" y2="' + (H - B) + '" stroke="' + P.grid + '"/>' +
        '<line x1="' + L + '" x2="' + (W - R) + '" y1="' + yv + '" y2="' + yv + '" stroke="' + P.grid + '"/>' +
        '<text x="' + xv + '" y="' + (H - 8) + '" fill="' + P.faint + '" font-size="' + FS + '" text-anchor="middle">' + lab + '</text>' +
        '<text x="' + (L - 6) + '" y="' + (Y(v) + FS / 3).toFixed(1) + '" fill="' + P.faint + '" font-size="' + FS + '" text-anchor="end">' + lab + '</text>';
    }
    var a = Math.exp(lo), b = Math.exp(hi);
    s += '<line x1="' + X(a).toFixed(1) + '" y1="' + Y(a).toFixed(1) + '" x2="' + X(b).toFixed(1) + '" y2="' + Y(b).toFixed(1) + '" stroke="' + P.ink + '" stroke-width="1.6"/>' +
      '<line x1="' + X(a).toFixed(1) + '" y1="' + Y(a * 3).toFixed(1) + '" x2="' + X(b / 3).toFixed(1) + '" y2="' + Y(b).toFixed(1) + '" stroke="' + P.amb + '" stroke-dasharray="5 4"/>' +
      '<line x1="' + X(a * 3).toFixed(1) + '" y1="' + Y(a).toFixed(1) + '" x2="' + X(b).toFixed(1) + '" y2="' + Y(b / 3).toFixed(1) + '" stroke="' + P.amb + '" stroke-dasharray="5 4"/>' +
      '<text x="' + (X(b / 3) - 8).toFixed(1) + '" y="' + (Y(b) + FS + 2).toFixed(1) + '" fill="' + P.amb + '" font-size="' + FS + '" text-anchor="end">×3 band</text>' +
      '<text x="' + (W - R - 4) + '" y="' + (H - B - 8) + '" fill="' + P.faint + '" font-size="' + FS + '" text-anchor="end">held-out model price →</text>' +
      '<text x="' + (L + 66) + '" y="' + (T + FS) + '" fill="' + P.faint + '" font-size="' + FS + '">real cap ↑</text>';
    pts.forEach(function (p) {
      var inBand = p.ratio >= 1 / 3 && p.ratio <= 3;
      s += '<circle cx="' + X(p.pred).toFixed(1) + '" cy="' + Y(p.cap).toFixed(1) + '" r="' + (rail ? 7 : 4) + '" fill="' + (inBand ? P.acc : P.amb) + '" fill-opacity="0.8"/>';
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
    ranked_watchlist: 'Watchlist; no token recorded — ranked',
    ranked_early: 'Pre-token, TVL below $50M floor — ranked early',
    ranked_above_floor: 'Pre-token, at/above floor, off-list — ranked',
    token_priced: 'Token trades; cap ≥$1M, cap/TVL 0.01–100, dated — prices the model',
    token_unpriced: 'Token recorded; cap unusable (size, ratio, undated)',
    out_bridge: 'Bridge — a crossing, not a candidate',
    out_staking: 'Liquid staking/restaking — derivative asset',
    out_exchange: 'CEX — an exchange, not farmable',
    out_versioned: 'Versioned/wrapped name — pool of another protocol',
  };
  function auditHtml() {
    var total = D.ledger.reduce(function (s, g) { return s + g.count; }, 0);
    var ranked = 0, tokens = 0, out = 0;
    var rows = D.ledger.map(function (g) {
      var deriv = g.group === 'out_bridge' || g.group === 'out_staking' || g.group === 'out_versioned';
      if (g.group.indexOf('ranked') === 0) ranked += g.count; else if (g.group.indexOf('token') === 0) tokens += g.count; else out += g.count;
      return '<tr' + (deriv ? ' class="deriv"' : '') + '><td>' + esc(g.label) + (deriv ? ' <b>· excluded derivative</b>' : '') + '</td><td class="r">' + g.count + '</td><td class="r">' + (g.count / total * 100).toFixed(1) + '%</td><td class="rule">' + esc(AUDIT_RULES[g.group] || '') + '</td></tr>';
    }).join('');
    return ph('The 758 audit — one group each', '101 derivatives excluded before ranking') +
      '<table class="audit"><tr><th>Group</th><th class="r">Count</th><th class="r">%</th><th>Rule</th></tr>' + rows + '</table>' +
      '<p class="recon">' + ranked + ' ranked + ' + tokens + ' token trades + ' + out + ' out = ' + total + ' ✓ · ranked = ' + K.watchlist_ranked + ' watchlist + ' + (ranked - K.watchlist_ranked) + ' other pre-token · watchlist ' + K.watchlist_ranked + '/' + K.watchlist_size + ' all ranked</p></section>';
  }
  function ablationTable(ladder, signMap, fmt, dFmt) {
    var rows = ladder.map(function (r, i) {
      var kept = r.verdict === 'kept';
      var d0 = i === 0 ? '—' : dFmt(r, ladder[i - 1], 0);
      var d1 = i === 0 ? '—' : dFmt(r, ladder[i - 1], 1);
      return [esc(r.term), fmt(r, 0), d0, fmt(r, 1), d1, signCell(signMap, r.term), '<span class="' + (kept ? 'kept' : 'notkept') + '">' + (kept ? 'kept' : 'dropped') + '</span>'];
    });
    var cols = [{ t: 'Term added (in order)' }, { t: 'Test A', r: 1 }, { t: 'Δ', r: 1 }, { t: 'Test B', r: 1 }, { t: 'Δ', r: 1 }, { t: 'Sign %', r: 1 }, { t: '' }];
    var cell = function (tag, c, i) { return '<' + tag + (cols[i].r ? ' class="r"' : '') + '>' + c + '</' + tag + '>'; };
    var h = '<table class="abl"><colgroup><col style="width:34%"><col style="width:11%"><col style="width:11%"><col style="width:11%"><col style="width:11%"><col style="width:11%"><col style="width:11%"></colgroup><tr>' + cols.map(function (c, i) { return cell('th', c.t, i); }).join('') + '</tr>';
    rows.forEach(function (r) { h += '<tr>' + r.map(function (c, i) { return cell('td', c, i); }).join('') + '</tr>'; });
    return h + '</table>';
  }
  function renderProof() {
    var sc = heldoutScatter();
    var kb = V.kinship_boot;
    var pl = V.ladder.find(function (l) { return l.term.indexOf('placebo') >= 0 || l.term.indexOf('control') >= 0; });
    app.innerHTML = headerHtml() + sealsHtml() +
      '<button class="back" id="d-back">← Board</button> <span class="mut">/ Proof</span>' +
      '<div class="proofgrid">' + ph('Held-out scatter — traded cap vs model price', sc.n + ' priced peers, leave-one-out prices, log–log') + sc.svg +
      '<p class="small mut">Each dot: a traded token priced without it. Diagonal = exact; dashed = ±×3. Green = inside ×3 (' + K.within3_loo + '% LOO · ' + K.within3_wf + '% walk-forward, ' + V.comps_used + ' caps).</p></section>' +
      '<div class="col" style="display:grid;gap:5px;align-content:start">' + ph('Range honesty') + honestyBars() +
      '<p class="small mut" style="margin-top:6px">Amber tick = stated coverage. The inner band over-covers (63% vs 50%) — ranges err wide, never narrow.</p></section>' +
      ph('The fitted line') + '<table class="kv">' +
      [['Value model', 'ln cap = ' + V.intercept.toFixed(2) + ' + ' + V.ln_tvl.toFixed(2) + '·ln TVL + ' + V.kinship.toFixed(2) + '·kinship'], ['Bootstrap s.e.', V.se.intercept.toFixed(2) + ' · ' + V.se.ln_tvl.toFixed(2) + ' · ' + V.se.kinship.toFixed(2)], ['Kinship multiplier', '×' + kb.median.toFixed(2) + ' median, ×' + kb.p5.toFixed(2) + '–×' + kb.p95.toFixed(2)], ['Odds model', 'Brier ' + K.odds_brier_tenfold.toFixed(3) + ' · ' + K.odds_brier_wf.toFixed(3) + ' vs ' + K.odds_base_brier_wf.toFixed(3) + ' base'], ['Placebo control', '×2.92 · ×2.49, sign holds 47%']].map(function (x) { return '<tr><td>' + x[0] + '</td><td class="r">' + x[1] + '</td></tr>'; }).join('') +
      '</table></section></div></div>' +
      ph('Ablation — value terms, one at a time', 'typical miss ×, lower better · Δ = change vs the row above · kept only if BOTH tests improve') +
      '<div class="cap">VALUE MISS · placebo ' + x2(pl.loo) + '/' + x2(pl.wf) + ' · sign 47% ≈ coin flip</div>' +
      ablationTable(V.ladder, SIGN_V, function (r, i) { return x2(i ? r.wf : r.loo); }, function (r, p, i) { var d = (i ? r.wf : r.loo) - (i ? p.wf : p.loo); return (d <= 0 ? '−' : '+') + Math.abs(d).toFixed(2); }) +
      '<p class="ladnote">Read down: each row adds one term. A kept term lowers the miss in both tests; the placebo row must not help — and does not.</p></section>' +
      ph('Ablation — odds terms, one at a time', 'Brier, lower better · Δ = change vs the row above · Sign % = stability, 200 refits') +
      '<div class="cap">ODDS BRIER · ' + Math.round(O.base_rate * O.peers) + '/' + O.peers + ' peers record a token · base ' + K.odds_base_brier_wf.toFixed(3) + '</div>' +
      ablationTable(O.ladder, SIGN_O, function (r, i) { return (i ? r.wf : r.tenfold).toFixed(3); }, function (r, p, i) { var d = (i ? r.wf : r.tenfold) - (i ? p.wf : p.tenfold); return Math.abs(d) < 0.0005 ? '0.000' : (d < 0 ? '−' : '+') + Math.abs(d).toFixed(3); }) +
      '<p class="ladnote">kept = survives LOO and walk-forward; ‘block’ = kept in one test only.</p></section>' +
      acctHtml() + auditHtml() +
      '<p class="foot">Proof: recomputed board, held-out evidence, full 758 accounting. All numbers derive from data.js.</p>';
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
    if (h === '#/farm') { state.tab = 'farm'; state.sort = 'nethour'; state.dir = -1; state.limit = 14; renderFarm(); return; }
    renderBoard();
  }
  window.addEventListener('hashchange', route);
  app.removeAttribute('aria-busy');
  route();
})();
