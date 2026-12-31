(() => {
  const palettes = window.MPThemePalettes || [];
  const ns = 'http://www.w3.org/2000/svg';
  // Each palette has its own symbol, drawn on the same 24-unit grid.
  const symbols = {
    midnight: ['M19 15.5A8 8 0 0 1 8.5 5a8.3 8.3 0 1 0 10.5 10.5Z', 'M16 3v4m-2-2h4m2 3v3m-1.5-1.5h3'],
    cyberpunk: ['M13 2 5 14h6l-1 8 9-13h-6l1-7Z'],
    emerald: ['M20 4C9 4 4 8 4 15a5 5 0 0 0 5 5c7 0 11-7 11-16Z', 'M4 21c3-6 7-10 13-13'],
    amethyst: ['M3 9 7 4h10l4 5-9 12L3 9Z', 'M3 9h18M8 4l4 17 4-17'],
    sunset: ['M4 15h16M7 15a5 5 0 0 1 10 0M3 19h18', 'M12 3v3M5 7l2 2m12-2-2 2'],
    light: ['M12 2v20M3.3 7l17.4 10M3.3 17 20.7 7', 'm9 4 3 3 3-3m-6 16 3-3 3 3M4 10l4-1-1-4m13 9-4 1 1 4M4 14l4 1-1 4m13-9-4-1 1-4'],
    material: ['m3 8 9-5 9 5-9 5-9-5Z', 'm3 12 9 5 9-5m-18 4 9 5 9-5'],
    flat: ['M4 4h7v7H4z', 'M15 4h5v5h-5zM4 15h5v5H4z', 'M16 13a4 4 0 1 0 0 8 4 4 0 0 0 0-8Z'],
    ocean: ['M2 8c3-4 5 4 8 0s5 4 8 0 4 0 4 0', 'M2 13c3-4 5 4 8 0s5 4 8 0 4 0 4 0M2 18c3-4 5 4 8 0s5 4 8 0 4 0 4 0']
  };
  function icon(paths) {
    const svg = document.createElementNS(ns, 'svg');
    for (const [k,v] of Object.entries({viewBox:'0 0 24 24',fill:'none',stroke:'currentColor','stroke-width':'1.8','stroke-linecap':'round','stroke-linejoin':'round','aria-hidden':'true'})) svg.setAttribute(k,v);
    for (const d of paths) {
      const path = document.createElementNS(ns, 'path'); path.setAttribute('d', d); svg.append(path);
    }
    return svg;
  }
  function ink(hex, companion) {
    const rgb = color => color.slice(1).match(/../g).map(x => parseInt(x,16));
    const luminance = values => {
      const c = values.map(x => x/255).map(x => x <= .04045 ? x/12.92 : ((x+.055)/1.055)**2.4);
      return .2126*c[0]+.7152*c[1]+.0722*c[2];
    };
    const a = rgb(hex), b = rgb(companion);
    const low = Math.min(luminance(a), luminance(a.map((v,i) => v*.78+b[i]*.22)));
    const high = Math.max(luminance(a), luminance(a.map((v,i) => v*.78+b[i]*.22)));
    const dark = luminance([16,18,27]);
    return (low+.05)/(dark+.05) >= 1.05/(high+.05) ? '#10121b' : '#ffffff';
  }
  function span(cls) { const el = document.createElement('span'); el.className = cls; return el; }
  function preview(p) {
    const box = span('theme-art'); box.setAttribute('aria-hidden','true');
    for (const key of ['bg','surface','raised','accent','accent2']) box.style.setProperty('--preview-' + key, p[key]);
    box.style.setProperty('--preview-ink', ink(p.accent, p.accent2));
    const emblem = span('theme-emblem'); emblem.append(icon(symbols[p.id] || symbols.midnight));
    const swatches = span('theme-palette');
    for (let i=0;i<3;i++) swatches.append(document.createElement('i'));
    const selected = span('theme-selected'); selected.append(icon(['m5 12 4 4L19 6']));
    box.append(emblem, swatches, selected);
    return box;
  }
  const selected = document.documentElement.dataset.theme || 'midnight';
  const desktop = document.getElementById('themesGrid');
  if (desktop) {
    desktop.replaceChildren();
    for (const p of palettes) {
      const b = document.createElement('button'); b.type = 'button'; b.className = 'theme-card';
      b.dataset.theme = p.id;
      const copy = span('theme-card-copy'), title = span('theme-card-title'), sub = span('theme-card-sub');
      title.textContent = p.name; sub.textContent = p.description; copy.append(title, sub);
      b.append(preview(p), copy);
      b.onclick = () => window.setAppTheme(p.id);
      desktop.append(b);
      b.classList.toggle('active', p.id === selected);
      b.setAttribute('aria-pressed', String(p.id === selected));
    }
  }
  const web = document.querySelector('.theme-options');
  if (web) {
    web.replaceChildren();
    for (const p of palettes) {
      const b = document.createElement('button'); b.type = 'button'; b.className = 'theme-option';
      b.dataset.themeChoice = p.id; b.setAttribute('aria-pressed', String(p.id === selected));
      const copy = span('theme-option-copy'), title = document.createElement('b'), sub = document.createElement('small');
      title.textContent = p.name; sub.textContent = p.description; copy.append(title, sub);
      b.append(preview(p), copy); web.append(b);
    }
  }
})();
