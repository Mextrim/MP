(() => {
  const storageKey = 'mp_winter_appearance';
  const modes = ['auto', 'on', 'off'];
  function isWinterSeason(date) {
    const month = date.getMonth(), day = date.getDate();
    return (month === 11 && day >= 15) || (month === 0 && day <= 15);
  }
  function winterEnabled(mode, date) {
    return mode === 'on' || (mode !== 'off' && isWinterSeason(date));
  }
  if (typeof module !== 'undefined' && module.exports) {
    module.exports = { isWinterSeason, winterEnabled };
    return;
  }
  let mode = 'auto';
  try {
    const saved = localStorage.getItem(storageKey);
    if (modes.includes(saved)) mode = saved;
  } catch (_) {}

  const header = document.querySelector('.titlebar, .topbar');
  if (header) {
    header.classList.add('winter-host');
    const garland = document.createElement('span');
    garland.className = 'winter-garland';
    garland.setAttribute('aria-hidden', 'true');
    garland.innerHTML = '<svg class="winter-wire" viewBox="0 0 600 10" preserveAspectRatio="none"><path d="M0 1 Q50 8 100 2 T200 2 T300 2 T400 2 T500 2 T600 2" fill="none" stroke="#90b3c9" stroke-opacity=".65" stroke-width="1"/></svg><span class="winter-bulbs"></span>';
    const bulbs = garland.querySelector('.winter-bulbs');
    const colors = ['#89e9df', '#ffcf83', '#c5a5ff', '#ff91ad', '#91c5ff'];
    for (let i = 0; i < 16; i++) {
      const bulb = document.createElement('i');
      bulb.className = 'winter-bulb';
      bulb.style.setProperty('--bulb', colors[i % colors.length]);
      bulbs.append(bulb);
    }
    header.prepend(garland);
  }

  const home = document.querySelector('#view-home, #radioView');
  if (home) {
    const banner = document.createElement('section');
    banner.className = 'winter-banner';
    banner.setAttribute('aria-label', 'Новогоднее оформление');
    banner.innerHTML = '<div class="winter-banner-copy"><span class="winter-kicker"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"><path d="M12 2v20M3 7l18 10M3 17 21 7"/></svg> Зимняя сцена</span><h2>С Новым годом!</h2><p>Пусть музыка задаёт праздничное настроение.</p></div><img class="winter-art" src="winter-stage.svg" alt="" aria-hidden="true">';
    home.prepend(banner);
  }

  const settings = document.querySelector('#themesGrid, .theme-options');
  let select;
  if (settings) {
    const control = document.createElement('label');
    control.className = 'winter-control';
    control.innerHTML = '<span><strong>Новогоднее оформление</strong><small>Огни и зимняя сцена</small></span><select aria-label="Новогоднее оформление"><option value="auto">Авто</option><option value="on">Вкл.</option><option value="off">Выкл.</option></select>';
    if (settings.id === 'themesGrid') settings.after(control);
    else settings.after(control);
    select = control.querySelector('select');
    select.value = mode;
    select.addEventListener('change', () => {
      mode = modes.includes(select.value) ? select.value : 'auto';
      try { localStorage.setItem(storageKey, mode); } catch (_) {}
      refresh();
    });
  }
  function refresh() {
    document.documentElement.dataset.winter = winterEnabled(mode, new Date()) ? 'on' : 'off';
  }
  refresh();
  document.addEventListener('visibilitychange', refresh);
  // Re-evaluate the local calendar while the player stays open overnight.
  setInterval(refresh, 60 * 60 * 1000);
})();
