// The chat, in the flasher.
//
// The flasher is a plain page of its own, so it cannot hold the site's chat. This puts the chat window (the site's /chat-embed page) in a frame in the
// corner. The conversation is kept in the browser tab, so it is the same one as on the rest of the site, it stays open where it was left, and what the
// chat does here (take you to a page) moves the whole page. The frame is only as big as the chat is: a round button, the open window, or full screen,
// so the rest of the flasher stays clickable.
(function () {
  if (window.parent !== window) return; // already inside a frame: do not nest another chat
  var frame = document.createElement('iframe');
  frame.id = 'iotwx-chat';
  frame.src = '/chat-embed';
  frame.title = 'Chat to plan your station';
  frame.setAttribute('allowtransparency', 'true');
  var state = { open: false, expanded: false };

  function size() {
    var s = frame.style;
    if (state.open && state.expanded) {
      s.width = '100vw'; s.height = '100vh';
    } else if (state.open) {
      s.width = Math.min(560, window.innerWidth) + 'px';
      s.height = Math.min(720, window.innerHeight) + 'px';
    } else {
      s.width = '84px'; s.height = '84px';
    }
  }

  frame.style.cssText = 'position:fixed;right:0;bottom:0;border:0;background:transparent;z-index:60;color-scheme:normal;';
  size();
  window.addEventListener('message', function (e) {
    if (e.origin !== window.location.origin || e.source !== frame.contentWindow || !e.data || e.data.type !== 'iotwx-chat') return;
    state.open = Boolean(e.data.open);
    state.expanded = Boolean(e.data.expanded);
    size();
  });
  window.addEventListener('resize', size);

  var style = document.createElement('style');
  style.textContent = '@media print { #iotwx-chat { display: none !important; } }';
  document.head.appendChild(style);
  document.body.appendChild(frame);
})();
