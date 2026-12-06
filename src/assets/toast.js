// A toast: a short message near the top of the screen that fades out on its own ("Flag logged",
// "Outing deleted"). GillbertToast.show(text) shows one now; GillbertToast.flash(text) shows it on
// the next page this tab opens (for a save that moves you to another page). Its styles live here
// so any page can load just this file.
(function () {
  const NEXT_KEY = 'gillbert_toast_next';
  const SHOW_MS = 2800;
  let box = null;
  let timer = null;

  function ensure() {
    if (box) return box;
    const style = document.createElement('style');
    style.textContent = `
      .gb-toast {
        background: rgba(20, 32, 46, 0.94);
        border-radius: 24px;
        box-shadow: 0 4px 20px rgba(0, 0, 0, 0.25);
        color: #fff;
        font-family: inherit;
        font-size: 15px;
        font-weight: 700;
        left: 0;
        margin: 0 auto;
        max-width: calc(100vw - 32px);
        opacity: 0;
        padding: 12px 20px;
        pointer-events: none;
        position: fixed;
        right: 0;
        text-align: center;
        top: calc(64px + env(safe-area-inset-top));
        transform: translateY(-8px);
        width: max-content;
        transition: opacity 0.2s, transform 0.2s;
        z-index: 2000;
      }
      .gb-toast.on { opacity: 1; transform: none; }
      .gb-toast img { height: 1.15em; vertical-align: -0.22em; width: 1.15em; }
      @media (prefers-reduced-motion: reduce) { .gb-toast { transition: none; } }`;
    document.head.appendChild(style);
    box = document.createElement('div');
    box.id = 'gbToast';
    box.className = 'gb-toast';
    box.setAttribute('role', 'status');
    box.setAttribute('aria-live', 'polite');
    document.body.appendChild(box);
    return box;
  }

  // text is plain text; iconHtml (optional) is trusted markup from the page, like the flag icon
  function show(text, iconHtml = '') {
    const b = ensure();
    b.textContent = text;
    if (iconHtml) b.insertAdjacentHTML('afterbegin', iconHtml + ' ');
    b.classList.add('on');
    clearTimeout(timer);
    timer = setTimeout(() => b.classList.remove('on'), SHOW_MS);
  }

  function flash(text) {
    try { sessionStorage.setItem(NEXT_KEY, text); } catch { /* no storage: skip it */ }
  }

  function showFlashed() {
    let text = null;
    try {
      text = sessionStorage.getItem(NEXT_KEY);
      sessionStorage.removeItem(NEXT_KEY);
    } catch { /* no storage */ }
    if (text) show(text);
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', showFlashed);
  else showFlashed();

  window.GillbertToast = { show, flash };
})();
