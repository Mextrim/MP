// The web app is updated by its service worker after GitHub Pages deployment.
(() => {
  if (!('serviceWorker' in navigator) || location.protocol !== 'https:') return;
  const section = document.createElement('section');
  section.className = 'view';
  section.id = 'webUpdateSection';
  section.innerHTML = '<div class="section-heading"><div><span class="eyebrow">ПРИЛОЖЕНИЕ</span><h2>Обновления</h2></div></div>' +
    '<p id="webUpdateStatus" role="status">Проверяем обновления…</p>' +
    '<label><input id="webAutoUpdate" type="checkbox"> Автоматически применять обновления</label>' +
    '<p><button class="install-button" id="webCheckUpdate">Проверить обновления</button> ' +
    '<button class="install-button hidden" id="webApplyUpdate">Перезапустить</button></p>';
  const footer = document.querySelector('.footer-note');
  if (!footer) return;
  footer.before(section);
  section.classList.remove('view');
  const status = section.querySelector('#webUpdateStatus');
  const auto = section.querySelector('#webAutoUpdate');
  const check = section.querySelector('#webCheckUpdate');
  const apply = section.querySelector('#webApplyUpdate');
  const audio = document.getElementById('audioPlayer');
  let enabled = true, ready = false, timer = null, registration, applying = false;
  let hadController = !!navigator.serviceWorker.controller, activatedElsewhere = false;
  try { enabled = localStorage.getItem('mp_web_auto_update') !== 'false'; } catch (_) {}
  auto.checked = enabled;
  function schedule() {
    clearTimeout(timer);
    if (!ready || !enabled) return;
    timer = setTimeout(() => {
      if (document.hidden || (audio && !audio.paused)) { schedule(); return; }
      applyUpdate();
    }, 30000);
  }
  function onReady() {
    ready = true;
    globalThis.MPUpdateLog?.webReady();
    status.textContent = 'Обновление загружено. Перезапуск после остановки музыки.';
    apply.classList.remove('hidden');
    schedule();
  }
  function applyUpdate() {
    if (applying) return;
    if (audio && !audio.paused) { schedule(); return; }
    if (activatedElsewhere) { location.reload(); return; }
    if (!registration || !registration.waiting) return;
    applying = true;
    registration.waiting.postMessage({ type: 'APPLY_UPDATE' });
  }
  auto.addEventListener('change', () => {
    enabled = auto.checked;
    try { localStorage.setItem('mp_web_auto_update', String(enabled)); } catch (_) {}
    schedule();
  });
  apply.addEventListener('click', () => {
    if (audio && !audio.paused) { status.textContent = 'Остановите музыку перед перезапуском.'; return; }
    applyUpdate();
  });
  navigator.serviceWorker.addEventListener('controllerchange', () => {
    if (applying) location.reload();
    else if (hadController) {
      activatedElsewhere = true;
      onReady();
    }
    hadController = true;
  });
  function observe(reg) {
    if (reg.waiting && navigator.serviceWorker.controller) onReady();
    if (reg.installing) {
      const worker = reg.installing;
      worker.addEventListener('statechange', () => {
        if (worker.state === 'installed' && navigator.serviceWorker.controller) onReady();
      });
    }
  }
  async function checkUpdates(manual) {
    if (!registration || check.disabled) return;
    check.disabled = true;
    if (manual) status.textContent = 'Проверяем обновления…';
    try {
      await registration.update();
      observe(registration);
      if (!ready && !registration.installing) status.textContent = 'Установлена актуальная версия.';
    } catch (_) {
      if (!ready) status.textContent = 'Не удалось проверить обновления. Проверьте интернет.';
    } finally { check.disabled = false; }
  }
  check.addEventListener('click', () => checkUpdates(true));
  navigator.serviceWorker.register('./sw.js', { scope: './', updateViaCache: 'none' }).then(reg => {
    registration = reg;
    reg.addEventListener('updatefound', () => observe(reg));
    observe(reg);
    return checkUpdates(false);
  }).catch(() => { status.textContent = 'Обновления временно недоступны.'; });
  document.addEventListener('visibilitychange', () => { if (!document.hidden) checkUpdates(false); });
  setInterval(() => { if (!document.hidden) checkUpdates(false); }, 6 * 60 * 60 * 1000);
})();
