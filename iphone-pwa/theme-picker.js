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
    ocean: ['M2 8c3-4 5 4 8 0s5 4 8 0 4 0 4 0', 'M2 13c3-4 5 4 8 0s5 4 8 0 4 0 4 0M2 18c3-4 5 4 8 0s5 4 8 0 4 0 4 0'],
    vice: ['M9 21c3-5 4-9 4-13M13 8c-3-4-7-4-10-2 4 0 6 1 8 3m2-1c3-4 7-4 10-1-4-1-7 0-9 2m-1-1c0-3 2-5 5-6-2 2-3 4-3 6', 'M3 19h4m10-3h5m-4 3h4'],
    voxel: ['M12 2 3 7v10l9 5 9-5V7l-9-5Z', 'm3 7 9 5 9-5m-9 5v10M7 5l9 5m-9 5 3 2'],
    'neon-city': ['M2 21h20M4 21V9h5v12m0 0V4h6v17m0 0V8h5v13', 'M11 7h2m-2 3h2m-2 3h2m4-2h1m-13 1h2'],
    minimal: ['M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18Z', 'M8 12h8']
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
    const box = span('theme-art'); box.setAttribute('aria-hidden','true'); box.dataset.palette = p.id;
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
