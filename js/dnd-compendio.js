/**
 * dnd-compendio.js — sezioni "Personaggi" (personaggi secondari incontrati)
 * e "Bestiario" (nemici) di dnd.html. Ricerca e filtri, scheda di
 * dettaglio (per i nemici in stile blocco statistiche), modifica da
 * Editor/Admin. Le voci "nascoste" le vede solo chi può modificare.
 * Dati: semmen.dnd_compendio (migrazione 013).
 */

const DNDCompendio = (function () {
  const db = () => SemmenAuth.db();

  const ATTEGGIAMENTI = {
    alleato:     { label: 'Alleato',     icon: 'fa-handshake' },
    neutrale:    { label: 'Neutrale',    icon: 'fa-scale-balanced' },
    ostile:      { label: 'Ostile',      icon: 'fa-hand-fist' },
    sconosciuto: { label: 'Sconosciuto', icon: 'fa-question' },
  };
  const STATI = {
    vivo:        'Vivo',
    morto:       'Morto',
    sconfitto:   'Sconfitto',
    scomparso:   'Scomparso',
    sconosciuto: 'Ignoto',
  };
  const TESTI = {
    personaggio: {
      titolo: 'Personaggi Incontrati', icon: 'fa-masks-theater', nuovo: 'Nuovo personaggio',
      vuoto: 'La compagnia non ha ancora fatto incontri degni di nota.',
      sottotitolo: 'Ruolo', sottotitoloPh: 'es. Oste del Corvo Ubriaco',
      filtri: [['tutti', 'Tutti'], ['alleato', 'Alleati'], ['neutrale', 'Neutrali'], ['ostile', 'Ostili']],
    },
    nemico: {
      titolo: 'Bestiario', icon: 'fa-dragon', nuovo: 'Nuova creatura',
      vuoto: 'Nessuna creatura ancora affrontata. Per ora.',
      sottotitolo: 'Tipo di creatura', sottotitoloPh: 'es. Non morto medio, legale malvagio',
      filtri: [['tutti', 'Tutti'], ['in-giro', 'Ancora in giro'], ['sconfitti', 'Sconfitti']],
    },
  };

  let ctx, root, tipo;
  let voci = [];
  let filtro = 'tutti';
  let cerca = '';

  async function render(container, context, t) {
    ctx = context;
    root = container;
    if (tipo !== t) { filtro = 'tutti'; cerca = ''; }
    tipo = t;
    assicuraModali();
    root.innerHTML = `<section class="dnd-section"><div class="dnd-empty">Consulto i registri...</div></section>`;

    const { data, error } = await db().from('dnd_compendio').select('*')
      .eq('campagna_id', ctx.campagna.id).eq('tipo', tipo).order('ordine').order('nome');
    if (error) {
      console.error('[Compendio]', error);
      root.innerHTML = `<section class="dnd-section"><div class="dnd-empty">Sezione non disponibile.
        Se sei l'amministratore, esegui supabase/migrations/013_dnd_mappe_compendio.sql.</div></section>`;
      return;
    }
    voci = data || [];
    disegna();
    // Arrivati da un link [[Nome]]: apri subito la voce
    const voce = ctx.focus && voci.find(v => v.id === ctx.focus);
    if (voce) apriDettaglio(voce);
  }

  const sconfitto = v => ['morto', 'sconfitto'].includes(v.stato);

  function filtrate() {
    const q = cerca.trim().toLowerCase();
    return voci.filter(v => {
      if (q && ![v.nome, v.sottotitolo, v.luogo].some(x => (x || '').toLowerCase().includes(q))) return false;
      if (filtro === 'tutti') return true;
      if (filtro === 'sconfitti') return sconfitto(v);
      if (filtro === 'in-giro') return !sconfitto(v);
      return v.atteggiamento === filtro;
    });
  }

  function disegna() {
    const T = TESTI[tipo];
    root.innerHTML = `
      <section class="dnd-section">
        <div class="dnd-section__head">
          <h2 class="dnd-section__title"><i class="fa-solid ${T.icon}" aria-hidden="true"></i>${T.titolo}</h2>
          ${ctx.canEdit ? `<button type="button" class="btn btn--outline" data-nuovo><i class="fa-solid fa-plus" aria-hidden="true"></i>${T.nuovo}</button>` : ''}
        </div>
        ${voci.length ? `
          <div class="dnd-filtri">
            <label class="dnd-cerca">
              <i class="fa-solid fa-magnifying-glass" aria-hidden="true"></i>
              <input type="search" class="form-input" placeholder="Cerca per nome, ruolo o luogo" value="${escapeHtml(cerca)}" aria-label="Cerca">
            </label>
            <div class="dnd-chips" role="group" aria-label="Filtra">
              ${T.filtri.map(([k, l]) => `<button type="button" data-filtro="${k}" class="${filtro === k ? 'active' : ''}" aria-pressed="${filtro === k}">${l}</button>`).join('')}
            </div>
          </div>
          <div class="${tipo === 'nemico' ? 'dnd-bestiario' : 'dnd-incontri'}" id="dnd-compendio-grid"></div>`
        : `<div class="dnd-empty">${T.vuoto}</div>`}
      </section>`;

    root.querySelector('[data-nuovo]')?.addEventListener('click', () => apriModifica(null));
    root.querySelector('input[type="search"]')?.addEventListener('input', e => { cerca = e.target.value; griglia(); });
    root.querySelectorAll('[data-filtro]').forEach(b => b.addEventListener('click', () => {
      filtro = b.dataset.filtro;
      root.querySelectorAll('[data-filtro]').forEach(x => {
        x.classList.toggle('active', x === b);
        x.setAttribute('aria-pressed', x === b);
      });
      griglia();
    }));
    if (voci.length) griglia();
  }

  function griglia() {
    const grid = document.getElementById('dnd-compendio-grid');
    const lista = filtrate();
    grid.innerHTML = lista.length
      ? lista.map(tipo === 'nemico' ? cartaNemico : cartaPersonaggio).join('')
      : `<div class="dnd-empty" style="grid-column:1/-1;">Nessun risultato.</div>`;
    grid.querySelectorAll('[data-voce]').forEach(el => el.addEventListener('click', () => apriDettaglio(voci.find(v => v.id === el.dataset.voce))));
  }

  const immagine = (v, icon) => v.immagine
    ? `<img src="${escapeHtml(v.immagine)}" alt="${escapeHtml(v.nome)}" loading="lazy">`
    : `<span class="dnd-voce__placeholder"><i class="fa-solid ${icon}" aria-hidden="true"></i></span>`;

  function cartaPersonaggio(v) {
    const a = ATTEGGIAMENTI[v.atteggiamento];
    return `
      <button type="button" class="dnd-incontro dnd-incontro--${v.atteggiamento} ${sconfitto(v) ? 'is-caduto' : ''}" data-voce="${v.id}">
        <span class="dnd-incontro__img">${immagine(v, 'fa-user')}</span>
        <span class="dnd-incontro__body">
          <span class="dnd-incontro__nome">${escapeHtml(v.nome)}</span>
          ${v.sottotitolo ? `<span class="dnd-incontro__ruolo">${escapeHtml(v.sottotitolo)}</span>` : ''}
          <span class="dnd-incontro__tags">
            <span class="dnd-badge dnd-badge--${v.atteggiamento}"><i class="fa-solid ${a.icon}" aria-hidden="true"></i>${a.label}</span>
            ${v.stato !== 'vivo' ? `<span class="dnd-badge">${STATI[v.stato]}</span>` : ''}
            ${v.nascosto ? '<span class="dnd-tag-nascosto">nascosto</span>' : ''}
          </span>
          ${v.luogo ? `<span class="dnd-incontro__luogo"><i class="fa-solid fa-location-dot" aria-hidden="true"></i>${escapeHtml(v.luogo)}</span>` : ''}
        </span>
      </button>`;
  }

  function cartaNemico(v) {
    return `
      <button type="button" class="dnd-mostro ${sconfitto(v) ? 'is-sconfitto' : ''}" data-voce="${v.id}">
        <span class="dnd-mostro__img">${immagine(v, 'fa-dragon')}
          ${v.grado_sfida ? `<span class="dnd-mostro__gs" title="Grado di sfida">GS ${escapeHtml(v.grado_sfida)}</span>` : ''}
          ${sconfitto(v) ? `<span class="dnd-mostro__stamp">${STATI[v.stato]}</span>` : ''}
        </span>
        <span class="dnd-mostro__body">
          <span class="dnd-mostro__nome">${escapeHtml(v.nome)}</span>
          ${v.sottotitolo ? `<span class="dnd-mostro__tipo">${escapeHtml(v.sottotitolo)}</span>` : ''}
          <span class="dnd-mostro__stats">
            ${v.classe_armatura != null ? `<span title="Classe Armatura"><i class="fa-solid fa-shield" aria-hidden="true"></i>${v.classe_armatura}</span>` : ''}
            ${v.punti_ferita ? `<span title="Punti Ferita"><i class="fa-solid fa-heart" aria-hidden="true"></i>${escapeHtml(v.punti_ferita.split(' ')[0])}</span>` : ''}
            ${v.sconfitti ? `<span title="Abbattuti dalla compagnia"><i class="fa-solid fa-skull" aria-hidden="true"></i>×${v.sconfitti}</span>` : ''}
            ${v.nascosto ? '<span class="dnd-tag-nascosto">nascosto</span>' : ''}
          </span>
        </span>
      </button>`;
  }

  /* ── Dettaglio ──────────────────────────────────────────────── */
  function statBlock(v) {
    const hasCar = DND.CARATTERISTICHE.some(c => v[c.key] != null);
    const riga = (label, val) => val != null && val !== '' ? `<p><strong>${label}</strong> ${escapeHtml(val)}</p>` : '';
    const base = [riga('Classe Armatura', v.classe_armatura), riga('Punti Ferita', v.punti_ferita), riga('Velocità', v.velocita)].join('');
    if (!base && !hasCar && !v.grado_sfida) return '';
    return `
      <div class="dnd-statblock">
        ${base ? `<hr class="dnd-statblock__rule">${base}` : ''}
        ${hasCar ? `
          <hr class="dnd-statblock__rule">
          <div class="dnd-statblock__car">
            ${DND.CARATTERISTICHE.map(c => `<div><strong>${c.abbr}</strong>${v[c.key] != null
              ? `${v[c.key]} (${DND.fmtMod(DND.mod(v[c.key]))})` : '—'}</div>`).join('')}
          </div>` : ''}
        ${v.grado_sfida ? `<hr class="dnd-statblock__rule"><p><strong>Grado di Sfida</strong> ${escapeHtml(v.grado_sfida)}</p>` : ''}
        <hr class="dnd-statblock__rule">
      </div>`;
  }

  function apriDettaglio(v) {
    const modal = document.getElementById('voce-dettaglio');
    const cap = v.capitolo_id && ctx.capitoli.find(c => c.id === v.capitolo_id);
    const a = ATTEGGIAMENTI[v.atteggiamento];
    const box = (titolo, testo) => testo ? `<h4 class="dnd-dettaglio__h">${titolo}</h4><div class="dnd-testo">${DND.md(testo)}</div>` : '';

    modal.querySelector('.dnd-dettaglio').innerHTML = `
      <div class="dnd-dettaglio__head">
        ${v.immagine ? `<img class="dnd-dettaglio__img" src="${escapeHtml(v.immagine)}" alt="${escapeHtml(v.nome)}" data-zoom>` : ''}
        <div>
          <h2 class="dnd-dettaglio__nome">${escapeHtml(v.nome)}</h2>
          ${v.sottotitolo ? `<p class="dnd-dettaglio__sub">${escapeHtml(v.sottotitolo)}</p>` : ''}
          <p class="dnd-incontro__tags" style="margin-top:0.6rem;">
            ${tipo === 'personaggio' ? `<span class="dnd-badge dnd-badge--${v.atteggiamento}"><i class="fa-solid ${a.icon}" aria-hidden="true"></i>${a.label}</span>` : ''}
            <span class="dnd-badge">${STATI[v.stato]}</span>
            ${v.sconfitti ? `<span class="dnd-badge"><i class="fa-solid fa-skull" aria-hidden="true"></i>Abbattuti: ${v.sconfitti}</span>` : ''}
            ${v.nascosto ? '<span class="dnd-tag-nascosto">nascosto ai giocatori</span>' : ''}
          </p>
          ${v.luogo ? `<p class="dnd-dettaglio__meta"><i class="fa-solid fa-location-dot" aria-hidden="true"></i>${escapeHtml(v.luogo)}</p>` : ''}
          ${cap ? `<p class="dnd-dettaglio__meta"><i class="fa-solid fa-scroll" aria-hidden="true"></i>Prima apparizione:
            <a href="#${ctx.campagna.id}/cronaca" data-capitolo="${cap.id}">${escapeHtml(cap.titolo)}</a></p>` : ''}
        </div>
      </div>
      ${statBlock(v)}
      ${box(tipo === 'nemico' ? 'Descrizione' : 'Chi è', v.descrizione)}
      ${box(tipo === 'nemico' ? 'Azioni e Capacità' : 'Capacità', v.azioni)}
      ${box(tipo === 'nemico' ? 'Debolezze scoperte' : 'Segreti scoperti', v.debolezze)}
      ${DND.htmlCitatoIn(v.nome)}
      ${ctx.canEdit || (tipo === 'nemico' && ctx.giocaCampagna) ? `
        <div class="dnd-capitolo__actions">
          ${ctx.canEdit ? `<button type="button" class="btn btn--outline" data-modifica><i class="fa-solid fa-pen" aria-hidden="true"></i>Modifica</button>` : ''}
          ${tipo === 'nemico' ? `<button type="button" class="btn btn--outline" data-abbattuto="1"><i class="fa-solid fa-skull" aria-hidden="true"></i>+1 abbattuto</button>
            ${v.sconfitti ? `<button type="button" class="btn btn--ghost" data-abbattuto="-1" title="Correggi il conteggio">−1</button>` : ''}` : ''}
          ${ctx.canEdit ? `<button type="button" class="btn btn--ghost" data-elimina><i class="fa-solid fa-trash" aria-hidden="true"></i>Elimina</button>` : ''}
        </div>` : ''}`;

    const d = modal.querySelector('.dnd-dettaglio');
    d.querySelectorAll('[data-zoom], .dnd-testo img').forEach(img => img.addEventListener('click', () => DND.apriLightbox(img.src, img.alt)));
    d.querySelector('[data-capitolo]')?.addEventListener('click', () => {
      ctx.chiudiModal(modal);
      setTimeout(() => document.getElementById(`capitolo-${cap.id}`)?.scrollIntoView({ behavior: 'smooth' }), 150);
    });
    d.querySelectorAll('.dnd-citato a, .dnd-testo a.dnd-link').forEach(a => a.addEventListener('click', () => ctx.chiudiModal(modal)));
    d.querySelector('[data-modifica]')?.addEventListener('click', () => { ctx.chiudiModal(modal); apriModifica(v); });
    d.querySelector('[data-elimina]')?.addEventListener('click', () => elimina(v));
    // Il conteggio lo aggiorna il database: due clic contemporanei contano entrambi
    d.querySelectorAll('[data-abbattuto]').forEach(btn => btn.addEventListener('click', async () => {
      const { data, error } = await db().rpc('dnd_compendio_abbattuto', { p_id: v.id, p_delta: Number(btn.dataset.abbattuto) });
      if (error) { showToast(error.message, 'error'); return; }
      v.sconfitti = data;
      showToast(`${v.nome}: ${v.sconfitti} abbattuti.`);
      apriDettaglio(v);
      griglia();
    }));
    ctx.apriModal(modal);
  }

  async function elimina(v) {
    if (!confirm(`Eliminare "${v.nome}"? L'azione è irreversibile.`)) return;
    const { error } = await db().from('dnd_compendio').delete().eq('id', v.id);
    if (error) { showToast(error.message, 'error'); return; }
    DND.rimuoviImmagini([v.immagine, ...DND.immaginiNelTesto(v.descrizione)]);
    ctx.chiudiModal(document.getElementById('voce-dettaglio'));
    voci = voci.filter(x => x !== v);
    showToast(`"${v.nome}" eliminato.`);
    disegna();
  }

  /* ── Modifica ───────────────────────────────────────────────── */
  let apriModifica = () => {};

  function assicuraModali() {
    if (document.getElementById('voce-modal')) return;
    document.body.insertAdjacentHTML('beforeend', `
      <div class="modal-overlay hidden" id="voce-dettaglio">
        <div class="modal-box dnd-modal dnd-modal--pergamena">
          <button class="modal-box__close" data-close aria-label="Chiudi" type="button">&times;</button>
          <div class="dnd-dettaglio"></div>
        </div>
      </div>

      <div class="modal-overlay hidden" id="voce-modal">
        <div class="modal-box dnd-modal">
          <button class="modal-box__close" data-close aria-label="Chiudi" type="button">&times;</button>
          <h2 class="pw-box__title" id="voce-modal-title">Nuova voce</h2>
          <form id="voce-form">
            <div class="dnd-form-grid">
              <div class="form-group">
                <label class="form-label" for="voce-nome">Nome <span class="required">*</span></label>
                <input type="text" id="voce-nome" class="form-input" required>
              </div>
              <div class="form-group">
                <label class="form-label" for="voce-sottotitolo" id="voce-sottotitolo-label">Ruolo</label>
                <input type="text" id="voce-sottotitolo" class="form-input">
              </div>
              <div class="form-group dnd-span-all">
                <label class="form-label" for="voce-immagine-file">Immagine</label>
                <div class="dnd-img-field">
                  <img class="dnd-img-field__preview" id="voce-immagine-preview" alt="">
                  <div class="dnd-img-field__inputs">
                    <input type="file" id="voce-immagine-file" class="form-input" accept="image/*">
                    <input type="text" id="voce-immagine" class="form-input" placeholder="oppure incolla un URL" aria-label="Indirizzo (URL) dell'immagine" style="margin-top:0.5rem;">
                  </div>
                </div>
              </div>
              <div class="form-group">
                <label class="form-label" for="voce-atteggiamento">Atteggiamento verso la compagnia</label>
                <select id="voce-atteggiamento" class="form-select">
                  ${Object.entries(ATTEGGIAMENTI).map(([k, a]) => `<option value="${k}">${a.label}</option>`).join('')}
                </select>
              </div>
              <div class="form-group">
                <label class="form-label" for="voce-stato">Stato</label>
                <select id="voce-stato" class="form-select">
                  ${Object.entries(STATI).map(([k, l]) => `<option value="${k}">${l}</option>`).join('')}
                </select>
              </div>
              <div class="form-group">
                <label class="form-label" for="voce-luogo">Dove è stato incontrato</label>
                <input type="text" id="voce-luogo" class="form-input">
              </div>
              <div class="form-group">
                <label class="form-label" for="voce-capitolo">Prima apparizione (capitolo)</label>
                <select id="voce-capitolo" class="form-select"></select>
              </div>
              <div class="form-group dnd-span-all">
                <label class="form-label" for="voce-descrizione">Descrizione (markdown)</label>
                <textarea id="voce-descrizione" class="form-textarea" rows="4"></textarea>
              </div>
            </div>

            <details class="dnd-fieldset dnd-details" id="voce-stat-details">
              <summary>Statistiche (facoltative)</summary>
              <div class="dnd-form-grid dnd-form-grid--3" style="margin-top:1rem;">
                <div class="form-group">
                  <label class="form-label" for="voce-gs">Grado di Sfida</label>
                  <input type="text" id="voce-gs" class="form-input" placeholder="es. 1/4">
                </div>
                <div class="form-group">
                  <label class="form-label" for="voce-ca">Classe Armatura</label>
                  <input type="number" id="voce-ca" class="form-input" min="0">
                </div>
                <div class="form-group">
                  <label class="form-label" for="voce-pf">Punti Ferita</label>
                  <input type="text" id="voce-pf" class="form-input" placeholder="es. 45 (6d10+12)">
                </div>
                <div class="form-group">
                  <label class="form-label" for="voce-velocita">Velocità</label>
                  <input type="text" id="voce-velocita" class="form-input" placeholder="es. 9 m, volare 18 m">
                </div>
                <div class="form-group">
                  <label class="form-label" for="voce-sconfitti">Abbattuti dalla compagnia</label>
                  <input type="number" id="voce-sconfitti" class="form-input" min="0" value="0">
                </div>
              </div>
              <div class="dnd-form-grid dnd-form-grid--6" id="voce-car"></div>
              <div class="dnd-form-grid">
                <div class="form-group">
                  <label class="form-label" for="voce-azioni">Azioni e capacità (markdown)</label>
                  <textarea id="voce-azioni" class="form-textarea" rows="4"></textarea>
                </div>
                <div class="form-group">
                  <label class="form-label" for="voce-debolezze" id="voce-debolezze-label">Debolezze scoperte (markdown)</label>
                  <textarea id="voce-debolezze" class="form-textarea" rows="4"></textarea>
                </div>
              </div>
            </details>

            <div class="dnd-form-grid">
              <div class="form-group">
                <label class="form-label" for="voce-ordine">Ordine</label>
                <input type="number" id="voce-ordine" class="form-input" step="10" value="0">
              </div>
              <div class="form-group" style="align-self:center;">
                <label class="form-checkbox">
                  <input type="checkbox" id="voce-nascosto">
                  <span class="form-checkbox__label">Nascosto ai giocatori (non ancora incontrato)</span>
                </label>
              </div>
            </div>
            <p class="pw-box__error" id="voce-error"></p>
            <div class="dnd-modal__actions">
              <button type="submit" class="btn btn--primary"><i class="fa-solid fa-floppy-disk" aria-hidden="true"></i>Salva</button>
              <button type="button" class="btn btn--ghost" data-close>Annulla</button>
            </div>
          </form>
        </div>
      </div>`);

    ['voce-dettaglio', 'voce-modal'].forEach(id => {
      const o = document.getElementById(id);
      o.querySelectorAll('[data-close]').forEach(b => b.addEventListener('click', () => ctx.chiudiModal(o)));
      o.addEventListener('mousedown', e => { if (e.target === o) ctx.chiudiModal(o); });
    });
    document.addEventListener('keydown', e => {
      if (e.key !== 'Escape') return;
      ['voce-dettaglio', 'voce-modal'].forEach(id => ctx.chiudiModal(document.getElementById(id)));
    });

    document.getElementById('voce-car').innerHTML = DND.CARATTERISTICHE.map(c => `
      <div class="form-group">
        <label class="form-label" for="voce-car-${c.key}" title="${c.label}">${c.abbr}</label>
        <input type="number" id="voce-car-${c.key}" class="form-input" min="1" max="30">
      </div>`).join('');

    const el = id => document.getElementById(`voce-${id}`);
    const img = ctx.campoImmagine('voce');
    const num = v => (v === '' ? null : Number(v));
    let editing = null;

    apriModifica = v => {
      editing = v;
      const T = TESTI[tipo];
      el('modal-title').textContent = v ? `Modifica: ${v.nome}` : T.nuovo;
      el('sottotitolo-label').textContent = T.sottotitolo;
      el('sottotitolo').placeholder = T.sottotitoloPh;
      el('debolezze-label').textContent = tipo === 'nemico' ? 'Debolezze scoperte (markdown)' : 'Segreti scoperti (markdown)';
      el('nome').value = v?.nome || '';
      el('sottotitolo').value = v?.sottotitolo || '';
      el('atteggiamento').value = v?.atteggiamento || (tipo === 'nemico' ? 'ostile' : 'neutrale');
      el('stato').value = v?.stato || 'vivo';
      el('luogo').value = v?.luogo || '';
      el('descrizione').value = v?.descrizione || '';
      el('gs').value = v?.grado_sfida || '';
      el('ca').value = v?.classe_armatura ?? '';
      el('pf').value = v?.punti_ferita || '';
      el('velocita').value = v?.velocita || '';
      el('sconfitti').value = v?.sconfitti ?? 0;
      el('azioni').value = v?.azioni || '';
      el('debolezze').value = v?.debolezze || '';
      el('ordine').value = v?.ordine ?? (Math.max(0, ...voci.map(x => x.ordine)) + 10);
      el('nascosto').checked = !!v?.nascosto;
      DND.CARATTERISTICHE.forEach(c => { el(`car-${c.key}`).value = v?.[c.key] ?? ''; });
      el('capitolo').innerHTML = `<option value="">— Nessuno —</option>` +
        ctx.capitoli.map(c => `<option value="${c.id}">${c.sessione != null ? `S${c.sessione} · ` : ''}${escapeHtml(c.titolo)}</option>`).join('');
      el('capitolo').value = v?.capitolo_id || '';
      // Per i nemici le statistiche sono il punto: aperte di base
      el('stat-details').open = tipo === 'nemico';
      el('error').textContent = '';
      img.set(v?.immagine);
      ctx.apriModal(el('modal'));
      el('nome').focus();
    };

    el('form').addEventListener('submit', async e => {
      e.preventDefault();
      const payload = {
        campagna_id: ctx.campagna.id,
        tipo,
        nome: el('nome').value.trim(),
        sottotitolo: el('sottotitolo').value.trim() || null,
        immagine: img.get(),
        atteggiamento: el('atteggiamento').value,
        stato: el('stato').value,
        luogo: el('luogo').value.trim() || null,
        capitolo_id: el('capitolo').value || null,
        descrizione: el('descrizione').value.trim() || null,
        grado_sfida: el('gs').value.trim() || null,
        classe_armatura: num(el('ca').value),
        punti_ferita: el('pf').value.trim() || null,
        velocita: el('velocita').value.trim() || null,
        sconfitti: Number(el('sconfitti').value) || 0,
        azioni: el('azioni').value.trim() || null,
        debolezze: el('debolezze').value.trim() || null,
        ordine: Number(el('ordine').value) || 0,
        nascosto: el('nascosto').checked,
        updated_at: new Date().toISOString(),
      };
      DND.CARATTERISTICHE.forEach(c => { payload[c.key] = num(el(`car-${c.key}`).value); });

      const { data, error } = editing
        ? await db().from('dnd_compendio').update(payload).eq('id', editing.id).select().single()
        : await db().from('dnd_compendio').insert(payload).select().single();
      if (error) { el('error').textContent = error.message; return; }
      ctx.chiudiModal(el('modal'));
      if (editing) Object.assign(editing, data); else voci.push(data);
      voci.sort((a, b) => a.ordine - b.ordine || a.nome.localeCompare(b.nome));
      showToast(editing ? `"${data.nome}" aggiornato.` : `"${data.nome}" aggiunto.`);
      DND.caricaIndice(ctx.campagna.id);
      disegna();
      apriDettaglio(editing || data);
    });
  }

  return { render };
})();
