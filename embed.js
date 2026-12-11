/* TrueScale seller button. Add to a page:
 *   <script src="https://YOUR-TRUESCALE-ADDRESS/embed.js" defer></script>
 *   <a data-truescale="7.87x4.53x2.36in" data-truescale-name="Cable bag"></a>
 * Empty links get a "See real size" label. Nothing is tracked; the link opens TrueScale with the size. */
(function () {
  var me = document.currentScript;
  var base = me && me.src ? me.src.replace(/embed\.js(\?.*)?$/, '') : 'https://ashiestmillion.github.io/truescale/';
  function up() {
    var els = document.querySelectorAll('[data-truescale]:not([data-truescale-done])');
    for (var i = 0; i < els.length; i++) {
      var e = els[i];
      var d = String(e.getAttribute('data-truescale') || '').slice(0, 200);
      var n = String(e.getAttribute('data-truescale-name') || '').slice(0, 80);
      if (!d) continue;
      var href = base + '?d=' + encodeURIComponent(d) + (n ? '&n=' + encodeURIComponent(n) : '');
      var a = e;
      if (e.tagName !== 'A') { a = document.createElement('a'); e.appendChild(a); }
      a.href = href; a.target = '_blank'; a.rel = 'noopener';
      if (!a.textContent.trim()) {
        a.textContent = 'See real size';
        a.style.cssText = 'display:inline-flex;align-items:center;gap:6px;padding:8px 14px;border-radius:10px;background:#2563eb;color:#fff;font:600 14px system-ui,sans-serif;text-decoration:none';
      }
      e.setAttribute('data-truescale-done', '');
    }
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', up); else up();
})();
