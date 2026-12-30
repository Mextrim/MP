// Keep secondary sections reachable without crowding the Android navigation bar.
(() => {
  const overlay = document.getElementById('mobileNavOverlay');
  const trigger = document.getElementById('mobileMoreButton');
  if (!overlay || !trigger) return;
  const secondary = new Set(['charts', 'local', 'yandex', 'settings']);
  const items = [...overlay.querySelectorAll('[data-mobile-tab]')];
  if (items.some(item => item.dataset.mobileTab === 'obs')) secondary.add('obs');
  function close(restoreFocus = true) {
    overlay.hidden = true;
    trigger.setAttribute('aria-expanded', 'false');
    if (restoreFocus) trigger.focus();
  }
  window.updateMobileNavigation = tab => {
    trigger.classList.toggle('active', secondary.has(tab));
    items.forEach(item => {
      if (item.dataset.mobileTab === tab) item.setAttribute('aria-current', 'page');
      else item.removeAttribute('aria-current');
    });
  };
  trigger.addEventListener('click', () => {
    overlay.hidden = false;
    trigger.setAttribute('aria-expanded', 'true');
    (items.find(item => item.getAttribute('aria-current') === 'page') || items[0]).focus();
  });
  overlay.querySelector('.mobile-nav-backdrop').addEventListener('click', () => close());
  document.getElementById('mobileNavClose').addEventListener('click', () => close());
  items.forEach(item => item.addEventListener('click', () => {
    close(false);
    switchTab(item.dataset.mobileTab);
  }));
  overlay.addEventListener('keydown', event => {
    if (event.key === 'Escape') { event.preventDefault(); close(); }
    if (event.key === 'Tab') {
      const focusable = [document.getElementById('mobileNavClose'), ...items];
      const index = focusable.indexOf(document.activeElement);
      if (event.shiftKey && index <= 0) { event.preventDefault(); focusable[focusable.length - 1].focus(); }
      else if (!event.shiftKey && index === focusable.length - 1) { event.preventDefault(); focusable[0].focus(); }
    }
  });
  const desktop = window.matchMedia('(min-width: 769px)');
  if (desktop.addEventListener) desktop.addEventListener('change', event => {
    if (event.matches && !overlay.hidden) close(false);
  });
  updateMobileNavigation(typeof lastActiveTab === 'string' ? lastActiveTab : 'home');
})();
