(() => {
  const tabs = [...document.querySelectorAll('.sidebar .nav-item')];
  const overlay = document.getElementById('mobileNavOverlay');
  const trigger = document.getElementById('mobileMoreButton');
  const items = overlay ? [...overlay.querySelectorAll('[data-mobile-tab]')] : [];
  function close(restoreFocus = true) {
    if (!overlay || !trigger) return;
    overlay.hidden = true;
    trigger.setAttribute('aria-expanded', 'false');
    if (restoreFocus) trigger.focus();
  }
  window.updateMobileNavigation = tab => {
    for (const button of tabs) {
      if (button.id === 'tab-' + tab) button.setAttribute('aria-current', 'page');
      else button.removeAttribute('aria-current');
    }
    for (const item of items) {
      if (item.dataset.mobileTab === tab) item.setAttribute('aria-current', 'page');
      else item.removeAttribute('aria-current');
    }
    if (trigger) trigger.classList.toggle('active', items.some(item => item.dataset.mobileTab === tab));
  };
  if (overlay && trigger && items.length) {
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
  }
  window.updateMobileNavigation(typeof lastActiveTab === 'string' ? lastActiveTab : 'home');
})();
