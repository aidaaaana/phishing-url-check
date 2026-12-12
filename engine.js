/* Движок сайта: те же 26 признаков, что в src/features.py, предсказание Random Forest
   и точные SHAP-значения (алгоритм TreeSHAP, как в библиотеке shap). Работает в браузере и в Node. */
(function (root) {
  'use strict';
  var KEYWORDS = ['login', 'verify', 'secure', 'account', 'update', 'bank', 'confirm',
    'signin', 'password', 'paypal', 'wallet', 'support', 'free', 'bonus'];
  var SHORTENERS = ['bit.ly', 'tinyurl.com', 'goo.gl', 't.co', 'ow.ly', 'is.gd', 'cutt.ly'];
  var IP_RE = /^\d{1,3}(\.\d{1,3}){3}$/;
  var SCHEME_CHARS = /^[A-Za-z0-9+\-.]+$/;
  var USES_PARAMS = ['', 'ftp', 'hdl', 'prospero', 'http', 'imap', 'https', 'shttp', 'rtsp', 'rtsps', 'rtspu', 'sip', 'sips', 'mms', 'sftp', 'tel'];
  var COLUMNS = ['url_length', 'hostname_length', 'path_length', 'query_length', 'num_dots', 'num_hyphens',
    'num_underscores', 'num_slashes', 'num_at', 'num_question', 'num_equals', 'num_ampersand', 'num_percent',
    'num_digits', 'digit_ratio', 'letter_ratio', 'num_subdomains', 'tld_length', 'has_ip_host', 'uses_https',
    'has_port', 'is_shortener', 'num_keywords', 'host_entropy', 'url_entropy', 'double_slash_in_path'];

  function cp(s) { return Array.from(s); }            // символы как в Python (кодовые точки)
  function plen(s) { return cp(s).length; }
  function count(s, ch) { return s.split(ch).length - 1; }
  function isDigit(c) { return /\p{Nd}/u.test(c); }
  function isAlpha(c) { return /\p{L}/u.test(c); }
  function pyLower(s) { return s.toLowerCase(); }
  function pyStrip(s) { return s.replace(/^[\s\u001c-\u001f\u0085]+|[\s\u001c-\u001f\u0085]+$/gu, ''); }

  /* ---------- urllib.parse.urlparse (Python 3.13), только нужные части ---------- */
  function ValueErr(m) { this.message = m; }
  function urlsplit(url) {
    url = url.replace(/^[\u0000- ]+/, '');
    url = url.replace(/[\t\r\n]/g, '');
    var scheme = '', netloc = '', query = '', fragment = '';
    var i = url.indexOf(':');
    if (i > 0 && /^[A-Za-z]/.test(url[0]) && SCHEME_CHARS.test(url.slice(0, i))) {
      scheme = url.slice(0, i).toLowerCase(); url = url.slice(i + 1);
    }
    if (url.slice(0, 2) === '//') {
      var delim = url.length;
      for (var k = 0; k < 3; k++) { var w = url.indexOf('/?#'[k], 2); if (w >= 0) delim = Math.min(delim, w); }
      netloc = url.slice(2, delim); url = url.slice(delim);
      var ob = netloc.indexOf('[') >= 0, cb = netloc.indexOf(']') >= 0;
      if ((ob && !cb) || (cb && !ob)) throw new ValueErr('Invalid IPv6 URL');
      if (ob && cb) checkBracketed(netloc);
    }
    var h = url.indexOf('#'); if (h >= 0) { fragment = url.slice(h + 1); url = url.slice(0, h); }
    var q = url.indexOf('?'); if (q >= 0) { query = url.slice(q + 1); url = url.slice(0, q); }
    checkNetloc(netloc);
    return { scheme: scheme, netloc: netloc, path: url, query: query, fragment: fragment };
  }
  function checkBracketed(netloc) {
    var hp = netloc.slice(netloc.lastIndexOf('@') + 1);
    var j = hp.indexOf('[');
    if (j < 0) return;
    if (j > 0) throw new ValueErr('Invalid IPv6 URL');
    var rest = hp.slice(1), e = rest.indexOf(']');
    var host = e >= 0 ? rest.slice(0, e) : rest, port = e >= 0 ? rest.slice(e + 1) : '';
    if (port && port[0] !== ':') throw new ValueErr('Invalid IPv6 URL');
    if (host[0] === 'v') {
      if (!/^v[a-fA-F0-9]+\..+$/.test(host)) throw new ValueErr('IPvFuture address is invalid');
    } else if (!isIPv6(host)) throw new ValueErr('not a valid IPv6 address');
  }
  function isIPv6(h) {
    var z = h.indexOf('%'); if (z >= 0) { if (z === h.length - 1) return false; h = h.slice(0, z); }
    if (!h || /[^0-9a-fA-F:.]/.test(h)) return false;
    var parts = h.split('::'); if (parts.length > 2) return false;
    function groups(s) { return s === '' ? [] : s.split(':'); }
    var gs = parts.length === 2 ? groups(parts[0]).concat(groups(parts[1])) : groups(parts[0]);
    var n = 0;
    for (var i = 0; i < gs.length; i++) {
      var g = gs[i];
      if (i === gs.length - 1 && g.indexOf('.') >= 0) {
        if (!/^\d{1,3}(\.\d{1,3}){3}$/.test(g) || g.split('.').some(function (o) { return +o > 255 || (o.length > 1 && o[0] === '0'); })) return false;
        n += 2;
      } else { if (!/^[0-9a-fA-F]{1,4}$/.test(g)) return false; n += 1; }
    }
    return parts.length === 2 ? n < 8 : n === 8;
  }
  function checkNetloc(netloc) {
    if (!netloc || /^[\x00-\x7f]*$/.test(netloc)) return;
    var n = netloc.replace(/@/g, '').replace(/:/g, '').replace(/#/g, '').replace(/\?/g, '');
    var n2 = n.normalize('NFKC');
    if (n === n2) return;
    for (var i = 0; i < 5; i++) if (n2.indexOf('/?#@:'[i]) >= 0) throw new ValueErr('invalid netloc');
  }
  function urlparse(url) {
    var s = urlsplit(url), path = s.path;
    if (USES_PARAMS.indexOf(s.scheme) >= 0 && path.indexOf(';') >= 0) {
      var i = path.indexOf('/') >= 0 ? path.indexOf(';', path.lastIndexOf('/')) : path.indexOf(';');
      if (i >= 0) path = path.slice(0, i);
    }
    s.path = path;
    return s;
  }
  function hostinfo(netloc) {
    var hi = netloc.slice(netloc.lastIndexOf('@') + 1), host, port;
    var j = hi.indexOf('[');
    if (j >= 0) {
      var br = hi.slice(j + 1), e = br.indexOf(']');
      host = e >= 0 ? br.slice(0, e) : br;
      var after = e >= 0 ? br.slice(e + 1) : '', c = after.indexOf(':');
      port = c >= 0 ? after.slice(c + 1) : '';
    } else {
      var c2 = hi.indexOf(':');
      host = c2 >= 0 ? hi.slice(0, c2) : hi; port = c2 >= 0 ? hi.slice(c2 + 1) : '';
    }
    return [host, port === '' ? null : port];
  }
  function hostname(p) {
    var h = hostinfo(p.netloc)[0];
    if (!h) return null;
    var k = h.indexOf('%');
    return k >= 0 ? pyLower(h.slice(0, k)) + h.slice(k) : pyLower(h);
  }
  function portInfo(p) {  // [ok, hasPort]
    var port = hostinfo(p.netloc)[1];
    if (port === null) return [true, false];
    if (!/^[0-9]+$/.test(port)) return [false, false];
    var v = parseInt(port, 10);
    if (!(v >= 0 && v <= 65535)) return [false, false];
    return [true, true];
  }

  /* ---------- features.py ---------- */
  function normalize(url) { url = pyStrip(url); if (url.indexOf('://') < 0) url = 'http://' + url; return url; }
  function safeParse(url) {
    var u = normalize(url);
    try { return [u, urlparse(u)]; } catch (e) {
      if (!(e instanceof ValueErr)) throw e;
      u = u.replace(/\[/g, '').replace(/\]/g, '');
      try { return [u, urlparse(u)]; } catch (e2) {
        if (!(e2 instanceof ValueErr)) throw e2;
        return ['http://invalid', urlparse('http://invalid')];
      }
    }
  }
  function entropy(s) {
    var chars = cp(s), n = chars.length; if (!n) return 0;
    var m = new Map();
    for (var i = 0; i < n; i++) m.set(chars[i], (m.get(chars[i]) || 0) + 1);
    var sum = 0; m.forEach(function (c) { sum += c / n * Math.log2(c / n); });
    return -sum;
  }
  function extract(url) {
    var r = safeParse(url), u = r[0], p = r[1];
    var host = pyLower(hostname(p) || '');
    var labels = host.split('.').filter(function (x) { return x; });
    var low = pyLower(u), chars = cp(u), L = chars.length, letters = 0, digits = 0;
    for (var i = 0; i < L; i++) { if (isAlpha(chars[i])) letters++; if (isDigit(chars[i])) digits++; }
    var pi = portInfo(p);
    var f = {
      url_length: L, hostname_length: plen(host), path_length: plen(p.path), query_length: plen(p.query),
      num_dots: count(u, '.'), num_hyphens: count(u, '-'), num_underscores: count(u, '_'), num_slashes: count(u, '/'),
      num_at: count(u, '@'), num_question: count(u, '?'), num_equals: count(u, '='), num_ampersand: count(u, '&'),
      num_percent: count(u, '%'), num_digits: digits, digit_ratio: digits / Math.max(L, 1), letter_ratio: letters / Math.max(L, 1),
      num_subdomains: Math.max(labels.length - 2, 0), tld_length: labels.length ? plen(labels[labels.length - 1]) : 0,
      has_ip_host: IP_RE.test(host) ? 1 : 0, uses_https: p.scheme === 'https' ? 1 : 0,
      has_port: pi[0] && pi[1] ? 1 : 0, is_shortener: SHORTENERS.indexOf(host) >= 0 ? 1 : 0,
      num_keywords: KEYWORDS.filter(function (k) { return low.indexOf(k) >= 0; }).length,
      host_entropy: entropy(host), url_entropy: entropy(u), double_slash_in_path: p.path.indexOf('//') >= 0 ? 1 : 0
    };
    return f;
  }

  /* ---------- core.prepare: как при обучении ---------- */
  function refang(raw) {
    var s = pyStrip(raw);
    s = s.replace(/^[<>"'`]+|[<>"'`]+$/g, '');
    s = pyStrip(s);
    s = s.replace(/^hxxp/i, 'http');
    s = s.split('[.]').join('.').split('(.)').join('.').split('[dot]').join('.').split('[:]').join(':');
    return s;
  }
  function prepare(raw) { return refang(raw).replace(/^\s*https?:\/\//i, ''); }
  function parts(modelInput) {
    var r = safeParse(modelInput), u = r[0], p = r[1];
    var host = pyLower(hostname(p) || ''), labels = host.split('.').filter(function (x) { return x; });
    var isIp = IP_RE.test(host), low = pyLower(u), pi = portInfo(p);
    return {
      host: host, domain: isIp ? host : (labels.length >= 2 ? labels.slice(-2).join('.') : host),
      subdomains: isIp ? '' : labels.slice(0, -2).join('.'), path: p.path, query: p.query,
      keywords: KEYWORDS.filter(function (k) { return low.indexOf(k) >= 0; }),
      digitsInHost: cp(host).filter(isDigit).length, ipHost: isIp, shortener: SHORTENERS.indexOf(host) >= 0,
      at: u.indexOf('@') >= 0, port: pi[0] && pi[1] ? hostinfo(p.netloc)[1] : null, hyphensInHost: count(host, '-')
    };
  }

  /* ---------- лес ---------- */
  function Forest(buf, base) {
    var dv = new DataView(buf);
    this.T = dv.getUint32(0, true); this.N = dv.getUint32(4, true);
    var o = 8;
    this.off = new Uint32Array(buf.slice(o, o + 4 * (this.T + 1))); o += 4 * (this.T + 1);
    this.tv = new Float32Array(buf.slice(o, o + 4 * this.N)); o += 4 * this.N;
    this.cov = new Float32Array(buf.slice(o, o + 4 * this.N)); o += 4 * this.N;
    this.right = new Uint32Array(buf.slice(o, o + 4 * this.N)); o += 4 * this.N;
    this.feat = new Uint8Array(buf.slice(o, o + this.N));
    this.base = base;
    var md = 64; // глубина ≤ 40
    this.pf = new Int32Array((md + 2) * (md + 3) / 2);
    this.pz = new Float64Array(this.pf.length); this.po = new Float64Array(this.pf.length); this.pw = new Float64Array(this.pf.length);
  }
  function vec(f) { var x = new Float32Array(26); for (var i = 0; i < 26; i++) x[i] = f[COLUMNS[i]]; return x; }
  Forest.prototype.predict = function (x) {
    var s = 0, feat = this.feat, tv = this.tv, right = this.right;
    for (var t = 0; t < this.T; t++) {
      var n = this.off[t];
      while (feat[n] !== 255) n = x[feat[n]] <= tv[n] ? n + 1 : n + right[n];
      s += tv[n];
    }
    return s / this.T;
  };
  /* TreeSHAP (Lundberg et al.), перенос tree_shap_recursive из shap */
  Forest.prototype.shap = function (x) {
    var phi = new Float64Array(26), self = this;
    var feat = this.feat, tv = this.tv, cov = this.cov, right = this.right;
    var PF = this.pf, PZ = this.pz, PO = this.po, PW = this.pw;
    function extend(s, d, z, o, fi) {
      PF[s + d] = fi; PZ[s + d] = z; PO[s + d] = o; PW[s + d] = d === 0 ? 1 : 0;
      for (var i = d - 1; i >= 0; i--) {
        PW[s + i + 1] += o * PW[s + i] * (i + 1) / (d + 1);
        PW[s + i] = z * PW[s + i] * (d - i) / (d + 1);
      }
    }
    function unwind(s, d, pi) {
      var o = PO[s + pi], z = PZ[s + pi], next = PW[s + d];
      for (var i = d - 1; i >= 0; i--) {
        if (o !== 0) {
          var tmp = PW[s + i];
          PW[s + i] = next * (d + 1) / ((i + 1) * o);
          next = tmp - PW[s + i] * z * (d - i) / (d + 1);
        } else PW[s + i] = (PW[s + i] * (d + 1)) / (z * (d - i));
      }
      for (var j = pi; j < d; j++) { PF[s + j] = PF[s + j + 1]; PZ[s + j] = PZ[s + j + 1]; PO[s + j] = PO[s + j + 1]; }
    }
    function unwoundSum(s, d, pi) {
      var o = PO[s + pi], z = PZ[s + pi], next = PW[s + d], total = 0;
      for (var i = d - 1; i >= 0; i--) {
        if (o !== 0) {
          var tmp = next * (d + 1) / ((i + 1) * o);
          total += tmp;
          next = PW[s + i] - tmp * z * ((d - i) / (d + 1));
        } else if (z !== 0) total += (PW[s + i] / z) / ((d - i) / (d + 1));
      }
      return total;
    }
    function rec(node, d, ps, pz, po, pfi, scale) {
      var s = ps + d + 1;
      for (var k = 0; k <= d; k++) { PF[s + k] = PF[ps + k]; PZ[s + k] = PZ[ps + k]; PO[s + k] = PO[ps + k]; PW[s + k] = PW[ps + k]; }
      extend(s, d, pz, po, pfi);
      var f = feat[node];
      if (f === 255) {
        for (var i = 1; i <= d; i++) {
          var w = unwoundSum(s, d, i);
          phi[PF[s + i]] += w * (PO[s + i] - PZ[s + i]) * tv[node] * scale;
        }
        return;
      }
      var l = node + 1, r = node + right[node];
      var hot = x[f] <= tv[node] ? l : r, cold = hot === l ? r : l;
      var wn = cov[node], iz = 1, io = 1, pi = 0;
      for (; pi <= d; pi++) if (PF[s + pi] === f) break;
      if (pi !== d + 1) { iz = PZ[s + pi]; io = PO[s + pi]; unwind(s, d, pi); d -= 1; }
      rec(hot, d + 1, s, cov[hot] / wn * iz, io, f, scale);
      rec(cold, d + 1, s, cov[cold] / wn * iz, 0, f, scale);
    }
    var sc = 1 / this.T;
    for (var t = 0; t < this.T; t++) rec(this.off[t], 0, 0, 1, 1, -1, sc);
    return phi;
  };

  var api = { COLUMNS: COLUMNS, KEYWORDS: KEYWORDS, extract: extract, prepare: prepare, refang: refang, parts: parts,
    vec: vec, Forest: Forest, safeParse: safeParse };
  if (typeof module !== 'undefined' && module.exports) module.exports = api; else root.PhishEngine = api;
})(typeof self !== 'undefined' ? self : this);
