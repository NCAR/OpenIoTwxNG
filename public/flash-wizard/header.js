// The wordmark types itself away on hover and spells a short phrase, then types the name back on leave.
// Same behaviour as the main site's header (src/components/site-header.tsx).
(function () {
  var link = document.querySelector('a.site-logo');
  var label = link && link.querySelector('.site-logo-text');
  if (!link || !label) return;
  var IDLE = 'openiotwx/';
  // A different short phrase about the work each time the name is hovered.
  var PHRASES = ['plan-it-out', 'sense-local'];
  var HOVER = PHRASES[0];
  var count = 0;
  var reduced = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  var text = IDLE;
  var want = IDLE;
  var timer = null;

  link.setAttribute('aria-label', 'OpenIoTwx home');
  label.setAttribute('aria-hidden', 'true');

  function render() {
    label.textContent = '';
    for (var i = 0; i < text.length; i++) {
      var ch = text.charAt(i);
      if (ch === '/') {
        var em = document.createElement('em');
        em.textContent = '/';
        label.appendChild(em);
      } else {
        label.appendChild(document.createTextNode(ch));
      }
    }
    if (want === HOVER || text !== want) {
      var caret = document.createElement('span');
      caret.className = 'type-caret';
      label.appendChild(caret);
    }
  }

  function tick() {
    timer = null;
    if (text === want) return render();
    var typing = want.indexOf(text) === 0;
    text = typing ? want.slice(0, text.length + 1) : text.slice(0, -1);
    render();
    timer = setTimeout(tick, typing ? 55 : 28);
  }

  function go(next) {
    want = next;
    if (reduced) { text = next; render(); return; }
    if (!timer) timer = setTimeout(tick, 0);
  }

  // A page that loads with the pointer already on the logo makes the browser report a hover.
  // Only react once the pointer has really moved, so it never starts on its own.
  var moved = false;
  window.addEventListener('pointermove', function () { moved = true; }, { passive: true });
  var hovering = false;
  function start() { hovering = true; link.classList.add('is-morph'); HOVER = PHRASES[count++ % PHRASES.length]; go(HOVER); }
  function stop() { hovering = false; link.classList.remove('is-morph'); go(IDLE); }
  function maybe() { if (moved && !hovering) start(); }
  link.addEventListener('mouseenter', maybe);
  link.addEventListener('mousemove', maybe);
  link.addEventListener('mouseleave', stop);
  // Keyboard focus only: a mouse click also focuses the link, and that must not replay it.
  link.addEventListener('focus', function () { if (link.matches(':focus-visible')) start(); });
  link.addEventListener('blur', stop);
})();

// Dark mode: a small hidden lever left of the logo (it fades in while the pointer is on the logo or the lever), and a row in the phone menu.
// The choice is the same one the main site uses (iotwx_theme in this browser).
(function () {
  var link = document.querySelector('a.site-logo');
  if (!link || !link.parentNode) return;
  var root = document.documentElement;
  var SUN = '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4"/></svg>';
  var MOON = '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M21 12.8A9 9 0 1 1 11.2 3a7 7 0 0 0 9.8 9.8z"/></svg>';

  var group = document.createElement('div');
  group.className = 'logo-group';
  link.parentNode.insertBefore(group, link);
  group.appendChild(link);
  var zone = document.createElement('div');
  zone.className = 'theme-zone';
  zone.setAttribute('data-testid', 'theme-zone');
  var lever = document.createElement('button');
  lever.type = 'button';
  lever.className = 'theme-lever';
  lever.setAttribute('role', 'switch');
  lever.setAttribute('aria-label', 'Dark mode');
  lever.innerHTML = '<span class="lever-track"></span><span class="lever-knob"></span>';
  zone.appendChild(lever);
  group.appendChild(zone);

  var row = document.createElement('button');
  row.type = 'button';
  row.className = 'theme-row';
  row.setAttribute('role', 'switch');
  row.setAttribute('aria-label', 'Dark mode');
  row.innerHTML = '<span class="row-icon"></span><span class="row-text"><span>Dark mode</span><small></small></span><span class="row-switch" aria-hidden="true"><span class="row-knob"></span></span>';
  var nav = document.getElementById('siteNav');
  var acct = document.getElementById('acct');
  if (nav) nav.insertBefore(row, acct || null);

  function dark() { return root.getAttribute('data-theme') === 'dark'; }
  function sync() {
    var d = dark();
    lever.setAttribute('aria-checked', String(d));
    row.setAttribute('aria-checked', String(d));
    row.querySelector('.row-icon').innerHTML = d ? MOON : SUN;
    row.querySelector('.row-knob').innerHTML = d ? MOON : SUN;
    row.querySelector('small').textContent = d ? 'On: very dark blue' : 'Off: white pages';
  }
  function toggle() {
    var next = !dark();
    root.classList.add('theme-fade');
    root.setAttribute('data-theme', next ? 'dark' : 'light');
    try { localStorage.setItem('iotwx_theme', next ? 'dark' : 'light'); } catch (e) {}
    sync();
    setTimeout(function () { root.classList.remove('theme-fade'); }, 450);
  }
  lever.addEventListener('click', toggle);
  row.addEventListener('click', toggle);
  window.addEventListener('storage', function (e) {
    if (e.key !== 'iotwx_theme') return;
    root.setAttribute('data-theme', e.newValue === 'dark' ? 'dark' : 'light');
    sync();
  });
  sync();

  // Shown at once; hidden only after a short wait, so the fade-in has finished and the fade-out is always the full, slow one.
  var timer = null;
  function on() { clearTimeout(timer); lever.classList.add('shown'); }
  function off() { clearTimeout(timer); timer = setTimeout(function () { lever.classList.remove('shown'); }, 350); }
  group.addEventListener('pointerenter', on);
  group.addEventListener('pointerleave', off);
  group.addEventListener('focusin', function (e) { if (e.target.matches && e.target.matches(':focus-visible')) on(); });
  group.addEventListener('focusout', off);
  if (group.matches(':hover')) on();
})();
