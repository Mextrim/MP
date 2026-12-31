// Android updates are verified and installed by the native bridge.
(() => {
  let pending = null, sequence = 0, checking = false, timer = null, retry = null, attempted = '';
  let enabled = safeStorage.get('mp_auto_updates') !== 'false';
  const card = document.getElementById('updateSettingsCard');
  if (card) {
    const label = document.createElement('label');
    const checkbox = document.createElement('input');
    checkbox.type = 'checkbox';
    checkbox.checked = enabled;
    label.append(checkbox, ' Автоматически устанавливать обновления');
    card.append(label);
    checkbox.onchange = () => {
      enabled = checkbox.checked;
      safeStorage.set('mp_auto_updates', String(enabled));
      clearInterval(timer);
      timer = null;
      if (enabled) { attempted = ''; check(false); }
    };
  }
  window.onAndroidGithubCheck = (id, payload) => {
    if (!pending || pending.id !== id) return;
    const p = pending;
    pending = null;
    clearTimeout(p.timer);
    try { p.resolve(JSON.parse(payload)); } catch (e) { p.reject(e); }
  };
  function request() {
    return new Promise((resolve, reject) => {
      const id = String(++sequence);
      const timeout = setTimeout(() => { pending = null; reject(Error('timeout')); }, 55000);
      pending = { id, resolve, reject, timer: timeout };
      try { window.MexAndroid.checkGithubUpdates(id); }
      catch (e) { clearTimeout(timeout); pending = null; reject(e); }
    });
  }
  function status(message) {
    const el = document.getElementById('updateStatusText');
    if (el) el.textContent = message;
  }
  function retryLater() {
    clearTimeout(retry);
    retry = setTimeout(() => { if (!document.hidden) check(false); }, 5 * 60 * 1000);
  }
  function skipped() {
    return latestUpdateInfo && safeStorage.get('mp_skipped_update') === latestUpdateInfo.latest_version;
  }
  function schedule() {
    if (!enabled || !latestUpdateInfo || skipped() || attempted === latestUpdateInfo.latest_version || timer) return;
    let seconds = 30;
    timer = setInterval(() => {
      if (!enabled) { clearInterval(timer); timer = null; return; }
      if (document.hidden || isPlaying || (audio && !audio.paused)) { seconds = 30; return; }
      status('Автоустановка через ' + seconds + ' с.');
      if (--seconds <= 0) {
        clearInterval(timer); timer = null;
        attempted = latestUpdateInfo.latest_version;
        installAppUpdate();
      }
    }, 1000);
  }
  window.onAndroidUpdateStatus = message => {
    status(message);
    if (message === 'Обновление готово к установке.') schedule();
    if (message.startsWith('Не удалось подготовить обновление')) retryLater();
  };
  const check = window.checkForAppUpdates = async (manual = false) => {
    if (checking || !window.MexAndroid || !window.MexAndroid.checkGithubUpdates) return;
    checking = true;
    const button = document.getElementById('btnCheckUpdates');
    if (button) button.disabled = true;
    try {
      if (manual) status('Проверяем обновления…');
      const data = await request();
      if (!data.ok) throw Error(data.error);
      clearTimeout(retry);
      latestUpdateInfo = data;
      const badge = document.getElementById('appVersionBadge');
      if (badge) badge.textContent = 'v' + data.current_version;
      const install = document.getElementById('btnInstallUpdate');
      if (install) install.style.display = data.has_update ? 'inline-flex' : 'none';
      const banner = document.getElementById('updateBanner');
      if (banner) banner.style.display = data.has_update ? 'flex' : 'none';
      const title = document.getElementById('updateBannerTitle');
      if (title && data.has_update) title.textContent = 'Доступно обновление v' + data.latest_version;
      status(data.has_update ? 'Доступна версия ' + data.latest_version : 'Установлена последняя версия.');
      if (data.has_update && enabled && !skipped() && attempted !== data.latest_version) window.MexAndroid.prepareGithubUpdate();
    } catch (_) { status('Не удалось проверить обновления. Проверим позже.'); retryLater(); }
    finally { checking = false; if (button) button.disabled = false; }
  };
  window.installAppUpdate = () => {
    if (latestUpdateInfo && latestUpdateInfo.download_url)
      window.MexAndroid.installGithubUpdate(latestUpdateInfo.download_url);
    else check(true);
  };
  window.dismissUpdateBanner = () => {
    if (latestUpdateInfo) safeStorage.set('mp_skipped_update', latestUpdateInfo.latest_version);
    clearInterval(timer); timer = null;
    const banner = document.getElementById('updateBanner');
    if (banner) banner.style.display = 'none';
  };
  window.openLatestAndroidApk = () => window.MexAndroid.openExternalUrl('https://github.com/Mextrim/MP/releases');
  document.addEventListener('visibilitychange', () => { if (!document.hidden) check(false); });
  setInterval(() => { if (!document.hidden) check(false); }, 6 * 60 * 60 * 1000);
})();
