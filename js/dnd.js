/**
 * dnd.js — pagina D&D: campagne, compagnia (schede) e cronaca a capitoli.
 * Editor/Admin modificano tutto direttamente da qui (modali); le schede
 * complete si aprono e si modificano in dnd-scheda.html.
 * Dati: tabelle semmen.dnd_* (migrazione 012).
 */

(function () {
  const db = () => SemmenAuth.db();

  const tabsEl      = document.getElementById('dnd-campagne-tabs');
  const contenutoEl = document.getElementById('dnd-contenuto');
  const toolbarEl   = document.getElementById('dnd-toolbar-editor');
  const btnModCamp  = document.getElementById('dnd-modifica-campagna');

  let profile    = null;
  let isEditor   = false;    // Editor/Admin del sito: crea ed elimina campagne
  let canEdit    = false;    // gestisce la campagna corrente: Editor/Admin o il suo Master
  let campagne   = [];
  let corrente   = null;     // campagna selezionata
  let personaggi = [];
  let capitoli   = [];
  let nomi       = {};
  let directory  = [];
  let sezione    = 'compagnia';

  const SEZIONI = [
    { key: 'compagnia', label: 'Compagnia', icon: 'fa-shield-halved' },
    { key: 'tavolo',    label: 'Tavolo',    icon: 'fa-dice' },
    { key: 'cronaca',   label: 'Cronaca',   icon: 'fa-scroll' },
    { key: 'cronologia', label: 'Cronologia', icon: 'fa-timeline' },
    { key: 'mappa',     label: 'Mappa',     icon: 'fa-map' },
    { key: 'personaggi', label: 'Personaggi', icon: 'fa-masks-theater' },
    { key: 'bestiario', label: 'Bestiario', icon: 'fa-dragon' },
    { key: 'tesoro',    label: 'Tesoro',    icon: 'fa-coins' },
  ];
  // "#<campagna>/<sezione>/<voce>": la voce (facoltativa) è quella da aprire,
  // ed è il formato dei link [[Nome]] scritti nei testi
  const leggiHash = () => {
    const [id, sez, focus] = location.hash.slice(1).split('/');
    const valida = SEZIONI.some(x => x.key === sez);
    return { id, sez: valida ? sez : null, focus: valida ? focus || null : null };
  };

  /* ── Avvio ──────────────────────────────────────────────────── */
  document.addEventListener('DOMContentLoaded', async () => {
    if (!SemmenAuth.configured) {
      contenutoEl.innerHTML = `<div class="dnd-empty">Supabase non è ancora configurato per questo sito.</div>`;
      return;
    }

    profile = await SemmenAuth.getProfile();
    isEditor = DND.isEditor(profile);

    const { data, error } = await db().from('dnd_campagne').select('*')
      .order('ordine').order('created_at');
    if (error) {
      console.error('[D&D] campagne:', error);
      contenutoEl.innerHTML = `<div class="dnd-empty">Impossibile caricare le campagne.
        Se sei l'amministratore, esegui supabase/migrations/012_notifiche_e_dnd.sql.</div>`;
      return;
    }
    campagne = data || [];
    // Editor e Master vedono la barra degli strumenti; solo gli Editor creano campagne
    const masterDiQualcosa = !!profile && campagne.some(c => c.master_id === profile.id);
    if (isEditor || masterDiQualcosa) {
      toolbarEl.classList.remove('dnd-hidden');
      document.getElementById('dnd-nuova-campagna').classList.toggle('dnd-hidden', !isEditor);
      directory = await DND.directory();
    }
    nomi = await DND.nomiUtenti();

    const h = leggiHash();
    if (h.sez) sezione = h.sez;
    const daHash = campagne.find(c => c.id === h.id);
    await seleziona(daHash || campagne.find(c => !c.conclusa) || campagne[0] || null, h.focus);
  });

  window.addEventListener('hashchange', () => {
    const h = leggiHash();
    const c = campagne.find(x => x.id === h.id);
    if (c && c !== corrente) { if (h.sez) sezione = h.sez; seleziona(c, h.focus); return; }
    if (h.sez && (h.sez !== sezione || h.focus)) apriSezione(h.sez, true, h.focus);
  });

  function renderTabs() {
    tabsEl.innerHTML = campagne.length > 1 ? campagne.map(c => `
      <button type="button" data-id="${c.id}" class="${c === corrente ? 'active' : ''}">
        ${escapeHtml(c.titolo)}${c.conclusa ? ' ✓' : ''}
      </button>`).join('') : '';
    tabsEl.querySelectorAll('button').forEach(b => {
      b.addEventListener('click', () => seleziona(campagne.find(c => c.id === b.dataset.id)));
    });
    btnModCamp.classList.toggle('dnd-hidden', !corrente || !gestisce(corrente));
  }

  const gestisce = c => isEditor || (!!profile && !!c && c.master_id === profile.id);

  async function seleziona(campagna, focus) {
    corrente = campagna;
    canEdit = gestisce(campagna);
    renderTabs();
    if (!campagna) {
      contenutoEl.innerHTML = `<div class="dnd-empty" style="margin-top:2rem;">
        Nessuna campagna ancora iniziata.${isEditor ? '<br>Creane una con il pulsante <strong>Nuova campagna</strong>.' : '<br>I dadi attendono.'}
      </div>`;
      return;
    }
    aggiornaHash();

    const [pgRes, linkRes, capRes] = await Promise.all([
      // Tutta la riga: condizioni e modificatori servono anche al Tavolo (iniziativa)
      db().from('dnd_personaggi').select('*')
        .eq('campagna_id', campagna.id).order('ordine').order('nome'),
      // Solo i collegamenti delle schede di questa campagna
      db().from('dnd_personaggio_utenti').select('personaggio_id, user_id, dnd_personaggi!inner(campagna_id)')
        .eq('dnd_personaggi.campagna_id', campagna.id),
      db().from('dnd_capitoli').select('*, dnd_capitolo_immagini(id, url, didascalia, ordine)')
        .eq('campagna_id', campagna.id).order('ordine').order('sessione').order('created_at'),
    ]);
    const errore = pgRes.error || linkRes.error || capRes.error;
    if (errore) {
      console.error('[D&D]', errore);
      showToast(`Parte della campagna non si è caricata: ${errore.message}`, 'error');
    }
    // L'indice dei collegamenti [[Nome]] riusa i capitoli appena scaricati
    await DND.caricaIndice(campagna.id, capRes.data || []);

    const giocatori = {};
    (linkRes.data || []).forEach(l => (giocatori[l.personaggio_id] ||= []).push(l.user_id));
    personaggi = (pgRes.data || []).map(p => ({ ...p, giocatori: giocatori[p.id] || [] }));
    capitoli = capRes.data || [];
    render(focus);
  }

  /* ── Render ─────────────────────────────────────────────────── */
  function render(focus) {
    const c = corrente;
    const master = c.master_id ? nomi[c.master_id] : c.master_nome;
    const pg  = personaggi.filter(p => !p.png);
    const png = personaggi.filter(p => p.png);

    contenutoEl.innerHTML = `
      <article class="dnd-campagna" data-reveal>
        <div class="dnd-campagna__cover" ${c.immagine ? `style="background-image:url('${encodeURI(c.immagine)}')"` : ''}>
          <div class="dnd-campagna__heading">
            <h2 class="dnd-campagna__title">${escapeHtml(c.titolo)}</h2>
            ${c.sottotitolo ? `<p class="dnd-campagna__sub">${escapeHtml(c.sottotitolo)}</p>` : ''}
            <div class="dnd-campagna__meta">
              ${master ? `<span><i class="fa-solid fa-dragon" aria-hidden="true"></i>Master: ${c.master_id ? `<a class="link-profilo" href="profilo.html?id=${c.master_id}">${escapeHtml(master)}</a>` : escapeHtml(master)}</span>` : ''}
              <span><i class="fa-solid fa-users" aria-hidden="true"></i>${pg.length} avventurieri</span>
              <span><i class="fa-solid fa-book-open" aria-hidden="true"></i>${capitoli.length} capitoli</span>
              <span><i class="fa-solid ${c.conclusa ? 'fa-flag-checkered' : 'fa-fire'}" aria-hidden="true"></i>${c.conclusa ? 'Conclusa' : 'In corso'}</span>
            </div>
          </div>
        </div>
        ${c.descrizione ? `<div class="dnd-campagna__body">${DND.md(c.descrizione)}</div>` : ''}
      </article>

      <div id="dnd-sessione"></div>

      <nav class="dnd-sezioni" id="dnd-sezioni" aria-label="Sezioni della campagna">
        ${SEZIONI.map(x => `
          <button type="button" data-sez="${x.key}" class="${x.key === sezione ? 'active' : ''}" ${x.key === sezione ? 'aria-current="page"' : ''}>
            <i class="fa-solid ${x.icon}" aria-hidden="true"></i><span>${x.label}</span>
          </button>`).join('')}
      </nav>
      <div id="dnd-pannello"></div>`;

    contenutoEl.querySelectorAll('[data-sez]').forEach(b => {
      b.addEventListener('click', () => apriSezione(b.dataset.sez, true));
    });
    // Le sezioni create dopo il caricamento vanno rese visibili (animazione data-reveal)
    contenutoEl.querySelectorAll('[data-reveal]').forEach(el => el.classList.add('revealed', 'is-visible'));
    DNDSessione.render(document.getElementById('dnd-sessione'), ctx());
    apriSezione(sezione, !!focus, focus);
  }

  function aggiornaHash() {
    const h = `#${corrente.id}${sezione !== 'compagnia' ? '/' + sezione : ''}`;
    if (location.hash !== h) history.replaceState(null, '', h);
  }

  // Contesto condiviso con i moduli Mappa e Compendio
  const ctx = (focus = null) => ({
    campagna: corrente, canEdit, isEditor, profile, capitoli, personaggi, nomi, focus,
    // Il Master (o un Admin, o un Editor se non c'è Master) vede i contenuti nascosti
    vedeSegreti: !!profile && (profile.role === 'admin' || corrente.master_id === profile.id || (!corrente.master_id && isEditor)),
    // Chi gioca nella campagna (o ne è il Master) può aggiornare il tesoro
    giocaCampagna: !!profile && (corrente.master_id === profile.id || personaggi.some(p => p.giocatori.includes(profile.id))),
    campoImmagine, apriModal, chiudiModal,
  });

  function apriSezione(key, scorri, focus) {
    sezione = key;
    aggiornaHash();
    contenutoEl.querySelectorAll('[data-sez]').forEach(b => {
      const on = b.dataset.sez === key;
      b.classList.toggle('active', on);
      if (on) b.setAttribute('aria-current', 'page'); else b.removeAttribute('aria-current');
      // Su schermi stretti le linguette scorrono: centra quella attiva
      if (on) b.parentElement.scrollLeft = b.offsetLeft - (b.parentElement.clientWidth - b.offsetWidth) / 2;
    });
    const pannello = document.getElementById('dnd-pannello');
    const pg  = personaggi.filter(p => !p.png);
    const png = personaggi.filter(p => p.png);
    const c = corrente;
    if (key === 'compagnia') pannello.innerHTML = `      <section class="dnd-section">
        <div class="dnd-section__head">
          <h2 class="dnd-section__title"><i class="fa-solid fa-shield-halved" aria-hidden="true"></i>La Compagnia</h2>
          ${canEdit ? `<a class="btn btn--outline" href="dnd-scheda.html?nuovo=${c.id}"><i class="fa-solid fa-user-plus" aria-hidden="true"></i>Nuovo personaggio</a>` : ''}
        </div>
        ${pg.length ? `<div class="dnd-party">${pg.map(cartaPersonaggio).join('')}</div>`
                    : `<div class="dnd-empty">Nessun avventuriero si è ancora unito alla compagnia.</div>`}
        ${png.length ? `
          <p class="dnd-subtitle">Personaggi non giocanti</p>
          <div class="dnd-party">${png.map(cartaPersonaggio).join('')}</div>` : ''}
      </section>`;
    else if (key === 'cronaca') pannello.innerHTML = `      <section class="dnd-section">
        <div class="dnd-section__head">
          <h2 class="dnd-section__title"><i class="fa-solid fa-scroll" aria-hidden="true"></i>La Cronaca</h2>
          ${canEdit ? `<button type="button" class="btn btn--outline" id="dnd-nuovo-capitolo"><i class="fa-solid fa-feather" aria-hidden="true"></i>Nuovo capitolo</button>` : ''}
        </div>
        ${capitoli.length ? `<div class="dnd-cronaca">${capitoli.map(articoloCapitolo).join('')}</div>`
                         : `<div class="dnd-empty">Le gesta di questa compagnia non sono ancora state messe per iscritto.</div>`}
      </section>`;
    else if (key === 'mappa') DNDMappa.render(pannello, ctx(focus));
    else if (key === 'cronologia') DNDCronologia.render(pannello, ctx(focus));
    else if (key === 'tesoro') DNDTesoro.render(pannello, ctx());
    else if (key === 'tavolo') DNDTavolo.render(pannello, ctx());
    else DNDCompendio.render(pannello, ctx(focus), key === 'bestiario' ? 'nemico' : 'personaggio');

    if (key === 'compagnia' || key === 'cronaca') bindContenuto();
    // Link a un capitolo preciso: aprilo per intero e portalo in vista
    if (key === 'cronaca' && focus) {
      const art = document.getElementById(`capitolo-${focus}`);
      if (art) {
        art.querySelector('[data-espandi]')?.click();
        setTimeout(() => art.scrollIntoView({ behavior: 'smooth', block: 'start' }), 60);
        return;
      }
    }
    pannello.querySelectorAll('[data-reveal]').forEach(el => el.classList.add('revealed', 'is-visible'));
    if (scorri) document.getElementById('dnd-sezioni').scrollIntoView({ behavior: 'smooth', block: 'start' });
  }

  function cartaPersonaggio(p) {
    const mio = profile && p.giocatori.includes(profile.id);
    const hp = p.pf_massimi ? Math.max(0, Math.min(100, Math.round(100 * (p.pf_attuali ?? p.pf_massimi) / p.pf_massimi))) : null;
    const stato = p.stato !== 'attivo' ? DND.STATI[p.stato] : null;
    const nomiGiocatori = p.giocatori.map(id => nomi[id]).filter(Boolean);
    return `
      <a class="dnd-card ${p.stato === 'caduto' ? 'dnd-card--caduto' : ''}" href="dnd-scheda.html#${p.id}" data-reveal>
        ${mio ? `<span class="dnd-card__badge dnd-card__badge--mio">Il tuo</span>` : ''}
        ${stato ? `<span class="dnd-card__badge"><i class="fa-solid ${stato.icon}" aria-hidden="true"></i> ${stato.label}</span>` : ''}
        ${p.ritratto
          ? `<img class="dnd-card__portrait" src="${escapeHtml(p.ritratto)}" alt="${escapeHtml(p.nome)}" loading="lazy">`
          : `<div class="dnd-card__portrait"><i class="fa-solid ${p.png ? 'fa-mask' : 'fa-user-shield'}" aria-hidden="true"></i></div>`}
        <div class="dnd-card__banner">${escapeHtml(p.nome)}</div>
        <div class="dnd-card__info">
          ${[p.razza, p.classe].filter(Boolean).map(escapeHtml).join(' · ') || '&nbsp;'}<br>
          <strong>Livello ${p.livello}</strong>
        </div>
        ${DND.htmlCondizioni(p, true)}
        ${hp !== null ? `<div class="dnd-card__hp" title="PF ${p.pf_attuali ?? p.pf_massimi}/${p.pf_massimi}"><span style="width:${hp}%"></span></div>` : ''}
        ${!p.png ? `<div class="dnd-card__players">${nomiGiocatori.length
          ? `<i class="fa-solid fa-dice-d20" aria-hidden="true"></i> ${nomiGiocatori.map(escapeHtml).join(', ')}`
          : 'Nessun giocatore'}</div>` : ''}
      </a>`;
  }

  // Chi e cosa compare nel capitolo (per nome o con [[Nome]]): link alle loro voci
  function citatiNelCapitolo(cap) {
    const testo = cap.contenuto || '';
    if (!testo) return '';
    const citati = DND.vociIndice().filter(v => v.tipo !== 'capitolo' && DND.citaNome(testo, v.nome));
    if (!citati.length) return '';
    return `<div class="dnd-citati">
      <span class="dnd-citati__label">In questo capitolo</span>
      ${citati.map(v => `<a class="dnd-link dnd-link--${v.tipo}" href="${v.href}" title="${v.tipoLabel}"><i class="fa-solid ${DND.TIPI_LINK[v.tipo].icon}" aria-hidden="true"></i>${escapeHtml(v.nome)}</a>`).join('')}
    </div>`;
  }

  function articoloCapitolo(cap) {
    const meta = [
      cap.sessione != null ? `Sessione ${cap.sessione}` : null,
      cap.data_gioco ? DND.formatData(cap.data_gioco) : null,
    ].filter(Boolean).join(' · ');
    const imgs = (cap.dnd_capitolo_immagini || []).sort((a, b) => a.ordine - b.ordine);
    const lungo = (cap.contenuto || '').length > 900;
    return `
      <article class="dnd-capitolo" id="capitolo-${cap.id}" data-reveal>
        <div class="dnd-pergamena">
          ${cap.immagine ? `<img class="dnd-capitolo__cover" src="${escapeHtml(cap.immagine)}" alt="${escapeHtml(cap.titolo)}" loading="lazy" data-zoom>` : ''}
          <div class="dnd-capitolo__inner">
            ${meta ? `<p class="dnd-capitolo__meta">${escapeHtml(meta)}</p>` : ''}
            <h3 class="dnd-capitolo__title">${escapeHtml(cap.titolo)}</h3>
            <div class="dnd-testo ${lungo ? 'dnd-capitolo__body--chiuso' : ''}">${DND.md(cap.contenuto) || '<p class="dnd-vuoto">Capitolo ancora da scrivere.</p>'}</div>
            ${lungo ? `<button type="button" class="dnd-capitolo__more" data-espandi>Continua a leggere ▾</button>` : ''}
            ${citatiNelCapitolo(cap)}
            ${imgs.length ? `<div class="dnd-galleria">${imgs.map((im, i) => `
              <figure style="--tilt:${[-2, 1.5, -1, 2, -1.5][i % 5]}deg" data-zoom-src="${escapeHtml(im.url)}" data-caption="${escapeHtml(im.didascalia || '')}">
                <img src="${escapeHtml(im.url)}" alt="${escapeHtml(im.didascalia || '')}" loading="lazy">
                ${im.didascalia ? `<figcaption>${escapeHtml(im.didascalia)}</figcaption>` : ''}
              </figure>`).join('')}</div>` : ''}
            <div class="dnd-capitolo__actions">
              <button type="button" class="btn btn--outline" data-share-cap="${cap.id}"><i class="fa-brands fa-whatsapp" aria-hidden="true"></i>Condividi</button>
              ${canEdit ? `
                <button type="button" class="btn btn--outline" data-edit-cap="${cap.id}"><i class="fa-solid fa-pen" aria-hidden="true"></i>Modifica</button>
                <button type="button" class="btn btn--ghost" data-del-cap="${cap.id}"><i class="fa-solid fa-trash" aria-hidden="true"></i>Elimina</button>` : ''}
            </div>
          </div>
        </div>
      </article>`;
  }

  function bindContenuto() {
    contenutoEl.querySelectorAll('[data-espandi]').forEach(btn => {
      btn.addEventListener('click', () => {
        const body = btn.previousElementSibling;
        const chiuso = body.classList.toggle('dnd-capitolo__body--chiuso');
        btn.textContent = chiuso ? 'Continua a leggere ▾' : 'Riduci ▴';
      });
    });
    contenutoEl.querySelectorAll('[data-zoom], .dnd-testo img').forEach(img => {
      img.addEventListener('click', () => DND.apriLightbox(img.src, img.alt));
    });
    contenutoEl.querySelectorAll('[data-zoom-src]').forEach(fig => {
      fig.addEventListener('click', () => DND.apriLightbox(fig.dataset.zoomSrc, fig.dataset.caption));
    });
    const nuovoCap = document.getElementById('dnd-nuovo-capitolo');
    if (nuovoCap) nuovoCap.addEventListener('click', () => apriCapitolo(null));
    contenutoEl.querySelectorAll('[data-share-cap]').forEach(btn => {
      const cap = capitoli.find(c => c.id === btn.dataset.shareCap);
      btn.addEventListener('click', () => condividiWhatsApp(
        `📜 ${cap.titolo} — nuovo capitolo di ${corrente.titolo}\n${linkCondivisione('c', cap.id, `dnd.html#${corrente.id}/cronaca/${cap.id}`)}`));
    });
    contenutoEl.querySelectorAll('[data-edit-cap]').forEach(btn => {
      btn.addEventListener('click', () => apriCapitolo(capitoli.find(c => c.id === btn.dataset.editCap)));
    });
    contenutoEl.querySelectorAll('[data-del-cap]').forEach(btn => {
      btn.addEventListener('click', () => eliminaCapitolo(capitoli.find(c => c.id === btn.dataset.delCap)));
    });
  }

  /* ── Modali: utilità comuni ─────────────────────────────────── */
  function apriModal(el)  { el.classList.remove('hidden'); }
  function chiudiModal(el) { el.classList.add('hidden'); }

  document.querySelectorAll('.modal-overlay').forEach(overlay => {
    overlay.querySelectorAll('[data-close]').forEach(b => b.addEventListener('click', () => chiudiModal(overlay)));
    overlay.addEventListener('mousedown', e => { if (e.target === overlay) chiudiModal(overlay); });
  });

  // Campo immagine: upload su Storage oppure URL incollato, con anteprima
  function campoImmagine(prefix) {
    const input   = document.getElementById(`${prefix}-immagine`);
    const file    = document.getElementById(`${prefix}-immagine-file`);
    const preview = document.getElementById(`${prefix}-immagine-preview`);
    const aggiorna = () => {
      preview.style.visibility = input.value.trim() ? 'visible' : 'hidden';
      if (input.value.trim()) preview.src = input.value.trim();
    };
    input.addEventListener('input', aggiorna);
    file.addEventListener('change', async () => {
      if (!file.files[0]) return;
      showToast('Caricamento immagine...', 'info');
      const { url, error } = await DND.upload(file.files[0]);
      file.value = '';
      if (error) { showToast(`Caricamento non riuscito: ${error.message}`, 'error'); return; }
      input.value = url;
      aggiorna();
    });
    return { set(v) { input.value = v || ''; aggiorna(); }, get: () => input.value.trim() || null };
  }

  /* ── Campagna ───────────────────────────────────────────────── */
  const cmpModal = document.getElementById('campagna-modal');
  const cmpForm  = document.getElementById('campagna-form');
  const cmpErr   = document.getElementById('campagna-error');
  const cmpImg   = campoImmagine('cmp');
  const cmpEl = id => document.getElementById(`cmp-${id}`);
  let cmpEditing = null;

  function apriCampagna(c) {
    cmpEditing = c;
    cmpErr.textContent = '';
    document.getElementById('campagna-modal-title').textContent = c ? 'Modifica Campagna' : 'Nuova Campagna';
    cmpEl('master').innerHTML = `<option value="">— Nessuno —</option>` +
      directory.map(u => `<option value="${u.id}">${escapeHtml(u.display_name)}</option>`).join('');
    cmpEl('titolo').value      = c?.titolo || '';
    cmpEl('sottotitolo').value = c?.sottotitolo || '';
    cmpEl('master').value      = c?.master_id || '';
    cmpEl('master-nome').value = c?.master_nome || '';
    cmpEl('descrizione').value = c?.descrizione || '';
    cmpEl('ordine').value      = c?.ordine ?? (Math.max(0, ...campagne.map(x => x.ordine)) + 10);
    cmpEl('conclusa').checked  = !!c?.conclusa;
    cmpImg.set(c?.immagine);
    document.getElementById('campagna-elimina').classList.toggle('dnd-hidden', !c || !isEditor);
    apriModal(cmpModal);
    cmpEl('titolo').focus();
  }

  document.getElementById('dnd-nuova-campagna').addEventListener('click', () => apriCampagna(null));
  btnModCamp.addEventListener('click', () => apriCampagna(corrente));

  cmpForm.addEventListener('submit', async e => {
    e.preventDefault();
    cmpErr.textContent = '';
    const payload = {
      titolo:      cmpEl('titolo').value.trim(),
      sottotitolo: cmpEl('sottotitolo').value.trim() || null,
      master_id:   cmpEl('master').value || null,
      master_nome: cmpEl('master-nome').value.trim() || null,
      descrizione: cmpEl('descrizione').value.trim() || null,
      immagine:    cmpImg.get(),
      ordine:      Number(cmpEl('ordine').value) || 0,
      conclusa:    cmpEl('conclusa').checked,
      updated_at:  new Date().toISOString(),
    };
    const { data, error } = cmpEditing
      ? await db().from('dnd_campagne').update(payload).eq('id', cmpEditing.id).select().single()
      : await db().from('dnd_campagne').insert(payload).select().single();
    if (error) { cmpErr.textContent = error.message; return; }

    if (cmpEditing) campagne[campagne.indexOf(cmpEditing)] = data;
    else campagne.push(data);
    campagne.sort((a, b) => a.ordine - b.ordine);
    DND.resetNomi();
    nomi = await DND.nomiUtenti();
    chiudiModal(cmpModal);
    showToast(cmpEditing ? 'Campagna aggiornata.' : `Campagna "${data.titolo}" creata.`);
    seleziona(data);
  });

  document.getElementById('campagna-elimina').addEventListener('click', async () => {
    if (!cmpEditing) return;
    if (!confirm(`Eliminare la campagna "${cmpEditing.titolo}"?\nVerranno eliminati anche TUTTI i suoi personaggi e capitoli. L'azione è irreversibile.`)) return;
    const { error } = await db().from('dnd_campagne').delete().eq('id', cmpEditing.id);
    if (error) { showToast(error.message, 'error'); return; }
    campagne = campagne.filter(c => c !== cmpEditing);
    chiudiModal(cmpModal);
    showToast('Campagna eliminata.');
    history.replaceState(null, '', location.pathname);
    seleziona(campagne[0] || null);
  });

  /* ── Capitolo ───────────────────────────────────────────────── */
  const capModal    = document.getElementById('capitolo-modal');
  const capForm     = document.getElementById('capitolo-form');
  const capErr      = document.getElementById('capitolo-error');
  const capImg      = campoImmagine('cap');
  const capTesto    = document.getElementById('cap-contenuto');
  const capPreview  = document.getElementById('cap-anteprima');
  const galleriaEl  = document.getElementById('cap-galleria-edit');
  const galleriaFile = document.getElementById('cap-galleria-file');
  const galleriaStatus = document.getElementById('cap-galleria-status');
  const capEl = id => document.getElementById(`cap-${id}`);
  let capEditing = null;
  let galleria   = [];   // { id?, url, didascalia }
  let rimosse    = [];   // id delle immagini da eliminare al salvataggio

  function apriCapitolo(cap) {
    capEditing = cap;
    capErr.textContent = '';
    document.getElementById('capitolo-modal-title').textContent = cap ? 'Modifica Capitolo' : 'Nuovo Capitolo';
    const ultimaSessione = Math.max(0, ...capitoli.map(c => c.sessione || 0));
    capEl('titolo').value   = cap?.titolo || '';
    capEl('sessione').value = cap ? (cap.sessione ?? '') : ultimaSessione + 1;
    capEl('data').value     = cap?.data_gioco || '';
    capEl('ordine').value   = cap?.ordine ?? (Math.max(0, ...capitoli.map(c => c.ordine)) + 10);
    capTesto.value          = cap?.contenuto || '';
    capImg.set(cap?.immagine);
    galleria = (cap?.dnd_capitolo_immagini || []).slice().sort((a, b) => a.ordine - b.ordine)
      .map(im => ({ id: im.id, url: im.url, didascalia: im.didascalia || '' }));
    rimosse = [];
    capPreview.classList.add('dnd-hidden');
    document.getElementById('cap-notifica-wrap').classList.toggle('dnd-hidden', !!cap);
    document.getElementById('cap-notifica').checked = true;
    renderGalleriaEdit();
    apriModal(capModal);
    capEl('titolo').focus();
  }

  function renderGalleriaEdit() {
    galleriaEl.innerHTML = galleria.map((im, i) => `
      <div class="dnd-galleria-edit__item">
        <img src="${escapeHtml(im.url)}" alt="${escapeHtml(im.didascalia || `Immagine ${i + 1}`)}">
        <input type="text" class="form-input" data-didascalia="${i}" value="${escapeHtml(im.didascalia)}" placeholder="Didascalia" aria-label="Didascalia dell'immagine ${i + 1}">
        <button type="button" class="btn btn--ghost" data-rimuovi="${i}"><i class="fa-solid fa-trash" aria-hidden="true"></i>Rimuovi</button>
      </div>`).join('');
    galleriaEl.querySelectorAll('[data-didascalia]').forEach(inp => {
      inp.addEventListener('input', () => { galleria[Number(inp.dataset.didascalia)].didascalia = inp.value; });
    });
    galleriaEl.querySelectorAll('[data-rimuovi]').forEach(btn => {
      btn.addEventListener('click', () => {
        const [tolta] = galleria.splice(Number(btn.dataset.rimuovi), 1);
        if (tolta.id) rimosse.push(tolta.id);
        renderGalleriaEdit();
      });
    });
  }

  galleriaFile.addEventListener('change', async () => {
    const files = [...galleriaFile.files];
    galleriaFile.value = '';
    for (let i = 0; i < files.length; i++) {
      galleriaStatus.textContent = `Caricamento ${i + 1} di ${files.length}...`;
      const { url, error } = await DND.upload(files[i]);
      if (error) { showToast(`"${files[i].name}": ${error.message}`, 'error'); continue; }
      galleria.push({ url, didascalia: '' });
      renderGalleriaEdit();
    }
    galleriaStatus.textContent = '✓ Immagini caricate. Ricorda di salvare il capitolo.';
  });

  // Barra markdown
  function avvolgi(prima, dopo = prima) {
    const { selectionStart: s, selectionEnd: e, value } = capTesto;
    capTesto.setRangeText(prima + value.slice(s, e) + dopo, s, e, 'end');
    capTesto.focus();
  }
  function prefissoRiga(prefisso) {
    const s = capTesto.selectionStart;
    const inizio = capTesto.value.lastIndexOf('\n', s - 1) + 1;
    capTesto.setRangeText(prefisso, inizio, inizio, 'end');
    capTesto.focus();
  }
  document.querySelectorAll('#capitolo-modal [data-md]').forEach(b => b.addEventListener('click', () => avvolgi(b.dataset.md)));
  document.querySelectorAll('#capitolo-modal [data-md-line]').forEach(b => b.addEventListener('click', () => prefissoRiga(b.dataset.mdLine)));
  document.querySelectorAll('#capitolo-modal [data-md-insert]').forEach(b => b.addEventListener('click', () => avvolgi(b.dataset.mdInsert, '')));

  const imgTestoFile = document.getElementById('cap-inserisci-img-file');
  document.getElementById('cap-inserisci-img').addEventListener('click', () => imgTestoFile.click());
  imgTestoFile.addEventListener('change', async () => {
    const file = imgTestoFile.files[0];
    imgTestoFile.value = '';
    if (!file) return;
    showToast('Caricamento immagine...', 'info');
    const { url, error } = await DND.upload(file);
    if (error) { showToast(`Caricamento non riuscito: ${error.message}`, 'error'); return; }
    const pos = document.getElementById('cap-img-pos').value;
    const didascalia = (prompt('Didascalia dell\'immagine (facoltativa):', '') || '').replace(/[\[\]]/g, '');
    avvolgi(`\n\n![${didascalia}](${url}${pos ? ` "${pos}"` : ''})\n\n`, '');
    showToast('Immagine inserita nel testo: usa Anteprima per vedere come scorre il racconto.');
  });

  // "Collega a…": inserisce [[Nome]] di una voce della campagna
  const collegaSel = document.getElementById('cap-collega');
  collegaSel.addEventListener('focus', () => {
    const voci = DND.vociIndice();
    const gruppi = [...new Set(voci.map(v => v.tipoLabel))];
    collegaSel.innerHTML = `<option value="">Collega a…</option>` + gruppi.map(g => `<optgroup label="${g}">${
      voci.filter(v => v.tipoLabel === g).map(v => `<option value="${escapeHtml(v.nome)}">${escapeHtml(v.nome)}</option>`).join('')}</optgroup>`).join('');
  });
  collegaSel.addEventListener('change', () => {
    if (!collegaSel.value) return;
    const sel = capTesto.value.slice(capTesto.selectionStart, capTesto.selectionEnd);
    const testo = sel && sel !== collegaSel.value ? `[[${collegaSel.value}|${sel}]]` : `[[${collegaSel.value}]]`;
    capTesto.setRangeText(testo, capTesto.selectionStart, capTesto.selectionEnd, 'end');
    capTesto.focus();
    collegaSel.value = '';
  });

  document.getElementById('cap-anteprima-btn').addEventListener('click', () => {
    const nascosta = capPreview.classList.toggle('dnd-hidden');
    if (!nascosta) capPreview.firstElementChild.innerHTML = DND.md(capTesto.value) || '<p class="dnd-vuoto">Niente da mostrare.</p>';
  });

  capForm.addEventListener('submit', async e => {
    e.preventDefault();
    capErr.textContent = '';
    const salvaBtn = document.getElementById('capitolo-salva');
    salvaBtn.disabled = true;

    const payload = {
      campagna_id: corrente.id,
      titolo:      capEl('titolo').value.trim(),
      sessione:    capEl('sessione').value === '' ? null : Number(capEl('sessione').value),
      data_gioco:  capEl('data').value || null,
      ordine:      Number(capEl('ordine').value) || 0,
      immagine:    capImg.get(),
      contenuto:   capTesto.value.trim() || null,
    };

    try {
      const { data: cap, error } = capEditing
        ? await db().from('dnd_capitoli').update(payload).eq('id', capEditing.id).select().single()
        : await db().from('dnd_capitoli').insert(payload).select().single();
      if (error) throw error;
      // Copertina sostituita: la vecchia non serve più
      if (capEditing?.immagine && capEditing.immagine !== cap.immagine) DND.rimuoviImmagini([capEditing.immagine]);

      // Galleria: elimina le rimosse, aggiorna le esistenti, inserisce le nuove
      if (rimosse.length) {
        const { error: delErr } = await db().from('dnd_capitolo_immagini').delete().in('id', rimosse);
        if (delErr) throw delErr;
        DND.rimuoviImmagini((capEditing?.dnd_capitolo_immagini || []).filter(im => rimosse.includes(im.id)).map(im => im.url));
      }
      const righe = galleria.map((im, i) => ({
        ...(im.id ? { id: im.id } : {}),
        capitolo_id: cap.id, url: im.url, didascalia: im.didascalia.trim() || null, ordine: i,
      }));
      const esistenti = righe.filter(r => r.id);
      const nuove = righe.filter(r => !r.id);
      if (esistenti.length) {
        const { error: upErr } = await db().from('dnd_capitolo_immagini').upsert(esistenti);
        if (upErr) throw upErr;
      }
      if (nuove.length) {
        const { error: insErr } = await db().from('dnd_capitolo_immagini').insert(nuove);
        if (insErr) throw insErr;
      }

      chiudiModal(capModal);
      if (!capEditing && document.getElementById('cap-notifica').checked) inviaNotifica({ capitolo_id: cap.id }, cap.titolo);
      showToast(capEditing ? 'Capitolo aggiornato.' : `Capitolo "${cap.titolo}" aggiunto alla cronaca.`);
      await seleziona(corrente);
      document.getElementById(`capitolo-${cap.id}`)?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    } catch (err) {
      capErr.textContent = err.message;
    } finally {
      salvaBtn.disabled = false;
    }
  });

  async function eliminaCapitolo(cap) {
    if (!confirm(`Eliminare il capitolo "${cap.titolo}" e la sua galleria? L'azione è irreversibile.`)) return;
    const { error } = await db().from('dnd_capitoli').delete().eq('id', cap.id);
    if (error) { showToast(error.message, 'error'); return; }
    DND.rimuoviImmagini([cap.immagine, ...(cap.dnd_capitolo_immagini || []).map(im => im.url), ...DND.immaginiNelTesto(cap.contenuto)]);
    showToast('Capitolo eliminato.');
    seleziona(corrente);
  }
})();
