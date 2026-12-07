/**
 * dnd-mappa.js — mappa della campagna a grafo (sezione "Mappa" di dnd.html).
 *
 * Vista dall'alto su pergamena (o su un'immagine di sfondo facoltativa):
 * i luoghi sono pallini con icona e colore, uniti da percorsi con la
 * distanza scritta a metà tracciato. Selezionando un luogo si leggono
 * titolo, immagine, descrizione e collegamenti.
 *
 * Zoom: pulsanti, Ctrl+rotellina, pizzico. Trascina per muoverti.
 * Editor/Admin, in modalità modifica:
 *   - "Luoghi": clic sulla mappa = nuovo luogo, trascina = sposta
 *   - "Percorsi": clic sul primo luogo, poi sul secondo = nuovo percorso
 *
 * Dati: semmen.dnd_mappe, dnd_mappa_punti, dnd_mappa_percorsi (migrazioni 013-014).
 */

const DNDMappa = (function () {
  const db = () => SemmenAuth.db();

  // Icone Font Awesome selezionabili per i luoghi
  const ICONE = [
    ['location-dot', 'Luogo'], ['chess-rook', 'Castello'], ['city', 'Città'], ['house', 'Villaggio'],
    ['beer-mug-empty', 'Taverna'], ['church', 'Tempio'], ['landmark', 'Palazzo'], ['tower-observation', 'Torre'],
    ['campground', 'Accampamento'], ['dungeon', 'Dungeon'], ['mountain', 'Montagna'], ['tree', 'Foresta'],
    ['water', 'Lago'], ['anchor', 'Porto'], ['bridge', 'Ponte'], ['monument', 'Rovine'],
    ['skull-crossbones', 'Pericolo'], ['dragon', 'Drago'], ['ghost', 'Infestato'], ['hat-wizard', 'Magia'],
    ['gem', 'Tesoro'], ['scroll', 'Indizio'], ['flag', 'Compagnia'], ['question', 'Ignoto'],
  ];
  const COLORI = {
    rosso: '#7a1a1a', oro: '#8a6a1c', verde: '#2d6a4f', blu: '#2f4d6e',
    viola: '#5a2d6e', grigio: '#4a4440', nero: '#1c1712',
  };
  const PERCORSI = {
    strada:   'Strada',
    sentiero: 'Sentiero',
    fiume:    'Fiume',
    mare:     'Rotta marina',
    segreto:  'Passaggio segreto',
  };
  const Z_MIN = 1, Z_MAX = 5;

  let ctx, root;
  let mappe = [], punti = [], percorsi = [], mappa = null;
  let modifica = false;
  let strumento = 'luoghi';      // 'luoghi' | 'percorsi'
  let collegaDa = null;          // id del primo luogo scelto in modalità percorsi
  let selezione = null;          // { tipo: 'punto'|'percorso', id }
  let view = { tx: 0, ty: 0, z: 1 };
  let vistaPendente = null;      // vista da rimettere dopo un ridisegno (zoom e posizione)
  let pronta = false;
  let daCentrare = null;         // luogo da mettere in vista appena la mappa è pronta
  let els = {};

  const punto = id => punti.find(p => p.id === id);
  const colore = p => COLORI[p.colore] || COLORI.rosso;

  /* ── Caricamento ────────────────────────────────────────────── */
  async function render(container, context) {
    ctx = context;
    root = container;
    root.innerHTML = `<section class="dnd-section"><div class="dnd-empty">Srotolo le mappe...</div></section>`;
    assicuraModali();

    const { data, error } = await db().from('dnd_mappe').select('*')
      .eq('campagna_id', ctx.campagna.id).order('ordine').order('created_at');
    if (error) {
      console.error('[Mappa]', error);
      root.innerHTML = `<section class="dnd-section"><div class="dnd-empty">Mappe non disponibili.
        Se sei l'amministratore, esegui le migrazioni 013 e 014 in supabase/migrations.</div></section>`;
      return;
    }
    mappe = data || [];
    // Arrivati da un link [[Luogo]]: apri la mappa che lo contiene e centralo
    const voce = ctx.focus && DND.vociIndice().find(v => v.id === ctx.focus && v.tipo === 'luogo');
    daCentrare = voce ? voce.id : null;
    await scegli(mappe.find(m => m.id === voce?.mappa) || mappe.find(m => m.id === mappa?.id) || mappe[0] || null);
  }

  async function scegli(m) {
    mappa = m;
    punti = [];
    percorsi = [];
    selezione = null;
    collegaDa = null;
    if (m) {
      const [p, c] = await Promise.all([
        db().from('dnd_mappa_punti').select('*').eq('mappa_id', m.id).order('created_at'),
        db().from('dnd_mappa_percorsi').select('*').eq('mappa_id', m.id).order('created_at'),
      ]);
      if (p.error || c.error) {
        console.error('[Mappa]', p.error || c.error);
        showToast(`Luoghi o percorsi non caricati: ${(p.error || c.error).message}`, 'error');
      }
      punti = p.data || [];
      // Un percorso verso un luogo nascosto (non caricato) non va mostrato
      percorsi = (c.data || []).filter(x => punto(x.da_id) && punto(x.a_id));
    }
    disegna();
  }

  /* ── Struttura della sezione ────────────────────────────────── */
  function disegna() {
    const c = ctx.canEdit;
    root.innerHTML = `
      <section class="dnd-section">
        <div class="dnd-section__head">
          <h2 class="dnd-section__title"><i class="fa-solid fa-map" aria-hidden="true"></i>${mappa ? escapeHtml(mappa.titolo) : 'Le Mappe'}</h2>
          ${c ? `
            <button type="button" class="btn btn--outline" data-azione="nuova"><i class="fa-solid fa-plus" aria-hidden="true"></i>Nuova mappa</button>
            ${mappa ? `<button type="button" class="btn btn--outline" data-azione="modifica-mappa"><i class="fa-solid fa-gear" aria-hidden="true"></i>Impostazioni mappa</button>` : ''}` : ''}
        </div>
        ${mappe.length > 1 ? `
          <div class="dnd-chips" role="tablist" aria-label="Mappe">
            ${mappe.map(m => `<button type="button" role="tab" aria-selected="${m === mappa}" class="${m === mappa ? 'active' : ''}" data-mappa="${m.id}">${escapeHtml(m.titolo)}</button>`).join('')}
          </div>` : ''}
        ${mappa ? `
          ${c ? `
            <div class="dnd-mappa-tools" role="toolbar" aria-label="Modifica mappa">
              <button type="button" data-azione="toggle-modifica" class="${modifica ? 'active' : ''}" aria-pressed="${modifica}">
                <i class="fa-solid fa-pen-ruler" aria-hidden="true"></i>${modifica ? 'Fine modifica' : 'Modifica mappa'}
              </button>
              ${modifica ? `
                <button type="button" data-strumento="luoghi" class="${strumento === 'luoghi' ? 'active' : ''}" aria-pressed="${strumento === 'luoghi'}">
                  <i class="fa-solid fa-location-dot" aria-hidden="true"></i>Luoghi</button>
                <button type="button" data-strumento="percorsi" class="${strumento === 'percorsi' ? 'active' : ''}" aria-pressed="${strumento === 'percorsi'}">
                  <i class="fa-solid fa-route" aria-hidden="true"></i>Percorsi</button>
                <span class="dnd-mappa-tools__hint" id="dnd-mappa-hint"></span>` : ''}
            </div>` : ''}
          <div class="dnd-mappa ${modifica ? 'is-editing' : ''} ${modifica ? 'strumento-' + strumento : ''}" id="dnd-mappa">
            <div class="dnd-mappa__stage ${mappa.immagine ? '' : 'dnd-mappa__stage--pergamena'}" id="dnd-mappa-stage">
              ${mappa.immagine ? `<img src="${escapeHtml(mappa.immagine)}" alt="Mappa: ${escapeHtml(mappa.titolo || '')}" draggable="false" id="dnd-mappa-img">` : `<span class="dnd-mappa__rosa" aria-hidden="true"></span>`}
              <svg class="dnd-mappa__linee" id="dnd-mappa-linee" viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true"></svg>
              <div id="dnd-mappa-etichette"></div>
              <div id="dnd-mappa-nodi"></div>
            </div>
            <div class="dnd-mappa__controls">
              <button type="button" data-zoom="1.5" aria-label="Ingrandisci" title="Ingrandisci"><i class="fa-solid fa-plus" aria-hidden="true"></i></button>
              <button type="button" data-zoom="0.667" aria-label="Rimpicciolisci" title="Rimpicciolisci"><i class="fa-solid fa-minus" aria-hidden="true"></i></button>
              <button type="button" data-zoom="reset" aria-label="Vista intera" title="Vista intera"><i class="fa-solid fa-expand" aria-hidden="true"></i></button>
            </div>
            <div class="dnd-mappa__info dnd-pergamena dnd-hidden" id="dnd-mappa-info" role="region" aria-label="Dettagli del luogo" aria-live="polite"></div>
          </div>
          <p class="dnd-mappa__hint">Clicca un luogo per i dettagli · Trascina per muoverti · Ctrl + rotellina o pizzico per lo zoom</p>
          ${punti.length ? `
            <p class="dnd-subtitle">Luoghi</p>
            <ul class="dnd-legenda" id="dnd-legenda"></ul>` : ''}`
        : `<div class="dnd-empty">Nessuna mappa ancora tracciata per questa campagna.${c ? '<br>Creane una con <strong>Nuova mappa</strong>: puoi partire da una pergamena bianca.' : ''}</div>`}
      </section>`;

    root.querySelectorAll('[data-mappa]').forEach(b => b.addEventListener('click', () => scegli(mappe.find(m => m.id === b.dataset.mappa))));
    root.querySelector('[data-azione="nuova"]')?.addEventListener('click', () => apriModaleMappa(null));
    root.querySelector('[data-azione="modifica-mappa"]')?.addEventListener('click', () => apriModaleMappa(mappa));
    if (!mappa) return;

    els = {
      box: document.getElementById('dnd-mappa'),
      stage: document.getElementById('dnd-mappa-stage'),
      img: document.getElementById('dnd-mappa-img'),
      linee: document.getElementById('dnd-mappa-linee'),
      etichette: document.getElementById('dnd-mappa-etichette'),
      nodi: document.getElementById('dnd-mappa-nodi'),
      info: document.getElementById('dnd-mappa-info'),
      legenda: document.getElementById('dnd-legenda'),
      hint: document.getElementById('dnd-mappa-hint'),
    };

    root.querySelector('[data-azione="toggle-modifica"]')?.addEventListener('click', () => {
      const v = { ...view };
      modifica = !modifica;
      collegaDa = null;
      disegna();
      ripristinaVista(v);
    });
    root.querySelectorAll('[data-strumento]').forEach(b => b.addEventListener('click', () => {
      strumento = b.dataset.strumento;
      collegaDa = null;
      root.querySelectorAll('[data-strumento]').forEach(x => {
        x.classList.toggle('active', x === b);
        x.setAttribute('aria-pressed', x === b);
      });
      els.box.classList.remove('strumento-luoghi', 'strumento-percorsi');
      els.box.classList.add(`strumento-${strumento}`);
      aggiornaHint();
      disegnaNodi();
    }));
    root.querySelectorAll('[data-zoom]').forEach(b => b.addEventListener('click', () => {
      if (b.dataset.zoom === 'reset') adatta();
      else zoomA(view.z * Number(b.dataset.zoom), els.box.clientWidth / 2, els.box.clientHeight / 2);
    }));

    pronta = false;
    disegnaGrafo();
    aggiornaHint();
    if (els.img && !(els.img.complete && els.img.naturalWidth)) {
      els.img.addEventListener('load', inizializzaVista, { once: true });
    } else {
      inizializzaVista();
    }
    bindInterazioni();
    if (selezione) mostraSelezione();
  }

  function aggiornaHint() {
    if (!els.hint) return;
    els.hint.textContent = strumento === 'luoghi'
      ? 'Clicca su un punto vuoto per aggiungere un luogo, trascina un luogo per spostarlo.'
      : collegaDa
        ? `Da "${punto(collegaDa)?.titolo}": ora clicca il luogo di arrivo (Esc per annullare).`
        : 'Clicca il luogo di partenza del percorso.';
  }

  /* ── Grafo: percorsi (SVG), distanze ed elementi cliccabili ─── */
  function disegnaGrafo() {
    disegnaPercorsi();
    disegnaNodi();
    disegnaLegenda();
  }

  // Curva leggera, come un tracciato disegnato a mano
  function geometria(c) {
    const a = punto(c.da_id), b = punto(c.a_id);
    const x0 = +a.x, y0 = +a.y, x1 = +b.x, y1 = +b.y;
    const mx = (x0 + x1) / 2, my = (y0 + y1) / 2;
    const dx = x1 - x0, dy = y1 - y0;
    const cx = mx - dy * 0.12, cy = my + dx * 0.12;
    return {
      d: `M ${x0} ${y0} Q ${cx} ${cy} ${x1} ${y1}`,
      // punto a metà della curva (t = 0,5)
      lx: 0.25 * x0 + 0.5 * cx + 0.25 * x1,
      ly: 0.25 * y0 + 0.5 * cy + 0.25 * y1,
    };
  }

  function disegnaPercorsi() {
    els.linee.innerHTML = percorsi.map(c => {
      const g = geometria(c);
      const sel = selezione?.tipo === 'percorso' && selezione.id === c.id;
      return `<path class="dnd-percorso dnd-percorso--${c.tipo} ${c.nascosto ? 'is-nascosto' : ''} ${sel ? 'is-selected' : ''}" d="${g.d}" vector-effect="non-scaling-stroke"/>`;
    }).join('');
    els.etichette.innerHTML = percorsi.map(c => {
      const g = geometria(c);
      const sel = selezione?.tipo === 'percorso' && selezione.id === c.id;
      return `
        <button type="button" class="dnd-distanza dnd-distanza--${c.tipo} ${sel ? 'is-selected' : ''} ${c.nascosto ? 'is-nascosto' : ''}"
          data-percorso="${c.id}" style="left:${g.lx}%;top:${g.ly}%"
          aria-label="Percorso da ${escapeHtml(punto(c.da_id).titolo)} a ${escapeHtml(punto(c.a_id).titolo)}${c.distanza ? ', ' + escapeHtml(c.distanza) : ''}">
          ${c.distanza ? escapeHtml(c.distanza) : `<i class="fa-solid fa-route" aria-hidden="true"></i>`}
        </button>`;
    }).join('');
  }

  function disegnaNodi() {
    els.nodi.innerHTML = punti.map(p => {
      const sel = selezione?.tipo === 'punto' && selezione.id === p.id;
      return `
        <button type="button" class="dnd-nodo ${p.nascosto ? 'is-nascosto' : ''} ${sel ? 'is-selected' : ''} ${collegaDa === p.id ? 'is-origine' : ''}"
          data-punto="${p.id}" style="left:${p.x}%;top:${p.y}%;--c:${colore(p)}" aria-label="${escapeHtml(p.titolo)}">
          <span class="dnd-nodo__dot"><i class="fa-solid fa-${escapeHtml(p.icona || 'location-dot')}" aria-hidden="true"></i></span>
          <span class="dnd-nodo__nome">${escapeHtml(p.titolo)}</span>
        </button>`;
    }).join('');
  }

  function disegnaLegenda() {
    if (!els.legenda) return;
    els.legenda.innerHTML = punti.slice().sort((a, b) => a.titolo.localeCompare(b.titolo)).map(p => `
      <li><button type="button" data-vai="${p.id}" class="${p.nascosto ? 'is-nascosto' : ''}">
        <span class="dnd-legenda__dot" style="--c:${colore(p)}"><i class="fa-solid fa-${escapeHtml(p.icona || 'location-dot')}" aria-hidden="true"></i></span>
        ${escapeHtml(p.titolo)}
        ${p.nascosto ? '<span class="dnd-tag-nascosto">nascosto</span>' : ''}
      </button></li>`).join('');
    els.legenda.querySelectorAll('[data-vai]').forEach(b => b.addEventListener('click', () => {
      els.box.scrollIntoView({ behavior: 'smooth', block: 'center' });
      vaiA(b.dataset.vai);
    }));
  }

  function vaiA(id) {
    const p = punto(id);
    if (!p) return;
    centraSu(p);
    seleziona({ tipo: 'punto', id });
  }

  /* ── Vista: zoom e trascinamento ────────────────────────────── */
  function inizializzaVista() {
    // Proporzioni: quelle dell'immagine di sfondo, oppure 16:10 per la pergamena
    const ratio = els.img?.naturalWidth ? els.img.naturalWidth / els.img.naturalHeight : 16 / 10;
    els.stage.style.aspectRatio = String(ratio);
    const h = Math.min(els.box.clientWidth / ratio, Math.round(window.innerHeight * 0.75));
    els.box.style.height = `${Math.max(Math.round(h), 300)}px`;
    pronta = true;
    if (vistaPendente) { view = vistaPendente; vistaPendente = null; limita(); applica(); }
    else adatta();
    if (daCentrare && punto(daCentrare)) {
      const id = daCentrare;
      daCentrare = null;
      els.box.scrollIntoView({ behavior: 'smooth', block: 'center' });
      vaiA(id);
    }
  }

  // Vista intera: la mappa sta tutta nel riquadro
  function adatta() {
    const zFit = Math.min(1, els.box.clientHeight / els.stage.offsetHeight);
    view = { tx: 0, ty: 0, z: Math.max(zFit, 0.2) };
    limita();
    applica();
  }

  function zMin() { return Math.min(Z_MIN, els.box.clientHeight / els.stage.offsetHeight); }

  function limita() {
    const W = els.box.clientWidth, H = els.box.clientHeight;
    const w = els.stage.offsetWidth * view.z, h = els.stage.offsetHeight * view.z;
    view.tx = w <= W ? (W - w) / 2 : Math.min(0, Math.max(W - w, view.tx));
    view.ty = h <= H ? (H - h) / 2 : Math.min(0, Math.max(H - h, view.ty));
  }

  function applica() {
    els.stage.style.transform = `translate(${view.tx}px, ${view.ty}px) scale(${view.z})`;
    els.stage.style.setProperty('--z', view.z);
  }

  function zoomA(z, px, py) {
    const z2 = Math.max(zMin(), Math.min(Z_MAX, z));
    view.tx = px - (px - view.tx) * (z2 / view.z);
    view.ty = py - (py - view.ty) * (z2 / view.z);
    view.z = z2;
    limita();
    applica();
  }

  function centraSu(p) {
    view.z = Math.max(view.z, 1.8);
    view.tx = els.box.clientWidth / 2 - (p.x / 100) * els.stage.offsetWidth * view.z;
    view.ty = els.box.clientHeight / 2 - (p.y / 100) * els.stage.offsetHeight * view.z;
    els.stage.classList.add('is-animating');
    limita();
    applica();
    setTimeout(() => els.stage.classList.remove('is-animating'), 350);
  }

  function ripristinaVista(v) {
    if (!els.stage) return;
    if (pronta) { view = v; limita(); applica(); } else vistaPendente = v;
  }

  function puntoSuMappa(e) {
    const r = els.stage.getBoundingClientRect();
    const arrot = n => Math.round(Math.max(1, Math.min(99, n)) * 100) / 100;
    return { x: arrot(((e.clientX - r.left) / r.width) * 100), y: arrot(((e.clientY - r.top) / r.height) * 100) };
  }

  /* ── Interazioni ────────────────────────────────────────────── */
  function bindInterazioni() {
    const box = els.box;
    const puntatori = new Map();
    let pan = null, pinch = null, trascina = null;

    box.addEventListener('wheel', e => {
      if (!e.ctrlKey && !e.metaKey) return;   // la rotellina semplice scorre la pagina
      e.preventDefault();
      const r = box.getBoundingClientRect();
      zoomA(view.z * (e.deltaY < 0 ? 1.15 : 1 / 1.15), e.clientX - r.left, e.clientY - r.top);
    }, { passive: false });

    box.addEventListener('pointerdown', e => {
      if (e.target.closest('.dnd-mappa__controls, .dnd-mappa__info')) return;
      const nodo = e.target.closest('[data-punto]');
      if (nodo && modifica && strumento === 'luoghi') {
        const p = punto(nodo.dataset.punto);
        trascina = { el: nodo, p, x0: p.x, y0: p.y, sx: e.clientX, sy: e.clientY, mosso: false };
        nodo.setPointerCapture(e.pointerId);
        return;
      }
      puntatori.set(e.pointerId, { x: e.clientX, y: e.clientY });
      box.setPointerCapture(e.pointerId);
      if (puntatori.size === 2) {
        const [a, b] = [...puntatori.values()];
        pinch = { d: Math.hypot(a.x - b.x, a.y - b.y), z: view.z };
        pan = null;
      } else {
        pan = { x: e.clientX, y: e.clientY, tx: view.tx, ty: view.ty, mosso: false, target: e.target };
      }
    });

    box.addEventListener('pointermove', e => {
      if (trascina) {
        if (Math.abs(e.clientX - trascina.sx) + Math.abs(e.clientY - trascina.sy) < 4 && !trascina.mosso) return;
        trascina.mosso = true;
        const { x, y } = puntoSuMappa(e);
        trascina.p.x = x;
        trascina.p.y = y;
        trascina.el.style.left = `${x}%`;
        trascina.el.style.top = `${y}%`;
        disegnaPercorsi();   // i tracciati seguono il luogo
        return;
      }
      if (!puntatori.has(e.pointerId)) return;
      puntatori.set(e.pointerId, { x: e.clientX, y: e.clientY });
      if (pinch && puntatori.size === 2) {
        const [a, b] = [...puntatori.values()];
        const r = box.getBoundingClientRect();
        zoomA(pinch.z * Math.hypot(a.x - b.x, a.y - b.y) / pinch.d, (a.x + b.x) / 2 - r.left, (a.y + b.y) / 2 - r.top);
        return;
      }
      if (!pan) return;
      const dx = e.clientX - pan.x, dy = e.clientY - pan.y;
      if (Math.abs(dx) + Math.abs(dy) > 4) pan.mosso = true;
      if (!pan.mosso) return;
      box.classList.add('is-dragging');
      view.tx = pan.tx + dx;
      view.ty = pan.ty + dy;
      limita();
      applica();
    });

    const fine = async e => {
      if (trascina) {
        const t = trascina;
        trascina = null;
        if (!t.mosso) { seleziona({ tipo: 'punto', id: t.p.id }); return; }
        const { error } = await db().from('dnd_mappa_punti').update({ x: t.p.x, y: t.p.y }).eq('id', t.p.id);
        if (error) {
          showToast(error.message, 'error');
          t.p.x = t.x0; t.p.y = t.y0;
          disegnaGrafo();
        }
        return;
      }
      puntatori.delete(e.pointerId);
      if (puntatori.size < 2) pinch = null;
      box.classList.remove('is-dragging');
      if (pan && !pan.mosso && e.type === 'pointerup') clic(pan.target, e);
      pan = null;
    };
    box.addEventListener('pointerup', fine);
    box.addEventListener('pointercancel', fine);

    // Tastiera: luoghi e distanze sono pulsanti
    box.addEventListener('keydown', e => {
      if (e.key === 'Escape') { collegaDa = null; aggiornaHint(); disegnaNodi(); nascondiInfo(); return; }
      if (e.key !== 'Enter' && e.key !== ' ') return;
      const t = e.target.closest('[data-punto], [data-percorso]');
      if (!t) return;
      e.preventDefault();
      clic(t, null);
    });
  }

  function clic(target, e) {
    const nodo = target.closest('[data-punto]');
    const dist = target.closest('[data-percorso]');

    if (modifica && strumento === 'percorsi') {
      if (!nodo) { if (!dist) { collegaDa = null; aggiornaHint(); disegnaNodi(); } else seleziona({ tipo: 'percorso', id: dist.dataset.percorso }); return; }
      const id = nodo.dataset.punto;
      if (!collegaDa) { collegaDa = id; aggiornaHint(); disegnaNodi(); return; }
      if (collegaDa === id) { collegaDa = null; aggiornaHint(); disegnaNodi(); return; }
      const esistente = percorsi.find(c => (c.da_id === collegaDa && c.a_id === id) || (c.da_id === id && c.a_id === collegaDa));
      const da = collegaDa;
      collegaDa = null;
      aggiornaHint();
      disegnaNodi();
      apriModalePercorso(esistente || { da_id: da, a_id: id, tipo: 'strada' });
      return;
    }

    if (nodo) seleziona({ tipo: 'punto', id: nodo.dataset.punto });
    else if (dist) seleziona({ tipo: 'percorso', id: dist.dataset.percorso });
    else if (modifica && strumento === 'luoghi' && e) apriModalePunto({ ...puntoSuMappa(e), icona: 'location-dot', colore: 'rosso' });
    else nascondiInfo();
  }

  /* ── Pannello informazioni ──────────────────────────────────── */
  function seleziona(sel) {
    selezione = sel;
    disegnaPercorsi();
    disegnaNodi();
    mostraSelezione();
  }

  function collegamenti(p) {
    return percorsi
      .filter(c => c.da_id === p.id || c.a_id === p.id)
      .map(c => ({ c, altro: punto(c.da_id === p.id ? c.a_id : c.da_id) }));
  }

  function mostraSelezione() {
    if (!selezione) return nascondiInfo();
    const cap = id => id && ctx.capitoli.find(c => c.id === id);
    let html = '';

    if (selezione.tipo === 'punto') {
      const p = punto(selezione.id);
      if (!p) return nascondiInfo();
      const capitolo = cap(p.capitolo_id);
      const link = collegamenti(p);
      html = `
        ${p.immagine ? `<img class="dnd-mappa__info-img" src="${escapeHtml(p.immagine)}" alt="${escapeHtml(p.titolo)}" data-zoom>` : ''}
        <div class="dnd-mappa__info-body">
          <div class="dnd-mappa__info-head">
            <span class="dnd-legenda__dot" style="--c:${colore(p)}"><i class="fa-solid fa-${escapeHtml(p.icona || 'location-dot')}" aria-hidden="true"></i></span>
            <h3 class="dnd-mappa__info-title">${escapeHtml(p.titolo)}</h3>
          </div>
          ${p.nascosto ? '<p><span class="dnd-tag-nascosto">nascosto ai giocatori</span></p>' : ''}
          <div class="dnd-testo">${DND.md(p.descrizione) || '<p class="dnd-vuoto">Nessuna descrizione.</p>'}</div>
          ${DND.htmlCitatoIn(p.titolo)}
          ${link.length ? `
            <p class="dnd-mappa__info-label">Percorsi</p>
            <ul class="dnd-mappa__vie">
              ${link.map(({ c, altro }) => `
                <li><button type="button" data-vai="${altro.id}">
                  <i class="fa-solid fa-arrow-right" aria-hidden="true"></i>${escapeHtml(altro.titolo)}
                  <span>${[c.distanza, PERCORSI[c.tipo]].filter(Boolean).map(escapeHtml).join(' · ')}</span>
                </button></li>`).join('')}
            </ul>` : ''}
          <div class="dnd-mappa__info-actions">
            ${capitolo ? `<a class="btn btn--outline" href="#${ctx.campagna.id}/cronaca" data-capitolo="${capitolo.id}"><i class="fa-solid fa-scroll" aria-hidden="true"></i>${escapeHtml(capitolo.titolo)}</a>` : ''}
            ${ctx.canEdit ? `<button type="button" class="btn btn--outline" data-modifica><i class="fa-solid fa-pen" aria-hidden="true"></i>Modifica</button>` : ''}
          </div>
        </div>`;
      els.info.innerHTML = `<button type="button" class="dnd-mappa__info-close" aria-label="Chiudi">&times;</button>${html}`;
      els.info.querySelector('[data-modifica]')?.addEventListener('click', () => apriModalePunto(p));
      els.info.querySelector('[data-capitolo]')?.addEventListener('click', () => {
        setTimeout(() => document.getElementById(`capitolo-${capitolo.id}`)?.scrollIntoView({ behavior: 'smooth' }), 150);
      });
    } else {
      const c = percorsi.find(x => x.id === selezione.id);
      if (!c) return nascondiInfo();
      const a = punto(c.da_id), b = punto(c.a_id);
      html = `
        <div class="dnd-mappa__info-body">
          <p class="dnd-mappa__info-label" style="margin-top:0;"><i class="fa-solid fa-route" aria-hidden="true"></i> ${PERCORSI[c.tipo]}${c.nascosto ? ' · nascosto' : ''}</p>
          <h3 class="dnd-mappa__info-title">${escapeHtml(a.titolo)} ⟷ ${escapeHtml(b.titolo)}</h3>
          ${c.distanza ? `<p class="dnd-mappa__distanza"><i class="fa-solid fa-ruler" aria-hidden="true"></i>${escapeHtml(c.distanza)}</p>` : ''}
          ${c.descrizione ? `<div class="dnd-testo">${DND.md(c.descrizione)}</div>` : ''}
          <ul class="dnd-mappa__vie">
            ${[a, b].map(x => `<li><button type="button" data-vai="${x.id}"><i class="fa-solid fa-location-dot" aria-hidden="true"></i>${escapeHtml(x.titolo)}</button></li>`).join('')}
          </ul>
          ${ctx.canEdit ? `<div class="dnd-mappa__info-actions"><button type="button" class="btn btn--outline" data-modifica><i class="fa-solid fa-pen" aria-hidden="true"></i>Modifica percorso</button></div>` : ''}
        </div>`;
      els.info.innerHTML = `<button type="button" class="dnd-mappa__info-close" aria-label="Chiudi">&times;</button>${html}`;
      els.info.querySelector('[data-modifica]')?.addEventListener('click', () => apriModalePercorso(c));
    }

    els.info.classList.remove('dnd-hidden');
    els.info.querySelector('.dnd-mappa__info-close').addEventListener('click', () => { selezione = null; disegnaPercorsi(); disegnaNodi(); nascondiInfo(); });
    els.info.querySelector('[data-zoom]')?.addEventListener('click', ev => DND.apriLightbox(ev.target.src, ev.target.alt));
    els.info.querySelectorAll('.dnd-testo img').forEach(img => img.addEventListener('click', () => DND.apriLightbox(img.src, img.alt)));
    els.info.querySelectorAll('[data-vai]').forEach(b => b.addEventListener('click', () => vaiA(b.dataset.vai)));
  }

  function nascondiInfo() {
    els.info?.classList.add('dnd-hidden');
  }

  /* ── Modali ─────────────────────────────────────────────────── */
  let apriModaleMappa = () => {};
  let apriModalePunto = () => {};
  let apriModalePercorso = () => {};

  function assicuraModali() {
    if (document.getElementById('mappa-modal')) return;
    document.body.insertAdjacentHTML('beforeend', `
      <div class="modal-overlay hidden" id="mappa-modal">
        <div class="modal-box dnd-modal">
          <button class="modal-box__close" data-close aria-label="Chiudi" type="button">&times;</button>
          <h2 class="pw-box__title" id="mappa-modal-title">Nuova Mappa</h2>
          <form id="mappa-form">
            <div class="form-group">
              <label class="form-label" for="mappa-titolo">Titolo <span class="required">*</span></label>
              <input type="text" id="mappa-titolo" class="form-input" required placeholder="es. La Valle del Taro">
            </div>
            <div class="form-group">
              <label class="form-label" for="mappa-immagine-file">Immagine di sfondo (facoltativa)</label>
              <div class="dnd-img-field">
                <img class="dnd-img-field__preview" id="mappa-immagine-preview" alt="">
                <div class="dnd-img-field__inputs">
                  <input type="file" id="mappa-immagine-file" class="form-input" accept="image/*">
                  <input type="text" id="mappa-immagine" class="form-input" placeholder="oppure incolla un URL" aria-label="Indirizzo (URL) dell'immagine" style="margin-top:0.5rem;">
                </div>
              </div>
              <p class="form-hint">Lascia vuoto per disegnare su una pergamena bianca: i luoghi e i percorsi bastano a raccontare il viaggio.</p>
            </div>
            <div class="form-group">
              <label class="form-label" for="mappa-ordine">Ordine</label>
              <input type="number" id="mappa-ordine" class="form-input" step="10" value="0">
            </div>
            <p class="pw-box__error" id="mappa-error"></p>
            <div class="dnd-modal__actions">
              <button type="submit" class="btn btn--primary"><i class="fa-solid fa-floppy-disk" aria-hidden="true"></i>Salva</button>
              <button type="button" class="btn btn--ghost" data-close>Annulla</button>
              <span class="spacer"></span>
              <button type="button" class="btn btn--danger dnd-hidden" id="mappa-elimina"><i class="fa-solid fa-trash" aria-hidden="true"></i>Elimina mappa</button>
            </div>
          </form>
        </div>
      </div>

      <div class="modal-overlay hidden" id="punto-modal">
        <div class="modal-box dnd-modal">
          <button class="modal-box__close" data-close aria-label="Chiudi" type="button">&times;</button>
          <h2 class="pw-box__title" id="punto-modal-title">Nuovo Luogo</h2>
          <form id="punto-form">
            <div class="dnd-form-grid">
              <div class="form-group dnd-span-all">
                <label class="form-label" for="punto-titolo">Nome del luogo <span class="required">*</span></label>
                <input type="text" id="punto-titolo" class="form-input" required>
              </div>
              <div class="form-group dnd-span-all">
                <span class="form-label">Icona</span>
                <div class="dnd-icon-picker" id="punto-icone" role="radiogroup" aria-label="Icona">
                  ${ICONE.map(([k, l]) => `
                    <label title="${l}"><input type="radio" name="punto-icona" value="${k}"><span><i class="fa-solid fa-${k}" aria-hidden="true"></i></span><span class="sr-only">${l}</span></label>`).join('')}
                </div>
              </div>
              <div class="form-group dnd-span-all">
                <span class="form-label">Colore</span>
                <div class="dnd-color-picker" role="radiogroup" aria-label="Colore">
                  ${Object.entries(COLORI).map(([k, c]) => `
                    <label title="${k}"><input type="radio" name="punto-colore" value="${k}"><span style="background:${c}"></span><span class="sr-only">${k}</span></label>`).join('')}
                </div>
              </div>
              <div class="form-group dnd-span-all">
                <label class="form-label" for="punto-immagine-file">Immagine del luogo</label>
                <div class="dnd-img-field">
                  <img class="dnd-img-field__preview" id="punto-immagine-preview" alt="">
                  <div class="dnd-img-field__inputs">
                    <input type="file" id="punto-immagine-file" class="form-input" accept="image/*">
                    <input type="text" id="punto-immagine" class="form-input" placeholder="oppure incolla un URL" aria-label="Indirizzo (URL) dell'immagine" style="margin-top:0.5rem;">
                  </div>
                </div>
              </div>
              <div class="form-group dnd-span-all">
                <label class="form-label" for="punto-descrizione">Descrizione (markdown)</label>
                <textarea id="punto-descrizione" class="form-textarea" rows="5"></textarea>
              </div>
              <div class="form-group">
                <label class="form-label" for="punto-capitolo">Capitolo collegato</label>
                <select id="punto-capitolo" class="form-select"></select>
              </div>
              <div class="form-group" style="align-self:center;">
                <label class="form-checkbox">
                  <input type="checkbox" id="punto-nascosto">
                  <span class="form-checkbox__label">Nascosto ai giocatori (non ancora scoperto)</span>
                </label>
              </div>
            </div>
            <p class="pw-box__error" id="punto-error"></p>
            <div class="dnd-modal__actions">
              <button type="submit" class="btn btn--primary"><i class="fa-solid fa-floppy-disk" aria-hidden="true"></i>Salva</button>
              <button type="button" class="btn btn--ghost" data-close>Annulla</button>
              <span class="spacer"></span>
              <button type="button" class="btn btn--danger dnd-hidden" id="punto-elimina"><i class="fa-solid fa-trash" aria-hidden="true"></i>Elimina luogo</button>
            </div>
          </form>
        </div>
      </div>

      <div class="modal-overlay hidden" id="percorso-modal">
        <div class="modal-box dnd-modal">
          <button class="modal-box__close" data-close aria-label="Chiudi" type="button">&times;</button>
          <h2 class="pw-box__title" id="percorso-modal-title">Nuovo Percorso</h2>
          <form id="percorso-form">
            <div class="dnd-form-grid">
              <div class="form-group">
                <label class="form-label" for="percorso-da">Da</label>
                <select id="percorso-da" class="form-select" required></select>
              </div>
              <div class="form-group">
                <label class="form-label" for="percorso-a">A</label>
                <select id="percorso-a" class="form-select" required></select>
              </div>
              <div class="form-group">
                <label class="form-label" for="percorso-distanza">Distanza</label>
                <input type="text" id="percorso-distanza" class="form-input" placeholder="es. 12 km, 2 giorni a cavallo">
              </div>
              <div class="form-group">
                <label class="form-label" for="percorso-tipo">Tipo di percorso</label>
                <select id="percorso-tipo" class="form-select">
                  ${Object.entries(PERCORSI).map(([k, l]) => `<option value="${k}">${l}</option>`).join('')}
                </select>
              </div>
              <div class="form-group dnd-span-all">
                <label class="form-label" for="percorso-descrizione">Note sul viaggio (markdown)</label>
                <textarea id="percorso-descrizione" class="form-textarea" rows="3" placeholder="es. Strada battuta dai briganti, meglio viaggiare di giorno."></textarea>
              </div>
              <div class="form-group dnd-span-all">
                <label class="form-checkbox">
                  <input type="checkbox" id="percorso-nascosto">
                  <span class="form-checkbox__label">Nascosto ai giocatori</span>
                </label>
              </div>
            </div>
            <p class="pw-box__error" id="percorso-error"></p>
            <div class="dnd-modal__actions">
              <button type="submit" class="btn btn--primary"><i class="fa-solid fa-floppy-disk" aria-hidden="true"></i>Salva</button>
              <button type="button" class="btn btn--ghost" data-close>Annulla</button>
              <span class="spacer"></span>
              <button type="button" class="btn btn--danger dnd-hidden" id="percorso-elimina"><i class="fa-solid fa-trash" aria-hidden="true"></i>Elimina percorso</button>
            </div>
          </form>
        </div>
      </div>`);

    ['mappa-modal', 'punto-modal', 'percorso-modal'].forEach(id => {
      const o = document.getElementById(id);
      o.querySelectorAll('[data-close]').forEach(b => b.addEventListener('click', () => ctx.chiudiModal(o)));
      o.addEventListener('mousedown', e => { if (e.target === o) ctx.chiudiModal(o); });
    });
    const $ = id => document.getElementById(id);
    const vista = () => ({ ...view });
    const ridisegna = v => { disegna(); ripristinaVista(v); };

    /* Mappa */
    const imgMappa = ctx.campoImmagine('mappa');
    let mEdit = null;
    apriModaleMappa = m => {
      mEdit = m;
      $('mappa-modal-title').textContent = m ? 'Impostazioni Mappa' : 'Nuova Mappa';
      $('mappa-titolo').value = m?.titolo || '';
      $('mappa-ordine').value = m?.ordine ?? (Math.max(0, ...mappe.map(x => x.ordine)) + 10);
      $('mappa-error').textContent = '';
      $('mappa-elimina').classList.toggle('dnd-hidden', !m);
      imgMappa.set(m?.immagine);
      ctx.apriModal($('mappa-modal'));
      $('mappa-titolo').focus();
    };
    $('mappa-form').addEventListener('submit', async e => {
      e.preventDefault();
      const payload = {
        campagna_id: ctx.campagna.id,
        titolo: $('mappa-titolo').value.trim(),
        immagine: imgMappa.get(),
        ordine: Number($('mappa-ordine').value) || 0,
      };
      const { data, error } = mEdit
        ? await db().from('dnd_mappe').update(payload).eq('id', mEdit.id).select().single()
        : await db().from('dnd_mappe').insert(payload).select().single();
      if (error) { $('mappa-error').textContent = error.message; return; }
      ctx.chiudiModal($('mappa-modal'));
      showToast(mEdit ? 'Mappa aggiornata.' : 'Mappa creata: attiva "Modifica mappa" per aggiungere luoghi e percorsi.');
      if (!mEdit) modifica = true;
      mappa = data;
      render(root, ctx);
    });
    $('mappa-elimina').addEventListener('click', async () => {
      if (!mEdit || !confirm(`Eliminare la mappa "${mEdit.titolo}" con tutti i suoi luoghi e percorsi?`)) return;
      const { error } = await db().from('dnd_mappe').delete().eq('id', mEdit.id);
      if (error) { showToast(error.message, 'error'); return; }
      // Sfondo della mappa e immagini dei suoi luoghi (se è la mappa aperta, i luoghi sono già caricati)
      DND.rimuoviImmagini([mEdit.immagine, ...(mappa?.id === mEdit.id ? punti.map(x => x.immagine) : [])]);
      ctx.chiudiModal($('mappa-modal'));
      showToast('Mappa eliminata.');
      mappa = null;
      render(root, ctx);
    });

    /* Luogo */
    const imgPunto = ctx.campoImmagine('punto');
    let pEdit = null;
    apriModalePunto = p => {
      pEdit = p;
      $('punto-modal-title').textContent = p.id ? `Modifica: ${p.titolo}` : 'Nuovo Luogo';
      $('punto-titolo').value = p.titolo || '';
      $('punto-descrizione').value = p.descrizione || '';
      $('punto-nascosto').checked = !!p.nascosto;
      $('punto-error').textContent = '';
      $('punto-elimina').classList.toggle('dnd-hidden', !p.id);
      const icona = document.querySelector(`input[name="punto-icona"][value="${p.icona || 'location-dot'}"]`)
        || document.querySelector('input[name="punto-icona"]');
      icona.checked = true;
      (document.querySelector(`input[name="punto-colore"][value="${p.colore || 'rosso'}"]`)
        || document.querySelector('input[name="punto-colore"]')).checked = true;
      imgPunto.set(p.immagine);
      $('punto-capitolo').innerHTML = `<option value="">— Nessuno —</option>` +
        ctx.capitoli.map(c => `<option value="${c.id}">${c.sessione != null ? `S${c.sessione} · ` : ''}${escapeHtml(c.titolo)}</option>`).join('');
      $('punto-capitolo').value = p.capitolo_id || '';
      ctx.apriModal($('punto-modal'));
      $('punto-titolo').focus();
    };
    $('punto-form').addEventListener('submit', async e => {
      e.preventDefault();
      const payload = {
        mappa_id: mappa.id,
        x: pEdit.x, y: pEdit.y,
        titolo: $('punto-titolo').value.trim(),
        icona: document.querySelector('input[name="punto-icona"]:checked').value,
        colore: document.querySelector('input[name="punto-colore"]:checked').value,
        immagine: imgPunto.get(),
        descrizione: $('punto-descrizione').value.trim() || null,
        capitolo_id: $('punto-capitolo').value || null,
        nascosto: $('punto-nascosto').checked,
      };
      const { data, error } = pEdit.id
        ? await db().from('dnd_mappa_punti').update(payload).eq('id', pEdit.id).select().single()
        : await db().from('dnd_mappa_punti').insert(payload).select().single();
      if (error) { $('punto-error').textContent = error.message; return; }
      ctx.chiudiModal($('punto-modal'));
      if (pEdit.id) punti[punti.findIndex(x => x.id === pEdit.id)] = data;
      else punti.push(data);
      showToast(pEdit.id ? 'Luogo aggiornato.' : `"${data.titolo}" aggiunto alla mappa.`);
      DND.caricaIndice(ctx.campagna.id);
      selezione = { tipo: 'punto', id: data.id };
      ridisegna(vista());
    });
    $('punto-elimina').addEventListener('click', async () => {
      if (!pEdit?.id || !confirm(`Eliminare "${pEdit.titolo}"? Spariranno anche i percorsi che lo collegano.`)) return;
      const { error } = await db().from('dnd_mappa_punti').delete().eq('id', pEdit.id);
      if (error) { showToast(error.message, 'error'); return; }
      DND.rimuoviImmagini([pEdit.immagine]);
      ctx.chiudiModal($('punto-modal'));
      punti = punti.filter(x => x.id !== pEdit.id);
      percorsi = percorsi.filter(c => c.da_id !== pEdit.id && c.a_id !== pEdit.id);
      selezione = null;
      showToast('Luogo eliminato.');
      ridisegna(vista());
    });

    /* Percorso */
    let cEdit = null;
    apriModalePercorso = c => {
      cEdit = c;
      $('percorso-modal-title').textContent = c.id ? 'Modifica Percorso' : 'Nuovo Percorso';
      const opzioni = punti.slice().sort((a, b) => a.titolo.localeCompare(b.titolo))
        .map(p => `<option value="${p.id}">${escapeHtml(p.titolo)}</option>`).join('');
      $('percorso-da').innerHTML = opzioni;
      $('percorso-a').innerHTML = opzioni;
      $('percorso-da').value = c.da_id;
      $('percorso-a').value = c.a_id;
      $('percorso-distanza').value = c.distanza || '';
      $('percorso-tipo').value = c.tipo || 'strada';
      $('percorso-descrizione').value = c.descrizione || '';
      $('percorso-nascosto').checked = !!c.nascosto;
      $('percorso-error').textContent = '';
      $('percorso-elimina').classList.toggle('dnd-hidden', !c.id);
      ctx.apriModal($('percorso-modal'));
      $('percorso-distanza').focus();
    };
    $('percorso-form').addEventListener('submit', async e => {
      e.preventDefault();
      const payload = {
        mappa_id: mappa.id,
        da_id: $('percorso-da').value,
        a_id: $('percorso-a').value,
        distanza: $('percorso-distanza').value.trim() || null,
        tipo: $('percorso-tipo').value,
        descrizione: $('percorso-descrizione').value.trim() || null,
        nascosto: $('percorso-nascosto').checked,
      };
      if (payload.da_id === payload.a_id) { $('percorso-error').textContent = 'Partenza e arrivo devono essere luoghi diversi.'; return; }
      const { data, error } = cEdit.id
        ? await db().from('dnd_mappa_percorsi').update(payload).eq('id', cEdit.id).select().single()
        : await db().from('dnd_mappa_percorsi').insert(payload).select().single();
      if (error) { $('percorso-error').textContent = error.message; return; }
      ctx.chiudiModal($('percorso-modal'));
      if (cEdit.id) percorsi[percorsi.findIndex(x => x.id === cEdit.id)] = data;
      else percorsi.push(data);
      showToast(cEdit.id ? 'Percorso aggiornato.' : 'Percorso tracciato.');
      selezione = { tipo: 'percorso', id: data.id };
      ridisegna(vista());
    });
    $('percorso-elimina').addEventListener('click', async () => {
      if (!cEdit?.id || !confirm('Eliminare questo percorso?')) return;
      const { error } = await db().from('dnd_mappa_percorsi').delete().eq('id', cEdit.id);
      if (error) { showToast(error.message, 'error'); return; }
      ctx.chiudiModal($('percorso-modal'));
      percorsi = percorsi.filter(x => x.id !== cEdit.id);
      selezione = null;
      showToast('Percorso eliminato.');
      ridisegna(vista());
    });
  }

  return { render };
})();
