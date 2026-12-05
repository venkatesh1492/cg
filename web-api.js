/* Browser storage layer for the hosted (Netlify) version of CG Compare.
   Provides the same window.cgapi interface as the desktop app, backed by IndexedDB.
   All data stays in this browser on this computer; nothing is sent to any server. */
(function () {
  var DB_NAME = 'svtvp-cg-compare', DB_VER = 1, dbp = null;
  function db() {
    if (dbp) return dbp;
    dbp = new Promise(function (res, rej) {
      var r = indexedDB.open(DB_NAME, DB_VER);
      r.onupgradeneeded = function () {
        var d = r.result;
        if (!d.objectStoreNames.contains('history')) d.createObjectStore('history', { keyPath: 'id' });
        if (!d.objectStoreNames.contains('files')) d.createObjectStore('files', { keyPath: 'id' });
      };
      r.onsuccess = function () { res(r.result); };
      r.onerror = function () { rej(r.error || new Error('Browser storage is not available.')); };
    });
    return dbp;
  }
  function tx(store, mode, fn) {
    return db().then(function (d) {
      return new Promise(function (res, rej) {
        var t = d.transaction(store, mode), s = t.objectStore(store), out;
        var q = fn(s); if (q) q.onsuccess = function () { out = q.result; };
        t.oncomplete = function () { res(out); };
        t.onerror = t.onabort = function () { rej(t.error || new Error('Storage error')); };
      });
    });
  }
  function uid(p) { return p + Date.now().toString(36) + Math.random().toString(36).slice(2, 7); }
  function b64ToBlob(b64) {
    var bin = atob(b64), a = new Uint8Array(bin.length);
    for (var i = 0; i < bin.length; i++) a[i] = bin.charCodeAt(i);
    return new Blob([a], { type: 'application/pdf' });
  }
  function getFile(id) { return tx('files', 'readonly', function (s) { return s.get(id); }); }
  function downloadBlob(blob, name) {
    var url = URL.createObjectURL(blob), a = document.createElement('a');
    a.href = url; a.download = name; document.body.appendChild(a); a.click(); a.remove();
    setTimeout(function () { URL.revokeObjectURL(url); }, 30000);
  }

  window.cgapi = {
    web: true,
    // Store a PDF in the browser; returns an id used as its "path"
    savePdf: function (o) {
      var rec = { id: uid('f'), name: o.filename, client: o.client || '', b64: o.base64, savedAt: new Date().toISOString() };
      return tx('files', 'readwrite', function (s) { return s.put(rec); }).then(function () { return rec.id; });
    },
    fileName: function (id) { return getFile(id).then(function (f) { return f ? f.name : ''; }); },
    download: function (id) {
      return getFile(id).then(function (f) { if (!f) throw new Error('File not found in this browser'); downloadBlob(b64ToBlob(f.b64), f.name); return f.name; });
    },
    openFile: function (id) {
      return getFile(id).then(function (f) {
        if (!f) return 'File not found in this browser';
        var url = URL.createObjectURL(b64ToBlob(f.b64));
        var w = window.open(url, '_blank');
        if (!w) downloadBlob(b64ToBlob(f.b64), f.name);
        setTimeout(function () { URL.revokeObjectURL(url); }, 120000);
        return '';
      });
    },
    getFileBlob: function (id) { return getFile(id).then(function (f) { return f ? { blob: b64ToBlob(f.b64), name: f.name } : null; }); },
    history: {
      list: function () {
        return tx('history', 'readonly', function (s) { return s.getAll(); }).then(function (l) {
          return (l || []).sort(function (a, b) { return String(b.savedAt).localeCompare(String(a.savedAt)); });
        });
      },
      add: function (rec) { rec.id = rec.id || uid('c'); return tx('history', 'readwrite', function (s) { return s.put(rec); }).then(function () { return rec.id; }); },
      update: function (id, patch) {
        return tx('history', 'readonly', function (s) { return s.get(id); }).then(function (r) {
          if (!r) return false; Object.keys(patch).forEach(function (k) { r[k] = patch[k]; });
          return tx('history', 'readwrite', function (s) { return s.put(r); }).then(function () { return true; });
        });
      },
      remove: function (id) {
        return tx('history', 'readonly', function (s) { return s.get(id); }).then(function (r) {
          var files = r && r.files ? [r.files.summary, r.files.detailed].filter(Boolean) : [];
          return tx('history', 'readwrite', function (s) { s.delete(id); })
            .then(function () { return tx('files', 'readwrite', function (s) { files.forEach(function (f) { s.delete(f); }); }); })
            .then(function () { return true; });
        });
      }
    },
    // Full backup: history + PDFs, as one JSON file
    exportBackup: function () {
      return Promise.all([window.cgapi.history.list(), tx('files', 'readonly', function (s) { return s.getAll(); })]).then(function (r) {
        var data = { app: 'SVTVP CG Compare', version: 1, exportedAt: new Date().toISOString(), history: r[0], files: r[1] };
        var d = new Date(), p = function (x) { return String(x).padStart(2, '0'); };
        downloadBlob(new Blob([JSON.stringify(data)], { type: 'application/json' }), 'CG-Compare-backup-' + d.getFullYear() + p(d.getMonth() + 1) + p(d.getDate()) + '.json');
        return r[0].length;
      });
    },
    importBackup: function (file) {
      return file.text().then(function (txt) {
        var data = JSON.parse(txt);
        if (!data || data.app !== 'SVTVP CG Compare' || !Array.isArray(data.history)) throw new Error('This is not a CG Compare backup file.');
        return tx('files', 'readwrite', function (s) { (data.files || []).forEach(function (f) { s.put(f); }); })
          .then(function () { return tx('history', 'readwrite', function (s) { data.history.forEach(function (h) { s.put(h); }); }); })
          .then(function () { return data.history.length; });
      });
    },
    // Email: share sheet with the PDF where the browser supports it, else mail app + download
    composeMail: function (o) {
      var ids = o.attachments || [];
      return Promise.all(ids.map(getFile)).then(function (fs) {
        fs = fs.filter(Boolean);
        var files = fs.map(function (f) { return new File([b64ToBlob(f.b64)], f.name, { type: 'application/pdf' }); });
        if (o.method !== 'default' && navigator.canShare && files.length && navigator.canShare({ files: files })) {
          return navigator.share({ files: files, title: o.subject, text: o.body }).then(function () { return { method: 'share' }; },
            function (e) { if (e && e.name === 'AbortError') return { method: 'cancelled' }; return fallback(); });
        }
        return fallback();
        function fallback() {
        fs.forEach(function (f) { downloadBlob(b64ToBlob(f.b64), f.name); });
        var url = 'mailto:' + o.to.join(',') + '?subject=' + encodeURIComponent(o.subject) + '&body=' + encodeURIComponent(o.body);
        var a = document.createElement('a'); a.href = url; document.body.appendChild(a); a.click(); a.remove();
        return { method: 'default', files: fs.map(function (f) { return f.name; }) };
        }
      });
    }
  };
})();
