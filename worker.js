/* Фоновый поток: загружает лес и считает вероятности и SHAP, чтобы страница не подвисала. */
importScripts('engine.js');
var E = self.PhishEngine, forest = null;

async function load() {
  var meta = await (await fetch('meta.json')).json();
  if (typeof DecompressionStream === 'undefined') throw new Error('браузер устарел: нужен Chrome 80+, Safari 16.4+ или Firefox 113+');
  // модель: gzip, закодированный в base64 (так сайт может хранить двоичный файл)
  var r = await fetch('model.gz.b64.txt');
  if (!r.ok) throw new Error('model ' + r.status);
  var total = 5096460, got = 0, reader = r.body.getReader(), parts = [];
  for (;;) {
    var x = await reader.read(); if (x.done) break;
    parts.push(x.value); got += x.value.length; postMessage({ type: 'progress', got: got, total: total });
  }
  var b64 = new TextDecoder().decode(await new Blob(parts).arrayBuffer());
  var bin = atob(b64.trim()), gz = new Uint8Array(bin.length);
  for (var i = 0; i < bin.length; i++) gz[i] = bin.charCodeAt(i);
  var buf = await new Response(new Blob([gz]).stream().pipeThrough(new DecompressionStream('gzip'))).arrayBuffer();
  forest = new E.Forest(buf, meta.base);
  postMessage({ type: 'ready', trees: forest.T, nodes: forest.N });
}

onmessage = function (ev) {
  var m = ev.data;
  if (!forest) { postMessage({ type: 'error', id: m.id, message: 'model not loaded' }); return; }
  try {
    if (m.type === 'check') {
      var t0 = performance.now();
      var x = E.vec(E.extract(E.prepare(m.url)));
      var p = forest.predict(x);
      var t1 = performance.now();
      postMessage({ type: 'prob', id: m.id, p: p, ms: t1 - t0 });
      var s = forest.shap(x);
      postMessage({ type: 'shap', id: m.id, shap: Array.from(s), ms: performance.now() - t0 });
    } else if (m.type === 'batch') {
      var out = new Float64Array(m.urls.length);
      for (var i = 0; i < m.urls.length; i++) {
        out[i] = forest.predict(E.vec(E.extract(E.prepare(m.urls[i]))));
        if (i % 200 === 199) postMessage({ type: 'batchProgress', id: m.id, done: i + 1 });
      }
      postMessage({ type: 'batch', id: m.id, p: Array.from(out) });
    } else if (m.type === 'explainOne') {
      var x2 = E.vec(E.extract(E.prepare(m.url)));
      postMessage({ type: 'explainOne', id: m.id, shap: Array.from(forest.shap(x2)) });
    }
  } catch (e) { postMessage({ type: 'error', id: m.id, message: String(e && e.message || e) }); }
};

load().catch(function (e) { postMessage({ type: 'loadError', message: String(e && e.message || e) }); });
