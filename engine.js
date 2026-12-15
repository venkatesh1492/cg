/* SVTVP Capital Gains Engine — old (pre-23.07.2024) vs new (post-23.07.2024) law.
   Pure JS, no DOM. Works in browser (window.CGEngine) and Node (module.exports).
   Engine version below is printed on every report. */
(function (root) {
  'use strict';
  var VERSION = '1.3.6 (15-Dec-2026)';

  // ---------- Reference data ----------
  // Cost Inflation Index, keyed by FY start year. 2026-27 = 384 (CBDT Notfn 85/2026).
  var CII = { 2001: 100, 2002: 105, 2003: 109, 2004: 113, 2005: 117, 2006: 122, 2007: 129, 2008: 137,
    2009: 148, 2010: 167, 2011: 184, 2012: 200, 2013: 220, 2014: 240, 2015: 254, 2016: 264, 2017: 272,
    2018: 280, 2019: 289, 2020: 301, 2021: 317, 2022: 331, 2023: 348, 2024: 363, 2025: 376, 2026: 384 };

  var CUTOFF = '2024-07-23';      // Finance (No.2) Act, 2024 effective date for CG changes
  var NEW_ACT_FROM = '2026-04-01'; // Income-tax Act, 2025 in force
  var MIN_TRANSFER = '2023-04-01', MAX_TRANSFER = '2027-03-31';

  // Section map: [1961 Act, 2025 Act]; null = corresponding section not verified -> described in words
  var SEC = {
    charge: ['45', '67'], compute: ['48', '72'], cost: ['55', '90'], stcgEq: ['111A', '196'],
    ltcg: ['112', '197'], ltcgEq: ['112A', '198'], s54: ['54', '82'], s54F: ['54F', '86'],
    s54EC: ['54EC', '85'], rebate: ['87A', '156'], newReg: ['115BAC', '202'], smf: ['50AA', '76'],
    sdv: ['50C', null], residence: ['6', '6']
  };

  var ASSETS = {
    land_building: 'Land / building (immovable property)',
    listed_equity: 'Listed equity shares / equity-oriented MF units (STT paid)',
    unlisted_shares: 'Unlisted shares',
    debt_mf: 'Debt / specified mutual fund units',
    listed_other: 'Listed bonds, debentures & other listed securities',
    other: 'Other capital asset (gold, jewellery, art, etc.)'
  };

  // ---------- Helpers ----------
  function d(s) { var p = String(s).split('-'); return new Date(Date.UTC(+p[0], +p[1] - 1, +p[2])); }
  function iso(dt) { return dt.toISOString().slice(0, 10); }
  function fyStart(s) { var dt = d(s); var y = dt.getUTCFullYear(); return dt.getUTCMonth() >= 3 ? y : y - 1; }
  function fyLabel(y) { return y + '-' + String((y + 1) % 100).padStart(2, '0'); }
  function addMonths(s, m) {
    var dt = d(s); var t = new Date(Date.UTC(dt.getUTCFullYear(), dt.getUTCMonth() + m, dt.getUTCDate()));
    if (t.getUTCDate() !== dt.getUTCDate()) t = new Date(Date.UTC(t.getUTCFullYear(), t.getUTCMonth(), 0));
    return iso(t);
  }
  function monthsHeld(a, t) {
    var A = d(a), T = d(t);
    var m = (T.getUTCFullYear() - A.getUTCFullYear()) * 12 + (T.getUTCMonth() - A.getUTCMonth());
    if (T.getUTCDate() < A.getUTCDate()) m -= 1;
    return m;
  }
  function n(v) { var x = Number(v); return isFinite(x) ? x : 0; }
  function r0(x) { return Math.round(x); }
  function inr(x) {
    var neg = x < 0; x = Math.abs(Math.round(x));
    var s = String(x), last3 = s.slice(-3), rest = s.slice(0, -3);
    if (rest) last3 = ',' + last3;
    rest = rest.replace(/\B(?=(\d{2})+(?!\d))/g, ',');
    return (neg ? '-' : '') + rest + last3;
  }
  function pct(x) { return (Math.round(x * 10000) / 100) + '%'; }
  function ciiFor(y, ovr) {
    if (ovr && ovr[y]) return n(ovr[y]);
    if (CII[y] == null) throw new Error('CII for FY ' + fyLabel(y) + ' not available. Enter it manually.');
    return CII[y];
  }

  // ---------- Slab configuration ----------
  function slabCfg(fy, regime, input) {
    var resInd = input.status === 'individual' && input.residency === 'resident';
    if (regime === 'new') {
      if (fy === 2023) return { bel: 300000, slabs: [[300000, 0], [600000, .05], [900000, .10], [1200000, .15], [1500000, .20], [Infinity, .30]], rebLimit: 700000, rebMax: 25000, scMax: .25 };
      if (fy === 2024) return { bel: 300000, slabs: [[300000, 0], [700000, .05], [1000000, .10], [1200000, .15], [1500000, .20], [Infinity, .30]], rebLimit: 700000, rebMax: 25000, scMax: .25 };
      return { bel: 400000, slabs: [[400000, 0], [800000, .05], [1200000, .10], [1600000, .15], [2000000, .20], [2400000, .25], [Infinity, .30]], rebLimit: 1200000, rebMax: 60000, scMax: .25 };
    }
    var bel = 250000;
    if (resInd && input.age === '60to79') bel = 300000;
    if (resInd && input.age === '80plus') bel = 500000;
    var slabs = bel === 500000 ? [[500000, 0], [1000000, .20], [Infinity, .30]]
      : [[bel, 0], [500000, .05], [1000000, .20], [Infinity, .30]];
    return { bel: bel, slabs: slabs, rebLimit: 500000, rebMax: 12500, scMax: .37 };
  }
  function slabTax(inc, slabs) {
    var t = 0, prev = 0;
    for (var i = 0; i < slabs.length; i++) {
      var top = slabs[i][0], rate = slabs[i][1];
      if (inc > prev) t += (Math.min(inc, top) - prev) * rate;
      prev = top;
    }
    return t;
  }
  function scRate(ti, cap) {
    var r = 0;
    if (ti > 5e7) r = .37; else if (ti > 2e7) r = .25; else if (ti > 1e7) r = .15; else if (ti > 5e6) r = .10;
    return Math.min(r, cap);
  }

  // Full liability for one set of incomes. parts: {normal, s111A:{amt,rate}, s112:{amt,rate}, s112A:{amt,rate,threshold}}
  function liability(parts, cfg, input, regime) {
    var resident = input.residency === 'resident';
    var normal = Math.max(0, parts.normal);
    var A = parts.s111A || { amt: 0, rate: 0 }, B = parts.s112 || { amt: 0, rate: 0 }, C = parts.s112A || { amt: 0, rate: 0, threshold: 0 };
    var ti = normal + A.amt + B.amt + C.amt;
    var shortfall = (resident && input.applyShortfall) ? Math.max(0, cfg.bel - normal) : 0;
    var shortUsed = 0;
    // apply shortfall to highest-rate special income first
    var specials = [{ k: 'A', o: A, base: A.amt }, { k: 'B', o: B, base: B.amt }, { k: 'C', o: C, base: Math.max(0, C.amt - (C.threshold || 0)) }]
      .sort(function (x, y) { return y.o.rate - x.o.rate; });
    var taxable = {};
    specials.forEach(function (s) {
      var use = Math.min(shortfall, s.base); shortfall -= use; shortUsed += use; taxable[s.k] = s.base - use;
    });
    var tNormal = slabTax(normal, cfg.slabs);
    var tA = taxable.A * A.rate, tB = taxable.B * B.rate, tC = taxable.C * C.rate;
    var rebate = 0, rebNote = '';
    var specialIncome = A.amt + B.amt + C.amt;
    if (input.status === 'individual' && resident) {
      if (regime === 'new') {
        if (ti <= cfg.rebLimit) { rebate = Math.min(cfg.rebMax, tNormal); }
        else if (specialIncome === 0 && tNormal > ti - cfg.rebLimit) { rebate = tNormal - (ti - cfg.rebLimit); rebNote = 'marginal relief'; }
      } else if (ti <= cfg.rebLimit) {
        rebate = Math.min(cfg.rebMax, tNormal + tA + tB);
      }
    }
    var basic = tNormal + tA + tB + tC - rebate;
    var sr = scRate(ti, cfg.scMax), srSpecial = Math.min(sr, .15);
    // allocate rebate to normal tax first for surcharge purposes
    var normalAfterReb = Math.max(0, tNormal - rebate), specialAfterReb = basic - normalAfterReb;
    var surcharge = normalAfterReb * sr + specialAfterReb * srSpecial;
    var cess = (basic + surcharge) * .04;
    return { ti: ti, normal: normal, shortfallUsed: shortUsed, taxNormal: tNormal, tax111A: tA, tax112: tB, tax112A: tC,
      taxable111A: taxable.A, taxable112: taxable.B, taxable112A: taxable.C,
      rebate: rebate, rebNote: rebNote, basic: basic, scRate: sr, scRateSpecial: srSpecial, surcharge: surcharge, cess: cess, total: r0(basic + surcharge + cess) };
  }

  // ---------- Main compute ----------
  function compute(input) {
    var warnings = [], notes = [];
    var I = JSON.parse(JSON.stringify(input || {}));
    // Immovable property sub-type: land / residential house / other building. Drives s.54 vs s.54F.
    var LAND_KINDS = { land: 'Land (plot)', res_house: 'Residential house property', building: 'Building (other than residential house)' };
    if (I.asset === 'land_building') {
      if (!LAND_KINDS[I.landKind]) I.landKind = I.residentialHouse ? 'res_house' : 'land';
      I.residentialHouse = I.landKind === 'res_house';
    }
    ['acqDate', 'transferDate'].forEach(function (k) { if (!/^\d{4}-\d{2}-\d{2}$/.test(I[k] || '')) throw new Error('Enter a valid ' + (k === 'acqDate' ? 'date of acquisition' : 'date of transfer') + '.'); });
    if (!ASSETS[I.asset]) throw new Error('Choose the asset type.');
    if (I.status !== 'individual' && I.status !== 'huf') throw new Error('This calculator covers individuals and HUFs only.');
    if (I.residency !== 'resident' && I.residency !== 'nonresident') throw new Error('Choose the residential status.');
    if (I.transferDate < I.acqDate) throw new Error('Date of transfer is before the date of acquisition.');
    if (I.transferDate < MIN_TRANSFER || I.transferDate > MAX_TRANSFER) throw new Error('Supported transfer dates: 01-04-2023 to 31-03-2027.');
    if (n(I.consideration) <= 0) throw new Error('Enter the sale consideration.');

    var T = I.transferDate, A = I.acqDate, asset = I.asset;
    var fyT = fyStart(T), act = T >= NEW_ACT_FROM ? 2025 : 1961;
    var regime = I.slabRegime === 'old' ? 'old' : 'new';
    var cfg = slabCfg(fyT, regime, I);
    var resident = I.residency === 'resident';
    var land = asset === 'land_building';
    var ovr = I.ciiOverride || {};
    function S(k) { var p = SEC[k]; return act === 1961 ? 's.' + p[0] : (p[1] ? 's.' + p[1] : 'provision corresponding to s.' + p[0] + ' of the 1961 Act'); }

    // Full value of consideration
    var cons = n(I.consideration), sdv = n(I.sdv), fvc = cons, fvcNote = '';
    if (land && sdv > cons * 1.10) { fvc = sdv; fvcNote = 'Stamp duty value (' + inr(sdv) + ') exceeds 110% of consideration; adopted as full value of consideration under ' + S('sdv') + '.'; }
    else if (land && sdv > cons) { fvcNote = 'Stamp duty value is within the 110% tolerance band; actual consideration adopted.'; }
    var exp = n(I.transferExpenses), netCons = fvc - exp;

    // Cost of acquisition
    var cost = n(I.cost), costBase = cost, costNote = 'Actual cost of acquisition';
    var pre2001 = A < '2001-04-01';
    if (pre2001) {
      var fmv = n(I.fmv2001);
      if (land && n(I.sdv2001) > 0 && fmv > n(I.sdv2001)) { fmv = n(I.sdv2001); notes.push('FMV as on 01-04-2001 restricted to stamp duty value on that date.'); }
      if (fmv > cost) { costBase = fmv; costNote = 'FMV as on 01-04-2001 (option exercised under ' + S('cost') + ')'; }
      if (!n(I.fmv2001)) warnings.push('Asset acquired before 01-04-2001 but FMV as on 01-04-2001 not entered; actual cost used.');
    }
    if (asset === 'listed_equity' && A < '2018-02-01') {
      var f18 = n(I.fmv2018);
      if (f18 > 0) {
        var gf = Math.max(cost, Math.min(f18, fvc));
        if (gf !== cost) { costBase = gf; costNote = 'Grandfathered cost: higher of actual cost and lower of FMV on 31-01-2018 / sale value (' + S('ltcgEq') + ')'; }
      } else warnings.push('Equity acquired before 01-02-2018: enter FMV as on 31-01-2018 for grandfathering.');
    }
    var acqFyForIdx = pre2001 ? 2001 : fyStart(A);

    // Improvements (pre-2001 ignored)
    var imps = (I.improvements || []).filter(function (x) { return n(x.amount) > 0; }).map(function (x) {
      var y = typeof x.fy === 'number' ? x.fy : parseInt(String(x.fy).slice(0, 4), 10);
      return { fy: y, amount: n(x.amount) };
    });
    var impIgnored = imps.filter(function (x) { return x.fy < 2001; });
    if (impIgnored.length) notes.push('Cost of improvement incurred before 01-04-2001 ignored (' + S('cost') + ').');
    imps = imps.filter(function (x) { return x.fy >= 2001 && x.fy <= fyT; });
    var impTotal = imps.reduce(function (s, x) { return s + x.amount; }, 0);

    var ciiT; try { ciiT = ciiFor(fyT, ovr); } catch (e) { ciiT = null; }
    function indexedCost() {
      if (!ciiT) throw new Error('CII for FY ' + fyLabel(fyT) + ' not available.');
      var c = costBase * ciiT / ciiFor(acqFyForIdx, ovr);
      var im = imps.map(function (x) { return { fy: x.fy, amount: x.amount, cii: ciiFor(x.fy, ovr), indexed: x.amount * ciiT / ciiFor(x.fy, ovr) }; });
      return { cost: c, imps: im, impTotal: im.reduce(function (s, x) { return s + x.indexed; }, 0), ciiAcq: ciiFor(acqFyForIdx, ovr) };
    }

    // Exemptions: new residential house (s.54 / s.82 for a residential house sold; s.54F / s.86 otherwise)
    // and capital gains bonds (s.54EC / s.85, land or building only) — may be combined on the same gain.
    var ex = I.exemption || {};
    var resHouse = !!I.residentialHouse;
    var houseAmt = n(ex.house), bondAmt = n(ex.bonds);
    if (ex.section) { // older records: single section + amount
      if (ex.section === '54' || ex.section === '54F') houseAmt = n(ex.amount);
      if (ex.section === '54EC') bondAmt = n(ex.amount);
    }
    var houseSec = (land && resHouse) ? '54' : '54F';
    if (bondAmt > 0 && !land) { warnings.push('Section 54EC applies only to land or building; bond investment ignored.'); bondAmt = 0; }
    function secLabel(k) { return act === 2025 ? 's.' + SEC[k][1] + ' (erstwhile s.' + SEC[k][0] + ')' : S(k); }
    var houseLabel = houseAmt > 0 ? secLabel(houseSec === '54' ? 's54' : 's54F') : '';
    var bondLabel = bondAmt > 0 ? secLabel('s54EC') : '';
    var exSec = houseAmt > 0 && bondAmt > 0 ? 'both' : houseAmt > 0 ? houseSec : bondAmt > 0 ? '54EC' : 'none';
    var exAmt = houseAmt + bondAmt;
    // House exemption first, then bonds on the balance; total never exceeds the gain.
    function exParts(gain) {
      if (gain <= 0) return { house: 0, bonds: 0, total: 0 };
      var h = 0;
      if (houseAmt > 0) h = houseSec === '54' ? Math.min(houseAmt, 1e8, gain) : (netCons <= 0 ? 0 : Math.min(gain, gain * Math.min(houseAmt, 1e8) / netCons));
      var b = bondAmt > 0 ? Math.min(bondAmt, 5e6, gain - h) : 0;
      return { house: h, bonds: b, total: h + b };
    }
    function exemption(gain) { return exParts(gain).total; }
    var exLabel = [houseLabel, bondLabel].filter(Boolean).join(' + ');

    var deemedST = asset === 'debt_mf' && A >= '2023-04-01';
    var held = monthsHeld(A, T);
    var otherInc = n(I.otherIncome);
    var base = liability({ normal: otherInc }, cfg, I, regime);

    function holdingMonths(law) {
      if (asset === 'listed_equity' || asset === 'listed_other') return 12;
      if (law === 'new') return 24;
      return (asset === 'land_building' || asset === 'unlisted_shares') ? 24 : 36;
    }

    // Build one scenario. law: 'old' | 'new'; variant for land proviso
    function scenario(law) {
      var hm = holdingMonths(law);
      var lt = !deemedST && T > addMonths(A, hm);
      var sc = { law: law, holdingMonths: hm, longTerm: lt, rows: [], fvc: fvc, netCons: netCons };
      var rate = 0, indexed = false, kind;
      if (!lt) {
        var g = netCons - costBase - impTotal;
        sc.gain = g; sc.indexed = false;
        if (asset === 'listed_equity') { kind = '111A'; rate = law === 'old' ? .15 : .20; }
        else kind = 'slab';
      } else {
        if (asset === 'listed_equity') { kind = '112A'; rate = law === 'old' ? .10 : .125; }
        else if (asset === 'listed_other') { kind = '112'; rate = law === 'old' ? .10 : .125; }
        else if (asset === 'unlisted_shares' && !resident) { kind = '112'; rate = law === 'old' ? .10 : .125; }
        else { kind = '112'; rate = law === 'old' ? .20 : .125; indexed = law === 'old'; }
        if (indexed) {
          var ic = indexedCost();
          sc.ciiAcq = ic.ciiAcq; sc.ciiT = ciiT; sc.indexedCost = ic.cost; sc.indexedImps = ic.imps; sc.impUsed = ic.impTotal;
          sc.gain = netCons - ic.cost - ic.impTotal;
        } else { sc.gain = netCons - costBase - impTotal; sc.impUsed = impTotal; }
        sc.indexed = indexed;
      }
      sc.kind = kind; sc.rate = rate;
      var xp = lt ? exParts(sc.gain) : { house: 0, bonds: 0, total: 0 };
      sc.exHouse = xp.house; sc.exBonds = xp.bonds; sc.exemption = xp.total;
      sc.taxableGain = Math.max(0, sc.gain - sc.exemption);
      sc.loss = sc.gain < 0 ? -sc.gain : 0;
      var parts = { normal: otherInc };
      if (kind === 'slab') parts.normal = otherInc + sc.taxableGain;
      if (kind === '111A') parts.s111A = { amt: sc.taxableGain, rate: rate };
      if (kind === '112') parts.s112 = { amt: sc.taxableGain, rate: rate };
      if (kind === '112A') {
        var thr = Math.max(0, (law === 'old' ? 100000 : 125000) - n(I.used112A));
        parts.s112A = { amt: sc.taxableGain, rate: rate, threshold: thr }; sc.threshold112A = thr;
      }
      sc.liab = liability(parts, cfg, I, regime);
      sc.cgTax = sc.liab.total - base.total;
      sc.effRate = sc.gain > 0 ? sc.cgTax / sc.gain : 0;
      sc.rateLabel = kind === 'slab' ? 'Slab rates (' + (regime === 'new' ? S('newReg') + ' regime' : 'old regime') + ')'
        : pct(rate) + (indexed ? ' with indexation' : ' without indexation') + ' u/' + (kind === '111A' ? S('stcgEq') : kind === '112A' ? S('ltcgEq') : S('ltcg'));
      return sc;
    }

    var oldS = scenario('old'), newS = scenario('new');
    oldS.label = 'Old law (pre-23.07.2024)'; newS.label = 'New law (post-23.07.2024)';

    // Applicability
    var transferNew = T >= CUTOFF;
    var grandfather = transferNew && resident && land && A < CUTOFF && newS.longTerm && oldS.longTerm;
    var tds = Math.max(0, r0(n(I.tds)));
    var single = !resident && T >= CUTOFF; // non-resident: no indexation option, old law not computed
    var payable, verdict;
    if (!transferNew) {
      oldS.status = 'Applicable'; newS.status = 'Reference only — not in force on date of transfer';
      payable = oldS; verdict = 'Transfer before 23-07-2024: the pre-amendment provisions apply. New-law figures are for reference only.';
    } else if (grandfather) {
      var oldBetter = oldS.cgTax < newS.cgTax;
      oldS.status = oldBetter ? 'Option available — LOWER (payable)' : 'Option available';
      newS.status = oldBetter ? 'Option available' : 'Option available — LOWER (payable)';
      payable = oldBetter ? oldS : newS;
      verdict = 'Resident ' + (I.status === 'huf' ? 'HUF' : 'individual') + ' transferring land/building acquired before 23-07-2024: tax is the lower of 12.5% without indexation and 20% with indexation (proviso to ' + S('ltcg') + '). ' +
        (oldS.cgTax === newS.cgTax ? 'Both options give the same tax.' : (oldBetter ? '20% with indexation' : '12.5% without indexation') + ' is lower by Rs. ' + inr(Math.abs(oldS.cgTax - newS.cgTax)) + '.');
      if (oldS.gain < 0 && newS.gain > 0) notes.push('Indexed computation results in a loss; such loss cannot be set off or carried forward — only the tax comparison benefit is available.');
    } else {
      newS.status = 'Applicable';
      oldS.status = 'Reference only — option not available';
      payable = newS;
      var why = !resident && land ? 'Non-residents do not get the indexation option for land/building; 12.5% without indexation applies.'
        : land && A >= CUTOFF ? 'Asset acquired on/after 23-07-2024; indexation option not available.'
        : land ? 'Indexation option not applicable on these facts.'
        : 'The indexation option (grandfathering) is restricted to land/building held by resident individuals/HUFs.';
      verdict = single ? 'Non-resident, transfer on/after 23-07-2024: computed under the amended provisions only (12.5% without indexation for long-term gains). The indexation option is not available to non-residents, so no old-law computation is made.'
        : 'Transfer on/after 23-07-2024: the amended provisions apply. ' + why;
    }
    if (exSec !== 'none' && payable.longTerm) {
      var G = Math.max(0, payable.gain), basis = ', as per the ' + (payable.law === 'old' ? 'old-law (indexed)' : 'new-law') + ' computation applied';
      if (houseAmt > 0 && bondAmt > 0) notes.push('Exemptions combined: house u/' + houseLabel + ' (Rs. ' + inr(houseAmt) + ' invested) and bonds u/' + bondLabel + ' (Rs. ' + inr(bondAmt) + ' invested). The house exemption is computed first and the bond exemption on the balance of the gain; the two together cannot exceed the capital gain.');
      if (houseAmt > 0) {
        var bondCover = Math.min(bondAmt, 5e6, G);
        var needH = houseSec === '54' ? Math.max(0, G - bondCover) : (G > 0 ? netCons * Math.max(0, G - bondCover) / G : 0);
        notes.push('House investment needed for full exemption u/' + houseLabel + (bondAmt > 0 ? ' (alongside the bonds)' : '') + ': Rs. ' + inr(r0(needH)) +
          (houseSec === '54F' ? ' (s.54F is proportionate to net consideration; full exemption needs the ' + (bondAmt > 0 ? 'proportionate share of the ' : 'entire ') + 'net consideration)' : ' (the capital gain' + (bondAmt > 0 ? ' not covered by bonds' : '') + ')') + basis + '.');
      }
      if (bondAmt > 0 && !houseAmt) notes.push('Bond investment needed for full exemption u/' + bondLabel + ': Rs. ' + inr(r0(Math.min(G, 5e6))) + ' (the capital gain, subject to the Rs. 50 lakh limit)' + basis + '. Amount invested: Rs. ' + inr(bondAmt) + '.');
      if (houseSec === '54F' && houseAmt > 0) notes.push('Section 54F (' + houseLabel + ') is available only if, on the date of transfer, the assessee does not own more than one residential house other than the new house; confirm before claiming.');
    }
    if (tds > 0) notes.push('TDS of Rs. ' + inr(tds) + ' deducted by the buyer on this transfer is reduced from the tax on the ' + (payable.longTerm ? 'long' : 'short') + '-term capital gain. Credit is subject to the TDS appearing in Form 26AS / AIS; any excess is adjustable against tax on other income or refundable on filing the return.');
    if (deemedST) notes.push('Units of a specified mutual fund acquired on/after 01-04-2023 are deemed short-term regardless of holding period (' + S('smf') + '); taxed at slab rates.');
    if (asset === 'unlisted_shares' && !resident) notes.push('Non-resident, unlisted shares: computed without the foreign-currency (first proviso to ' + S('compute') + ') and indexation benefit. Review whether the foreign-currency computation is more beneficial where shares were bought with foreign exchange.');
    if (!resident) notes.push('Non-resident: basic exemption shortfall cannot be adjusted against special-rate capital gains, and rebate u/' + S('rebate') + ' is not available. The buyer must deduct tax at source on the capital gain under s.195 of the 1961 Act / the corresponding provision of the 2025 Act; consider a lower-deduction certificate.');
    if (!single && oldS.longTerm !== newS.longTerm) notes.push('Holding period changed: ' + held + ' months held — ' + (newS.longTerm ? 'long-term' : 'short-term') + ' under the new law (' + newS.holdingMonths + ' months) but ' + (oldS.longTerm ? 'long-term' : 'short-term') + ' under the old law (' + oldS.holdingMonths + ' months).');
    if (fvcNote) notes.push(fvcNote);
    if (resident && !I.applyShortfall) notes.push('Basic exemption shortfall has NOT been adjusted against the capital gain (option not selected). If the client\'s other income is below the basic exemption limit, the actual tax will be lower.');
    if (resident && I.applyShortfall) notes.push('Unexhausted basic exemption limit adjusted against the capital gain, based on the other income furnished.');
    if (regime === 'new') notes.push('Rebate u/' + S('rebate') + ' under the new regime is applied only against tax on normal income, not on special-rate capital gains (conservative position; the issue has been litigated).');
    notes.push('Surcharge on tax on capital gains u/' + S('stcgEq') + ', ' + S('ltcg') + ' and ' + S('ltcgEq') + ' is capped at 15%. Marginal relief on surcharge is not computed.');
    notes.push('Health & education cess at 4% included. Interest u/s 234B/234C (or corresponding provisions) not computed.');

    var same = oldS.longTerm === newS.longTerm, lt = newS.longTerm;
    var term = same
      ? { gain: (lt ? 'Long' : 'Short') + '-term capital gain', gains: (lt ? 'long' : 'short') + '-term capital gains', abbr: lt ? 'LTCG' : 'STCG' }
      : { gain: 'Capital gain (' + (oldS.longTerm ? 'LTCG' : 'STCG') + ' old / ' + (newS.longTerm ? 'LTCG' : 'STCG') + ' new)', gains: 'capital gains', abbr: 'CG' };
    function natureText(sc) { return sc.longTerm ? 'Long-term (held over ' + sc.holdingMonths + ' months)' : 'Short-term (held up to ' + sc.holdingMonths + ' months)'; }
    oldS.nature = deemedST ? 'Short-term (deemed)' : natureText(oldS); newS.nature = deemedST ? 'Short-term (deemed)' : natureText(newS);
    return {
      term: term,
      engine: VERSION, input: I, act: act, fy: fyT,
      yearLabel: fyT >= 2026 ? 'Tax Year ' + fyLabel(fyT) : 'FY ' + fyLabel(fyT) + ' (AY ' + fyLabel(fyT + 1) + ')',
      actLabel: act === 2025 ? 'Income-tax Act, 2025' : 'Income-tax Act, 1961',
      assetLabel: asset === 'land_building' ? LAND_KINDS[I.landKind] : ASSETS[asset], monthsHeld: held, costBase: costBase, costNote: costNote, impTotal: impTotal,
      exemptionLabel: exLabel, exHouseLabel: houseLabel, exBondLabel: bondLabel, exBoth: houseAmt > 0 && bondAmt > 0, slabRegimeLabel: regime === 'new' ? 'New regime (' + S('newReg') + ')' : 'Old regime',
      single: single, tds: tds, netOld: oldS.cgTax - tds, netNew: newS.cgTax - tds, payableNet: payable.cgTax - tds,
      baseTax: base.total, old: oldS, new: newS, payable: payable.law, payableTax: payable.cgTax,
      saving: Math.abs(oldS.cgTax - newS.cgTax), grandfather: grandfather, verdict: verdict,
      warnings: warnings, notes: notes, S: S
    };
  }

  // ---------- PDF (jsPDF, core fonts only) ----------
  var NAVY = [13, 27, 42], GOLD = [201, 168, 76], CREAM = [250, 247, 240], INK = [30, 34, 40], GREY = [110, 115, 125];
  function netLabel(x) { return x < 0 ? 'Refund due: Rs. ' + inr(-x) : 'Net payable: Rs. ' + inr(x); }
  function fmtDate(s) { var p = s.split('-'); return p[2] + '-' + p[1] + '-' + p[0]; }

  function buildPdf(jsPDF, R, opts) {
    // Non-resident (transfer on/after 23-07-2024): single new-law column
    function T3(w3, head, rows, o) {
      if (!R.single) return table(w3, head, rows, o);
      return table([w3[0] + w3[1], w3[2]], head ? [head[0], 'New law (post-23.07.2024)'] : null, rows.map(function (r) { return [r[0], r[2]]; }), o);
    }
    function payBand() {
      if (R.single) return;
      var h = 11, w = W - 2 * M, net = R.payableNet, cw = w / 3;
      doc.setFillColor.apply(doc, NAVY); doc.rect(M, y, w, h, 'F');
      [['Tax payable on ' + R.term.abbr, inr(R.payableTax)], ['Less: TDS', R.tds > 0 ? '(' + inr(R.tds) + ')' : 'Nil'],
        [net < 0 ? 'Refund due' : 'Net amount payable', inr(Math.abs(net))]].forEach(function (c, k) {
        var x = M + cw * k + 4;
        doc.setFont('helvetica', 'normal'); doc.setFontSize(7); doc.setTextColor(220, 214, 200); doc.text(c[0].toUpperCase(), x, y + 4.2);
        doc.setFont('helvetica', 'bold'); doc.setFontSize(k === 2 ? 11.5 : 10); doc.setTextColor.apply(doc, k === 2 ? GOLD : [255, 255, 255]); doc.text('Rs. ' + c[1], x, y + 9);
      });
      y += h + 4;
    }
    function singleTiles() {
      var t = [['Tax on ' + R.term.abbr + ' - new law', R.new.cgTax, R.new.rateLabel]];
      if (R.tds > 0) t.push([R.payableNet < 0 ? 'Refund due after TDS' : 'Net payable after TDS', Math.abs(R.payableNet), 'TDS deducted: Rs. ' + inr(R.tds)]);
      return t;
    }
    opts = opts || {};
    var doc = new jsPDF({ unit: 'mm', format: 'a4' });
    var W = 210, M = 16, y = 0;
    var firm = opts.firm || {
      name: 'S V T V P & ASSOCIATES LLP', sub: 'Chartered Accountants  |  FRN: 019007S/S000033  |  Peer Review Certified',
      addr: 'New No 9, Plot No 993, 1st Floor, 74th Street, 12th Sector, K K Nagar, Chennai - 600078'
    };
    function header() {
      doc.setFillColor.apply(doc, NAVY); doc.rect(0, 0, W, 26, 'F');
      doc.setFillColor.apply(doc, GOLD); doc.rect(0, 26, W, 1.2, 'F');
      doc.setTextColor.apply(doc, GOLD); doc.setFont('times', 'bold'); doc.setFontSize(16); doc.text(firm.name, M, 12);
      doc.setTextColor(255, 255, 255); doc.setFont('helvetica', 'normal'); doc.setFontSize(8); doc.text(firm.sub, M, 18);
      doc.text(firm.addr, M, 22.5);
      y = 36;
    }
    function footer() {
      var pages = doc.getNumberOfPages();
      for (var i = 1; i <= pages; i++) {
        doc.setPage(i); doc.setDrawColor.apply(doc, GOLD); doc.setLineWidth(.3); doc.line(M, 284, W - M, 284);
        doc.setFont('helvetica', 'normal'); doc.setFontSize(7); doc.setTextColor.apply(doc, GREY);
        doc.text('Capital gains computation - ' + (R.input.client && R.input.client.name || '') + '  |  Engine ' + R.engine, M, 288.5);
        doc.text('Page ' + i + ' of ' + pages, W - M, 288.5, { align: 'right' });
      }
    }
    function need(h) { if (y + h > 278) { doc.addPage(); header(); } }
    function h2(t) {
      y += 3; need(14); doc.setFont('times', 'bold'); doc.setFontSize(12); doc.setTextColor.apply(doc, NAVY); doc.text(t, M, y);
      doc.setDrawColor.apply(doc, GOLD); doc.setLineWidth(.4); doc.line(M, y + 1.5, M + 30, y + 1.5); y += 7;
    }
    function para(t, size, color) {
      doc.setFont('helvetica', 'normal'); doc.setFontSize(size || 8.5); doc.setTextColor.apply(doc, color || INK);
      var lines = doc.splitTextToSize(t, W - 2 * M);
      lines.forEach(function (l) { need(4.5); doc.text(l, M, y); y += 4; });
    }
    // table: cols widths, rows arrays; opts {head, bold:[rowIdx], shade}
    function table(widths, head, rows, o) {
      o = o || {};
      var x0 = M, lh = 3.8;
      function drawRow(cells, isHead, bold, fill) {
        doc.setFontSize(8.3);
        var wrapped = cells.map(function (c, i) {
          doc.setFont('helvetica', isHead || bold ? 'bold' : 'normal');
          return doc.splitTextToSize(String(c == null ? '' : c), widths[i] - 3);
        });
        var h = Math.max.apply(null, wrapped.map(function (w) { return w.length; })) * lh + 2.4;
        need(h);
        if (isHead) { doc.setFillColor.apply(doc, NAVY); doc.rect(x0, y, sum(widths), h, 'F'); }
        else if (fill) { doc.setFillColor.apply(doc, fill); doc.rect(x0, y, sum(widths), h, 'F'); }
        var x = x0;
        wrapped.forEach(function (w, i) {
          doc.setFont('helvetica', isHead || bold ? 'bold' : 'normal');
          if (isHead) doc.setTextColor(255, 255, 255); else doc.setTextColor.apply(doc, INK);
          var right = i > 0 && o.alignRight !== false;
          w.forEach(function (line, j) {
            doc.text(line, right ? x + widths[i] - 1.5 : x + 1.5, y + 3.4 + j * lh, right ? { align: 'right' } : undefined);
          });
          x += widths[i];
        });
        doc.setDrawColor(220, 214, 200); doc.setLineWidth(.15); doc.line(x0, y + h, x0 + sum(widths), y + h);
        y += h;
      }
      if (head) drawRow(head, true);
      rows.forEach(function (r, i) {
        var bold = (o.bold || []).indexOf(i) >= 0;
        drawRow(r, false, bold, bold ? CREAM : null);
      });
      y += 3;
    }
    function sum(a) { return a.reduce(function (s, x) { return s + x; }, 0); }
    var rs = function (x) { return x == null || x === '' ? '-' : (x < 0 ? '(' + inr(-x) + ')' : inr(x)); };

    if (opts.summary) return summaryPage();
    function summaryPage() {
      header();
      var c = R.input.client || {}, I = R.input, O = R.old, N = R.new;
      doc.setFont('times', 'bold'); doc.setFontSize(14); doc.setTextColor.apply(doc, NAVY);
      doc.text(R.single ? 'Capital Gains - Summary of Tax Computation' : 'Capital Gains - Summary of Tax Comparison', M, y); y += 5;
      doc.setFont('helvetica', 'normal'); doc.setFontSize(8.3); doc.setTextColor.apply(doc, GREY);
      doc.text((R.single ? 'Non-resident - new (post-23.07.2024) provisions' : 'Old (pre-23.07.2024) vs new (post-23.07.2024) provisions') + '  |  ' + R.yearLabel + '  |  ' + R.actLabel, M, y); y += 5;
      // two-column client block
      var half = (W - 2 * M) / 2;
      var rowsInfo = [
        [['Client', (c.name || '-') + (c.pan ? ' (PAN ' + c.pan + ')' : '')], ['Status', (I.status === 'huf' ? 'HUF' : 'Individual') + ', ' + (I.residency === 'resident' ? 'Resident' : 'Non-resident')]],
        [['Period', fmtDate(I.acqDate) + ' to ' + fmtDate(I.transferDate) + ' (' + R.monthsHeld + ' months)'], ['Date', fmtDate(new Date().toISOString().slice(0, 10))]],
        [['Asset', R.assetLabel + (I.assetDesc ? ' - ' + I.assetDesc : '')]],
        [['Reference', c.ref || '-']]
      ];
      doc.setFontSize(8.2);
      rowsInfo.forEach(function (row) {
        row.forEach(function (kv, j) {
          var x = M + j * half, wdt = row.length === 1 ? W - 2 * M : half;
          doc.setFont('helvetica', 'bold'); doc.setTextColor.apply(doc, GREY); doc.text(kv[0], x, y + 3.5);
          doc.setFont('helvetica', 'normal'); doc.setTextColor.apply(doc, INK);
          doc.text(doc.splitTextToSize(kv[1], wdt - 24)[0], x + 20, y + 3.5);
        });
        y += 5;
      });
      y += 2;
      // tiles
      doc.setFillColor.apply(doc, CREAM); doc.setDrawColor.apply(doc, GOLD); doc.setLineWidth(.5);
      doc.rect(M, y, W - 2 * M, 22, 'FD');
      var gf = R.grandfather;
      var TL = R.single ? singleTiles() : [['Old law - tax on ' + R.term.abbr, O.cgTax, O.status], ['New law - tax on ' + R.term.abbr, N.cgTax, N.status],
        [gf ? 'Saving by choosing lower' : 'Tax payable on ' + R.term.abbr, gf ? R.saving : R.payableTax, gf ? (R.payable === 'old' ? '20% with indexation' : '12.5% without indexation') : 'As per applicable law']];
      var bw = (W - 2 * M) / TL.length;
      TL.forEach(function (b, k) {
          var x = M + bw * k + 4;
          doc.setFont('helvetica', 'normal'); doc.setFontSize(7.2); doc.setTextColor.apply(doc, GREY); doc.text(b[0].toUpperCase(), x, y + 5.5);
          doc.setFont('times', 'bold'); doc.setFontSize(15); doc.setTextColor.apply(doc, NAVY); doc.text('Rs. ' + inr(b[1]), x, y + 12.5);
          doc.setFont('helvetica', 'normal'); doc.setFontSize(7); doc.setTextColor.apply(doc, INK); doc.text(doc.splitTextToSize(b[2], bw - 6).slice(0, 2), x, y + 17);
        });
      y += 26; payBand();
      para(R.verdict + (R.tds > 0 ? ' After TDS of Rs. ' + inr(R.tds) + ': ' + netLabel(R.payableNet) + '.' : ''), 8.5, NAVY); y += 1;
      function cost(s) { return s.indexed ? rs(-r0(s.indexedCost)) + ' (CII ' + s.ciiAcq + '/' + s.ciiT + ')' : rs(-r0(R.costBase)); }
      function imp(s) { return rs(-r0(s.impUsed != null ? s.impUsed : R.impTotal)); }
      T3([70, 54, 54], ['Particulars (Rs.)', 'Old law (pre-23.07.2024)', 'New law (post-23.07.2024)'], [
        ['Nature of gain (' + R.monthsHeld + ' months held)', O.nature, N.nature],
        ['Net sale consideration', rs(O.netCons), rs(N.netCons)],
        ['Cost of acquisition', cost(O), cost(N)],
        ['Cost of improvement', imp(O), imp(N)],
        [R.term.gain + ' / (loss)', rs(r0(O.gain)), rs(r0(N.gain))],
        ...(R.exBoth ? [['Exemption u/' + R.exHouseLabel + ' (house)', rs(-r0(O.exHouse)), rs(-r0(N.exHouse))], ['Exemption u/' + R.exBondLabel + ' (bonds)', rs(-r0(O.exBonds)), rs(-r0(N.exBonds))]]
          : [['Exemption' + (R.exemptionLabel ? ' u/' + R.exemptionLabel : ''), rs(-r0(O.exemption)), rs(-r0(N.exemption))]]),
        ['Taxable ' + R.term.gain.charAt(0).toLowerCase() + R.term.gain.slice(1), rs(r0(O.taxableGain)), rs(r0(N.taxableGain))],
        ['Rate', O.rateLabel, N.rateLabel],
        ['Tax on ' + R.term.gains + ' (incl. surcharge & cess)', rs(O.cgTax), rs(N.cgTax)],
        ...(R.tds > 0 ? [['Less: TDS deducted on the transfer', rs(-R.tds), rs(-R.tds)], ['Net tax payable / (refund)', rs(R.netOld), rs(R.netNew)]] : []),
        ['Effective rate on gain', O.gain > 0 ? pct(O.effRate) : '-', N.gain > 0 ? pct(N.effRate) : '-'],
        ['Status', O.status, N.status]
      ], { bold: (R.exBoth ? [4, 7, 9] : [4, 6, 8]).concat(R.tds > 0 ? [(R.exBoth ? 11 : 10)] : []) });
      // notes: fit what space allows, keep room for signature (~26mm) above footer
      var limit = 278 - 26;
      doc.setFont('times', 'bold'); doc.setFontSize(10.5); doc.setTextColor.apply(doc, NAVY); doc.text('Key notes', M, y + 2); y += 6;
      var items = R.warnings.concat(R.notes), shown = 0;
      doc.setFont('helvetica', 'normal'); doc.setFontSize(7.4);
      for (var q = 0; q < items.length; q++) {
        var lines = doc.splitTextToSize((q + 1) + '. ' + items[q], W - 2 * M);
        if (y + lines.length * 3.4 > limit - 4) break;
        doc.setTextColor.apply(doc, q < R.warnings.length ? [138, 90, 0] : INK);
        lines.forEach(function (l) { doc.text(l, M, y); y += 3.4; }); shown++;
      }
      doc.setTextColor.apply(doc, GREY); doc.setFontSize(7);
      var tail = (shown < items.length ? 'Further notes are in the detailed computation. ' : '') + 'Computer-generated computation based on information furnished by the client; figures rounded to the nearest rupee. Tax on ' + R.term.gains + ' = total liability with the gain less liability on other income alone.';
      doc.splitTextToSize(tail, W - 2 * M).forEach(function (l) { doc.text(l, M, y + 1); y += 3.2; });
      footer();
      return doc;
    }

    header();
    var c = R.input.client || {};
    doc.setFont('times', 'bold'); doc.setFontSize(15); doc.setTextColor.apply(doc, NAVY);
    doc.text('Capital Gains Computation', M, y); y += 6;
    doc.setFont('helvetica', 'normal'); doc.setFontSize(9); doc.setTextColor.apply(doc, GREY);
    doc.text((R.single ? 'Non-resident - computed under the new (post-23.07.2024) provisions' : 'Comparison of old (pre-23.07.2024) and new (post-23.07.2024) provisions') + '  |  ' + R.yearLabel + '  |  ' + R.actLabel, M, y); y += 7;

    var I = R.input;
    table([45, 133], null, [
      ['Client', (c.name || '-') + (c.pan ? '   (PAN: ' + c.pan + ')' : '')],
      ['Status / residence', (I.status === 'huf' ? 'HUF' : 'Individual') + ', ' + (I.residency === 'resident' ? 'Resident' : 'Non-resident') + '   |   ' + R.slabRegimeLabel],
      ['Asset', R.assetLabel + (I.assetDesc ? ' - ' + I.assetDesc : '')],
      ['Acquired / transferred', fmtDate(I.acqDate) + '  to  ' + fmtDate(I.transferDate) + '   (' + R.monthsHeld + ' months held)'],
      ['Other taxable income', 'Rs. ' + inr(n(I.otherIncome))],
      ['Reference / date', (c.ref || '-') + '   |   Prepared on ' + fmtDate(new Date().toISOString().slice(0, 10))]
    ], { alignRight: false });

    // Summary box
    need(30);
    doc.setFillColor.apply(doc, CREAM); doc.setDrawColor.apply(doc, GOLD); doc.setLineWidth(.5);
    doc.rect(M, y, W - 2 * M, 24, 'FD');
    var TL = R.single ? singleTiles() : [['Old law - tax on ' + R.term.abbr, R.old.cgTax, R.old.status], ['New law - tax on ' + R.term.abbr, R.new.cgTax, R.new.status],
      [R.grandfather ? 'Saving by choosing lower' : 'Tax payable on ' + R.term.abbr, R.grandfather ? R.saving : R.payableTax, R.grandfather ? (R.payable === 'old' ? '20% with indexation' : '12.5% without indexation') : 'As per applicable law']];
    var bw = (W - 2 * M) / TL.length;
    TL.forEach(function (b, i) {
        var x = M + bw * i + 4;
        doc.setFont('helvetica', 'normal'); doc.setFontSize(7.5); doc.setTextColor.apply(doc, GREY); doc.text(b[0].toUpperCase(), x, y + 6);
        doc.setFont('times', 'bold'); doc.setFontSize(15); doc.setTextColor.apply(doc, NAVY); doc.text('Rs. ' + inr(b[1]), x, y + 13.5);
        doc.setFont('helvetica', 'normal'); doc.setFontSize(7); doc.setTextColor.apply(doc, INK);
        doc.text(doc.splitTextToSize(b[2], bw - 6), x, y + 18.5);
      });
    y += 29; payBand();
    para(R.verdict + (R.tds > 0 ? ' After TDS of Rs. ' + inr(R.tds) + ': ' + netLabel(R.payableNet) + '.' : ''), 8.8, NAVY); y += 2;

    h2('Computation of capital gain');
    var O = R.old, N = R.new;
    function costCell(s) { return s.indexed ? rs(-r0(s.indexedCost)) : rs(-r0(R.costBase)); }
    var rows = [
      ['Nature of gain', O.nature, N.nature],
      ['Period of holding', R.monthsHeld + ' months', R.monthsHeld + ' months'],
      ['Full value of consideration', rs(R.old.fvc), rs(R.new.fvc)],
      ['Less: Expenses on transfer', rs(-n(I.transferExpenses)), rs(-n(I.transferExpenses))],
      ['Net consideration', rs(O.netCons), rs(N.netCons)],
      ['Cost of acquisition (' + R.costNote + ')', rs(-R.costBase), rs(-R.costBase)],
      ['CII (acquisition / transfer year)', O.indexed ? O.ciiAcq + ' / ' + O.ciiT : 'Not applicable', N.indexed ? N.ciiAcq + ' / ' + N.ciiT : 'Not applicable'],
      ['Cost of acquisition considered', costCell(O), costCell(N)],
      ['Cost of improvement considered', rs(-r0(O.impUsed || (O.longTerm ? 0 : R.impTotal))), rs(-r0(N.impUsed || (N.longTerm ? 0 : R.impTotal)))],
      [R.term.gain + ' / (loss)', rs(r0(O.gain)), rs(r0(N.gain))],
      ...(R.exBoth ? [['Less: Exemption u/' + R.exHouseLabel + ' (house)', rs(-r0(O.exHouse)), rs(-r0(N.exHouse))], ['Less: Exemption u/' + R.exBondLabel + ' (bonds)', rs(-r0(O.exBonds)), rs(-r0(N.exBonds))]]
        : [['Less: Exemption ' + (R.exemptionLabel ? 'u/' + R.exemptionLabel : '(none claimed)'), rs(-r0(O.exemption)), rs(-r0(N.exemption))]]),
      ['Taxable ' + R.term.gain.charAt(0).toLowerCase() + R.term.gain.slice(1), rs(r0(O.taxableGain)), rs(r0(N.taxableGain))],
      ['Rate', O.rateLabel, N.rateLabel]
    ];
    T3([78, 50, 50], ['Particulars (Rs.)', 'Old law (pre-23.07.2024)', 'New law (post-23.07.2024)'], rows, { bold: R.exBoth ? [9, 12] : [9, 11] });

    if (!R.single && ((O.indexedImps && O.indexedImps.length) || (N.indexedImps && N.indexedImps.length))) {
      h2('Indexed cost of improvement');
      var src = O.indexedImps && O.indexedImps.length ? O : N;
      table([40, 46, 46, 46], ['Financial year', 'Amount', 'CII', 'Indexed amount'],
        src.indexedImps.map(function (x) { return [fyLabel(x.fy), rs(x.amount), x.cii + ' / ' + src.ciiT, rs(r0(x.indexed))]; }));
    }

    h2('Computation of tax (total income basis)');
    function tRows(s) { return s.liab; }
    var LO = tRows(O), LN = tRows(N);
    T3([78, 50, 50], ['Particulars (Rs.)', 'Old law (pre-23.07.2024)', 'New law (post-23.07.2024)'], [
      ['Total income', rs(r0(LO.ti)), rs(r0(LN.ti))],
      ['Tax on normal income at slab rates', rs(r0(LO.taxNormal)), rs(r0(LN.taxNormal))],
      ['Basic exemption shortfall adjusted against CG' + (I.applyShortfall ? '' : ' (not opted)'), rs(r0(LO.shortfallUsed)), rs(r0(LN.shortfallUsed))],
      ['Tax on capital gain at special rate', rs(r0(LO.tax111A + LO.tax112 + LO.tax112A)), rs(r0(LN.tax111A + LN.tax112 + LN.tax112A))],
      ['Less: Rebate u/' + R.S('rebate'), rs(-r0(LO.rebate)), rs(-r0(LN.rebate))],
      ['Surcharge (rate on CG tax: ' + pct(LO.scRateSpecial) + ' / ' + pct(LN.scRateSpecial) + ')', rs(r0(LO.surcharge)), rs(r0(LN.surcharge))],
      ['Health & education cess @ 4%', rs(r0(LO.cess)), rs(r0(LN.cess))],
      ['Total tax liability', rs(LO.total), rs(LN.total)],
      ['Less: Tax on other income alone', rs(-R.baseTax), rs(-R.baseTax)],
      ['Tax on ' + R.term.gains, rs(O.cgTax), rs(N.cgTax)],
      ...(R.tds > 0 ? [['Less: TDS deducted on the transfer', rs(-R.tds), rs(-R.tds)], ['Net tax payable / (refund)', rs(R.netOld), rs(R.netNew)]] : []),
      ['Effective rate on capital gain', O.gain > 0 ? pct(O.effRate) : '-', N.gain > 0 ? pct(N.effRate) : '-'],
      ['Status', O.status, N.status]
    ], { bold: [7, 9].concat(R.tds > 0 ? [11] : []) });

    h2('Notes and assumptions');
    R.warnings.concat(R.notes).forEach(function (t, i) { para((i + 1) + '. ' + t, 8); });
    y += 2;
    para('This is a computer-generated computation based on information furnished by the client and the provisions of the ' + R.actLabel + ' as applicable to the date of transfer. It is intended for the addressee only and should be read with the notes above. Figures are rounded to the nearest rupee.', 7.5, GREY);

    footer();
    return doc;
  }

  var API = { compute: compute, buildPdf: buildPdf, inr: inr, CII: CII, ASSETS: ASSETS, VERSION: VERSION, fyLabel: fyLabel };
  if (typeof module !== 'undefined' && module.exports) module.exports = API; else root.CGEngine = API;
})(typeof window !== 'undefined' ? window : this);
