(function () {
  var E = window.CGEngine, api = window.cgapi, $ = function (id) { return document.getElementById(id); };
  var state = { status: 'individual', residency: 'resident', slabRegime: 'new' }, last = null, lastInputs = null;
  var saved = null; // {key, id, summary, detailed}
  var histDocs = [];

  function num(id) { var v = String($(id).value || '').replace(/[, ]/g, ''); return v === '' ? 0 : Number(v); }
  function esc(s) { return String(s == null ? '' : s).replace(/[&<>"]/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]; }); }
  function dmy(s) { return String(s).slice(0, 10).split('-').reverse().join('-'); }

  // ---------- Backup bar ----------
  function barMsg(t) { $('barMsg').textContent = t; }
  $('expBtn').onclick = function () { api.exportBackup().then(function (n) { barMsg('Backup downloaded (' + n + ' computations).'); }, function (e) { barMsg('Backup failed: ' + e.message); }); };
  $('impBtn').onclick = function () { $('impFile').click(); };
  $('impFile').onchange = function () {
    var f = this.files[0]; this.value = ''; if (!f) return;
    api.importBackup(f).then(function (n) { barMsg('Restored ' + n + ' computations from backup.'); loadHistory(); }, function (e) { barMsg('Import failed: ' + e.message); });
  };

  // ---------- Form ----------
  document.querySelectorAll('.seg').forEach(function (seg) {
    seg.addEventListener('click', function (e) {
      var b = e.target.closest('button'); if (!b) return;
      seg.querySelectorAll('button').forEach(function (x) { x.classList.toggle('on', x === b); });
      state[seg.dataset.k] = b.dataset.v; toggle();
    });
  });
  function toggle() {
    var a = $('asset').value.split(':')[0], kind = $('asset').value.split(':')[1] || '', acq = $('acqDate').value;
    var isLand = a === 'land_building', res = isLand && kind === 'res_house';
    $('exHouseLbl').textContent = 'New residential house (' + (res ? 's.54 / s.82' : 's.54F / s.86') + ') — amount invested';
    document.querySelectorAll('.bondsW').forEach(function (el) { el.classList.toggle('hidden', !isLand); });
    if (!isLand) $('exBonds').value = '';
    $('exHint').textContent = a !== 'land_building' ? 's.54F / s.86: invest the entire net consideration in a residential house for full exemption (otherwise proportionate).'
      : kind === 'res_house' ? 'Residential house sold: house (s.54 / s.82) and bonds (s.54EC / s.85, max Rs. 50 lakh) can be combined; together they need to cover only the capital gain.'
      : 'Land / other building sold: house (s.54F / s.86) and bonds (s.54EC / s.85, max Rs. 50 lakh) can be combined. Bonds need only the capital gain; the house exemption is proportionate to net consideration.';
    document.querySelectorAll('.land').forEach(function (el) { el.classList.toggle('hidden', a !== 'land_building'); });
    document.querySelectorAll('.eq').forEach(function (el) { el.classList.toggle('hidden', a !== 'listed_equity'); });
    document.querySelectorAll('.gf2018').forEach(function (el) { el.classList.toggle('hidden', !(a === 'listed_equity' && acq && acq < '2018-02-01')); });
    document.querySelectorAll('.pre2001').forEach(function (el) { el.classList.toggle('hidden', !(acq && acq < '2001-04-01') || (el.classList.contains('land') && a !== 'land_building')); });
    $('sfW').classList.toggle('hidden', state.residency !== 'resident');
    $('ageW').classList.toggle('hidden', !(state.slabRegime === 'old' && state.status === 'individual' && state.residency === 'resident'));
  }
  ['asset', 'acqDate'].forEach(function (id) { $(id).addEventListener('change', toggle); });

  function addImp(fy, amt) {
    var row = document.createElement('div'); row.className = 'imp';
    var opts = '<option value="">Year</option>';
    for (var y = 2026; y >= 1995; y--) opts += '<option value="' + y + '">FY ' + E.fyLabel(y) + '</option>';
    row.innerHTML = '<select>' + opts + '</select><input inputmode="numeric" placeholder="Amount"><button type="button" class="x" title="Remove">×</button>';
    if (fy) row.querySelector('select').value = fy; if (amt) row.querySelector('input').value = amt;
    row.querySelector('.x').onclick = function () { row.remove(); };
    $('imps').appendChild(row);
  }
  $('addImp').onclick = function () { addImp(); };
  $('clearBtn').onclick = function () { $('f').reset(); $('imps').innerHTML = ''; toggle(); };

  function gather() {
    var imps = [];
    $('imps').querySelectorAll('.imp').forEach(function (r) {
      var fy = r.querySelector('select').value, amt = Number(String(r.querySelector('input').value).replace(/[, ]/g, ''));
      if (fy && amt > 0) imps.push({ fy: Number(fy), amount: amt });
    });
    return {
      client: { name: $('cname').value.trim(), pan: $('cpan').value.trim().toUpperCase(), email: $('cemail').value.trim(), ref: $('cref').value.trim() },
      status: state.status, residency: state.residency, slabRegime: state.slabRegime, age: $('age').value,
      otherIncome: num('otherIncome'), applyShortfall: $('applyShortfall').checked,
      asset: $('asset').value.split(':')[0], landKind: $('asset').value.split(':')[1] || '', assetDesc: $('assetDesc').value.trim(), residentialHouse: $('asset').value === 'land_building:res_house',
      acqDate: $('acqDate').value, transferDate: $('transferDate').value,
      consideration: num('consideration'), sdv: num('sdv'), transferExpenses: num('transferExpenses'), tds: num('tds'), cost: num('cost'),
      fmv2001: num('fmv2001'), sdv2001: num('sdv2001'), fmv2018: num('fmv2018'), used112A: num('used112A'),
      improvements: imps, exemption: { house: num('exHouse'), bonds: num('exBonds') }
    };
  }
  $('f').addEventListener('submit', function (e) {
    e.preventDefault(); $('err').classList.add('hidden');
    try { lastInputs = gather(); last = E.compute(lastInputs); saved = null; render(last); }
    catch (x) { $('err').textContent = x.message; $('err').classList.remove('hidden'); }
  });

  // ---------- Result ----------
  function rs(x) { return (x < 0 ? '(' + E.inr(-x) + ')' : E.inr(x)); }
  function render(R) {
    var O = R.old, N = R.new, gf = R.grandfather;
    var tiles = [
      ['Old law · tax on ' + R.term.abbr, O.cgTax, O.status, R.payable === 'old'],
      ['New law · tax on ' + R.term.abbr, N.cgTax, N.status, R.payable === 'new'],
      [gf ? 'Saving by choosing lower' : 'Tax payable on ' + R.term.abbr, gf ? R.saving : R.payableTax, gf ? (R.payable === 'old' ? '20% with indexation' : '12.5% without indexation') : R.yearLabel, false]
    ];
    if (R.single) tiles = [['Tax on ' + R.term.abbr + ' · new law', N.cgTax, N.rateLabel, true]].concat(R.tds > 0 ? [[R.payableNet < 0 ? 'Refund due after TDS' : 'Net payable after TDS', Math.abs(R.payableNet), 'TDS deducted ₹ ' + E.inr(R.tds), false]] : []);
    var h = '<h2>Result — ' + esc(R.yearLabel) + ' · ' + esc(R.actLabel) + '</h2><div class="sum">' +
      tiles.map(function (t) { return '<div class="tile' + (t[3] ? ' win' : '') + '"><small>' + t[0] + '</small><b>₹ ' + E.inr(t[1]) + '</b><span>' + esc(t[2]) + '</span></div>'; }).join('') + '</div>' +
      (R.single ? '' : '<div class="paybar"><div><small>Tax payable on ' + R.term.abbr + '</small><b>₹ ' + E.inr(R.payableTax) + '</b></div><div><small>Less: TDS</small><b>' + (R.tds > 0 ? '(₹ ' + E.inr(R.tds) + ')' : 'Nil') + '</b></div><div class="net"><small>' + (R.payableNet < 0 ? 'Refund due' : 'Net amount payable') + '</small><b>₹ ' + E.inr(Math.abs(R.payableNet)) + '</b></div></div>') +
      '<div class="verdict">' + esc(R.verdict) + (R.tds > 0 ? '<br><b>After TDS of ₹ ' + E.inr(R.tds) + ': ' + (R.payableNet < 0 ? 'refund due ₹ ' + E.inr(-R.payableNet) : 'net payable ₹ ' + E.inr(R.payableNet)) + '</b>' : '') + '</div>' +
      '<div class="actions"><button class="btn gold" id="pdfBtn">Download PDF (1-page summary)</button><button class="btn ghost" id="pdfFull">Download detailed PDF</button><button class="btn" id="mailBtn">Email to client</button><button class="btn ghost" id="copyBtn">Copy summary</button></div><div id="actMsg" class="msg"></div><div id="mailBox"></div>';
    var rows = [
      ['Nature of gain (' + R.monthsHeld + ' months held)', O.nature, N.nature],
      ['Full value of consideration', rs(O.fvc), rs(N.fvc)],
      ['Net consideration', rs(O.netCons), rs(N.netCons)],
      ['CII (acq / transfer)', O.indexed ? O.ciiAcq + ' / ' + O.ciiT : '—', N.indexed ? N.ciiAcq + ' / ' + N.ciiT : '—'],
      ['Cost considered', rs(-Math.round(O.indexed ? O.indexedCost : R.costBase)), rs(-Math.round(N.indexed ? N.indexedCost : R.costBase))],
      ['Improvement considered', rs(-Math.round(O.impUsed != null ? O.impUsed : R.impTotal)), rs(-Math.round(N.impUsed != null ? N.impUsed : R.impTotal))],
      [R.term.gain + ' / (loss)', rs(Math.round(O.gain)), rs(Math.round(N.gain)), 1],
    ].concat(R.exBoth ? [['Exemption u/' + R.exHouseLabel + ' (house)', rs(-Math.round(O.exHouse)), rs(-Math.round(N.exHouse))], ['Exemption u/' + R.exBondLabel + ' (bonds)', rs(-Math.round(O.exBonds)), rs(-Math.round(N.exBonds))]]
      : [['Exemption ' + (R.exemptionLabel ? 'u/' + R.exemptionLabel : ''), rs(-Math.round(O.exemption)), rs(-Math.round(N.exemption))]]).concat([
      ['Taxable ' + R.term.gain.charAt(0).toLowerCase() + R.term.gain.slice(1), rs(Math.round(O.taxableGain)), rs(Math.round(N.taxableGain)), 1],
      ['Rate', O.rateLabel, N.rateLabel],
      ['Total income', rs(Math.round(O.liab.ti)), rs(Math.round(N.liab.ti))],
      ['Shortfall adjusted', rs(Math.round(O.liab.shortfallUsed)), rs(Math.round(N.liab.shortfallUsed))],
      ['Surcharge', rs(Math.round(O.liab.surcharge)), rs(Math.round(N.liab.surcharge))],
      ['Total tax liability', rs(O.liab.total), rs(N.liab.total)],
      ['Tax on other income alone', rs(-R.baseTax), rs(-R.baseTax)],
      ['Tax on ' + R.term.gains, rs(O.cgTax), rs(N.cgTax), 1]
    ].concat(R.tds > 0 ? [['Less: TDS deducted on the transfer', rs(-R.tds), rs(-R.tds)], ['Net tax payable / (refund)', rs(R.netOld), rs(R.netNew), 1]] : []).concat([
      ['Effective rate on gain', O.gain > 0 ? (O.effRate * 100).toFixed(2) + '%' : '—', N.gain > 0 ? (N.effRate * 100).toFixed(2) + '%' : '—']
    ]));
    h += '<table><tr><th>Particulars (₹)</th>' + (R.single ? '<th>New law (post-23.07.2024)</th>' : '<th>Old law (pre-23.07.2024)</th><th>New law (post-23.07.2024)</th>') + '</tr>' +
      rows.map(function (r) { return '<tr' + (r[3] ? ' class="b"' : '') + '><td>' + esc(r[0]) + '</td>' + (R.single ? '' : '<td>' + esc(r[1]) + '</td>') + '<td>' + esc(r[2]) + '</td></tr>'; }).join('') + '</table>';
    h += '<h3>Notes</h3><ul class="notes">' + R.warnings.map(function (w) { return '<li class="w">' + esc(w) + '</li>'; }).join('') +
      R.notes.map(function (w) { return '<li>' + esc(w) + '</li>'; }).join('') + '</ul><div class="hint">Engine ' + esc(R.engine) + ' · Shortfall ' + (R.input.applyShortfall ? 'adjusted' : 'not adjusted') + ' · CII 2026-27 = 384 · Verify inputs before issue.</div>';
    $('out').innerHTML = h;
    $('pdfBtn').onclick = function () { savePdfs().then(function (s) { return api.download(s.summary).then(function (n) { say('Downloaded ' + n + ' — also kept in Saved computations.', s.summary); }); }).catch(fail); };
    $('pdfFull').onclick = function () { savePdfs().then(function (s) { return api.download(s.detailed).then(function (n) { say('Downloaded ' + n + ' — also kept in Saved computations.', s.detailed); }); }).catch(fail); };
    $('mailBtn').onclick = openMail; $('copyBtn').onclick = copySummary;
  }
  function say(t, filePath, ok) {
    var m = $('actMsg'); m.className = 'msg ' + (ok === false ? 'bad' : 'ok'); m.textContent = t + ' ';
    if (filePath) {
      var a = document.createElement('a'); a.href = '#'; a.textContent = 'Open'; a.onclick = function (e) { e.preventDefault(); api.openFile(filePath); };
      m.appendChild(a);
    }
  }
  function fail(e) { say('Could not save: ' + (e && e.message || e) + '. If this is a private/incognito window, browser storage may be blocked.', null, false); }

  // ---------- Save both PDFs + history (once per set of inputs) ----------
  function fileName(summary) {
    var n = (last.input.client.name || 'Client').replace(/[^A-Za-z0-9]+/g, '_').replace(/^_|_$/g, '');
    var stamp = new Date(); var p = function (x) { return String(x).padStart(2, '0'); };
    var st = stamp.getFullYear() + p(stamp.getMonth() + 1) + p(stamp.getDate()) + '_' + p(stamp.getHours()) + p(stamp.getMinutes());
    return 'CG_' + (summary ? 'Summary_' : 'Computation_') + n + '_' + last.input.transferDate + '_' + st + '.pdf';
  }
  function b64(summary) { return E.buildPdf(window.jspdf.jsPDF, last, { summary: summary }).output('datauristring').split(',')[1]; }
  function savePdfs(extra) {
    var key = JSON.stringify(lastInputs);
    if (saved && saved.key === key) {
      if (extra) api.history.update(saved.id, extra).then(loadHistory);
      return Promise.resolve(saved);
    }
    var R = last, c = R.input.client, out = { key: key };
    return api.savePdf({ client: c.name, filename: fileName(true), base64: b64(true) }).then(function (p1) {
      out.summary = p1;
      return api.savePdf({ client: c.name, filename: fileName(false), base64: b64(false) });
    }).then(function (p2) {
      out.detailed = p2;
      var rec = {
        savedAt: new Date().toISOString(), client: c.name || '', pan: c.pan || '', email: c.email || '', ref: c.ref || '',
        asset: R.assetLabel, assetDesc: R.input.assetDesc || '', residency: R.input.residency, transferDate: R.input.transferDate,
        yearLabel: R.yearLabel, oldTax: R.single ? null : R.old.cgTax, newTax: R.new.cgTax, payable: R.payable, payableTax: R.payableTax,
        verdict: R.verdict, engine: R.engine, inputs: JSON.parse(key), files: { summary: out.summary, detailed: out.detailed }
      };
      if (extra) Object.keys(extra).forEach(function (k) { rec[k] = extra[k]; });
      return api.history.add(rec);
    }).then(function (id) { out.id = id; saved = out; loadHistory(); return out; });
  }

  // ---------- Copy / email ----------
  function summaryText() {
    var R = last, c = R.input.client;
    return 'Capital gains computation – ' + (c.name || 'Client') + '\n' + R.assetLabel + (R.input.assetDesc ? ' (' + R.input.assetDesc + ')' : '') +
      '\nTransfer: ' + dmy(R.input.transferDate) + ' | ' + R.yearLabel +
      (R.single ? '' : '\nOld law (pre-23.07.2024) – tax on ' + R.term.abbr + ': Rs. ' + E.inr(R.old.cgTax) + ' – ' + R.old.status) +
      '\nNew law (post-23.07.2024) – tax on ' + R.term.abbr + ': Rs. ' + E.inr(R.new.cgTax) + ' – ' + R.new.status +
      '\nTax payable on ' + R.term.abbr + ': Rs. ' + E.inr(R.payableTax) + (R.tds > 0 ? '\nLess TDS: Rs. ' + E.inr(R.tds) + ' → ' + (R.payableNet < 0 ? 'Refund due: Rs. ' + E.inr(-R.payableNet) : 'Net payable: Rs. ' + E.inr(R.payableNet)) : '') + '\n' + R.verdict;
  }
  function copySummary() {
    navigator.clipboard.writeText(summaryText()).then(function () { say('Summary copied — paste into WhatsApp or email.'); }, function () { say('Copy failed.', null, false); });
  }
  function openMail() {
    var R = last, c = R.input.client;
    var body = 'Dear ' + (c.name || 'Sir/Madam') + ',\n\nPlease find attached a one-page summary of the capital gains computation on the transfer of your ' + R.assetLabel.toLowerCase() +
      (R.input.assetDesc ? ' (' + R.input.assetDesc + ')' : '') + ' on ' + dmy(R.input.transferDate) + (R.single ? '.\n\n' : ', comparing the tax under the provisions before and after 23 July 2024.\n\n') +
      (R.single ? 'Tax on ' + R.term.gains + ': Rs. ' + E.inr(R.new.cgTax) : 'Tax on ' + R.term.gains + ' – old provisions: Rs. ' + E.inr(R.old.cgTax) + '\nTax on ' + R.term.gains + ' – new provisions: Rs. ' + E.inr(R.new.cgTax)) + '\n\n' + R.verdict + (R.tds > 0 ? '\n\nAfter TDS of Rs. ' + E.inr(R.tds) + ' deducted by the buyer: ' + (R.payableNet < 0 ? 'refund due Rs. ' + E.inr(-R.payableNet) : 'net tax payable Rs. ' + E.inr(R.payableNet)) + '.' : '') +
      '\n\nThe computation is based on the details shared by you. Please review and let us know if any figure needs to be revised.\n\nRegards,\nCA Venkatesh\nPartner, S V T V P & Associates LLP';
    $('mailBox').innerHTML = '<div class="mail"><div class="grid"><div class="full"><label>To</label><input id="mTo" value="' + esc(c.email || '') + '"></div>' +
      '<div class="full"><label>Subject</label><input id="mSub" value="' + esc('Capital gains computation – ' + (c.name || 'Client') + ' – ' + R.yearLabel) + '"></div>' +
      '<div class="full"><label>Message</label><textarea id="mBody">' + esc(body) + '</textarea></div></div>' +
      '<label style="margin-top:8px"><input type="checkbox" id="mFull" style="width:auto;margin-right:6px">Also attach the detailed computation</label>' +
      '<div class="hint">Where your browser supports it, the share window opens with the PDF attached — choose Outlook, Mail or Gmail there. Otherwise the PDF downloads and your mail app opens with the text filled in; attach the PDF from your Downloads folder. Nothing is sent until you press Send.</div>' +
      '<div style="margin-top:8px;display:flex;gap:8px;flex-wrap:wrap"><button class="btn gold" id="mGo">Prepare email</button><button class="btn ghost" id="mDef">Mail app + download PDF</button><button class="btn ghost" id="mX">Cancel</button></div><div id="mMsg" class="msg"></div></div>';
    $('mX').onclick = function () { $('mailBox').innerHTML = ''; };
    $('mGo').onclick = function () { compose('auto'); };
    $('mDef').onclick = function () { compose('default'); };
  }
  function compose(method) {
    var mm = $('mMsg');
    var to = $('mTo').value.split(/[,;\s]+/).filter(Boolean);
    if (!to.length || !to.every(function (x) { return /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(x); })) { mm.className = 'msg bad'; mm.textContent = 'Enter a valid client email address.'; return; }
    mm.className = 'msg ok'; mm.textContent = 'Preparing…';
    savePdfs().then(function (s) {
      var att = [s.summary]; if ($('mFull').checked) att.push(s.detailed);
      return api.composeMail({ to: to, subject: $('mSub').value, body: $('mBody').value, attachments: att, method: method });
    }).then(function (r) {
      mm.className = 'msg ok';
      mm.textContent = r.method === 'share' ? 'Shared — finish and send the email in the app you chose.'
        : r.method === 'cancelled' ? 'Share cancelled.'
        : 'PDF downloaded and your mail app opened. Attach ' + (r.files || []).join(' and ') + ' from your Downloads folder, then send.';
      if (r.method === 'cancelled') return;
      api.history.update(saved.id, { emailedTo: to.join(', ') }).then(loadHistory);
    }, function (e) { mm.className = 'msg bad'; mm.textContent = 'Could not prepare the email: ' + (e && e.message || e); });
  }

  // ---------- History ----------
  function loadHistory() {
    api.history.list().then(function (list) { histDocs = list || []; drawHistory(); }, function () { $('histBody').innerHTML = '<p class="hint">History file could not be read.</p>'; });
  }
  function drawHistory() {
    var q = ($('histQ').value || '').toLowerCase();
    if (!histDocs.length) { $('histBody').innerHTML = '<p class="hint">No saved computations yet in this browser. If you have a backup file, use Import backup.</p>'; return; }
    var rows = histDocs.filter(function (x) { return !q || [x.client, x.pan, x.asset, x.assetDesc, x.ref].join(' ').toLowerCase().indexOf(q) >= 0; });
    $('histBody').innerHTML = '<table><tr><th>Saved</th><th>Client</th><th>Asset</th><th>Transfer</th><th>Old law</th><th>New law</th><th>Files</th><th></th></tr>' +
      rows.map(function (x) {
        var f = x.files || {};
        return '<tr><td>' + esc(dmy(x.savedAt)) + '</td><td>' + esc(x.client || '-') + (x.emailedTo ? '<div class="hint">emailed</div>' : '') + '</td><td>' + esc((x.assetDesc || x.asset).slice(0, 40)) + '</td><td>' + esc(dmy(x.transferDate)) +
          '</td><td' + (x.payable === 'old' ? ' style="font-weight:600"' : '') + '>' + (x.oldTax == null ? '—' : E.inr(x.oldTax)) + '</td><td' + (x.payable === 'new' ? ' style="font-weight:600"' : '') + '>' + E.inr(x.newTax) +
          '</td><td>' + (f.summary ? '<a href="#" data-open="' + esc(f.summary) + '">Summary</a>' : '') + (f.detailed ? ' · <a href="#" data-open="' + esc(f.detailed) + '">Detailed</a>' : '') +
          '</td><td style="white-space:nowrap"><button class="btn ghost" style="padding:4px 10px;font-size:12px" data-load="' + esc(x.id) + '">Load</button> <button class="x" title="Remove from history" data-del="' + esc(x.id) + '">×</button></td></tr>';
      }).join('') + '</table>' + (rows.length ? '' : '<p class="hint">No match.</p>');
    $('histBody').querySelectorAll('[data-open]').forEach(function (a) { a.onclick = function (e) { e.preventDefault(); api.openFile(a.dataset.open).then(function (r) { if (r) alertMsg(r); }); }; });
    $('histBody').querySelectorAll('[data-load]').forEach(function (b) {
      b.onclick = function () { var d = histDocs.filter(function (x) { return x.id === b.dataset.load; })[0]; if (d) loadInputs(d); };
    });
    $('histBody').querySelectorAll('[data-del]').forEach(function (b) {
      b.onclick = function () {
        if (b.dataset.confirm) { api.history.remove(b.dataset.del).then(loadHistory); }
        else { b.dataset.confirm = '1'; b.textContent = 'Remove?'; b.style.fontSize = '12px'; b.style.color = '#8b1e1e'; }
      };
    });
  }
  function alertMsg(t) { var h = $('histBody'); var p = document.createElement('p'); p.className = 'msg bad'; p.textContent = t + ' (the file may have been moved or deleted).'; h.insertBefore(p, h.firstChild); }
  function setSeg(k, v) { var seg = document.querySelector('.seg[data-k="' + k + '"]'); seg.querySelectorAll('button').forEach(function (x) { x.classList.toggle('on', x.dataset.v === v); }); state[k] = v; }
  function loadInputs(rec) {
    var I = rec.inputs, c = I.client || {};
    $('cname').value = c.name || ''; $('cpan').value = c.pan || ''; $('cemail').value = c.email || ''; $('cref').value = c.ref || '';
    setSeg('status', I.status); setSeg('residency', I.residency); setSeg('slabRegime', I.slabRegime);
    $('age').value = I.age || 'below60'; $('applyShortfall').checked = !!I.applyShortfall;
    ['otherIncome', 'consideration', 'sdv', 'transferExpenses', 'cost', 'fmv2001', 'sdv2001', 'fmv2018', 'used112A', 'tds'].forEach(function (k) { $(k).value = I[k] ? I[k] : ''; });
    $('asset').value = I.asset === 'land_building' ? 'land_building:' + (I.landKind || (I.residentialHouse ? 'res_house' : 'land')) : I.asset; $('assetDesc').value = I.assetDesc || '';
    $('acqDate').value = I.acqDate; $('transferDate').value = I.transferDate;
    $('imps').innerHTML = ''; (I.improvements || []).forEach(function (x) { addImp(String(x.fy), x.amount); });
    var X = I.exemption || {}; $('exHouse').value = X.house || ((X.section === '54' || X.section === '54F') ? X.amount : '') || ''; $('exBonds').value = X.bonds || (X.section === '54EC' ? X.amount : '') || '';
    toggle(); window.scrollTo(0, 0);
    lastInputs = gather(); last = E.compute(lastInputs);
    saved = { key: JSON.stringify(lastInputs), id: rec.id, summary: (rec.files || {}).summary, detailed: (rec.files || {}).detailed };
    render(last);
    say('Loaded from history — saved files are reused. Change any input and compute again to save a new version.');
  }
  $('histQ').addEventListener('input', drawHistory);

  toggle();
  loadHistory();
})();
