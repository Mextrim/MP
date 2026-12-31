(() => {
  const palettes = window.MPThemePalettes || [];
  function preview(p, className) {
    const box = document.createElement('span'); box.className = className;
    for (const [key, value] of Object.entries({ bg:p.bg, surface:p.surface, accent:p.accent, accent2:p.accent2 }))
      box.style.setProperty('--preview-' + key, value);
    for (let i = 0; i < 3; i++) box.append(document.createElement('i'));
    return box;
  }
  const desktop = document.getElementById('themesGrid');
  if (desktop) {
    desktop.replaceChildren();
    for (const p of palettes) {
      const b = document.createElement('button'); b.type = 'button'; b.className = 'theme-card';
      b.dataset.theme = p.id;
      b.append(preview(p, 'theme-preview'));
      const title = document.createElement('span'); title.className = 'theme-card-title'; title.textContent = p.name;
      const sub = document.createElement('span'); sub.className = 'theme-card-sub'; sub.textContent = p.description;
      const check = document.createElement('i'); check.className = 'fa-solid fa-circle-check theme-check';
      check.setAttribute('aria-hidden', 'true');
      b.append(title, sub, check);
      b.onclick = () => window.setAppTheme(p.id);
      desktop.append(b);
    }
    const selected = document.documentElement.dataset.theme || 'midnight';
    desktop.querySelectorAll('button').forEach(b => {
      b.classList.toggle('active', b.dataset.theme === selected);
      b.setAttribute('aria-pressed', String(b.dataset.theme === selected));
    });
  }
  const web = document.querySelector('.theme-options');
  if (web) {
    web.replaceChildren();
    for (const p of palettes) {
      const b = document.createElement('button'); b.type = 'button'; b.className = 'theme-option';
      b.dataset.themeChoice = p.id; b.setAttribute('aria-pressed', 'false');
      const copy = document.createElement('span'), title = document.createElement('b'), sub = document.createElement('small');
      title.textContent = p.name; sub.textContent = p.description; copy.append(title, sub);
      const check = document.createElement('i'); check.className = 'fa-solid fa-check theme-check';
      check.setAttribute('aria-hidden', 'true');
      b.append(preview(p, 'theme-swatches'), copy, check); web.append(b);
    }
  }
})();
