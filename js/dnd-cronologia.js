/**
 * dnd-cronologia.js — sezione "Cronologia" di dnd.html: la linea del
 * tempo del mondo di gioco. Ogni avvenimento ha una data "del mondo"
 * (testo libero), un'epoca facoltativa per raggrupparli, icona,
 * immagine, descrizione e capitolo collegato. L'ordine lo decide chi
 * scrive (frecce su/giù). Le voci nascoste le vede solo Editor/Admin.
 * Dati: semmen.dnd_cronologia (migrazione 015).
 */

const DNDCronologia = (function () {
  const db = () => SemmenAuth.db();
  const ICONE = [
    ['star', 'Avvenimento'], ['crown', 'Regno / potere'], ['khanda', 'Battaglia'], ['skull', 'Morte'],
    ['dragon', 'Mostro'], ['scroll', 'Profezia / scoperta'], ['handshake', 'Alleanza'], ['fire', 'Catastrofe'],
    ['hat-wizard', 'Magia'], ['dungeon', 'Esplorazione'], ['ring', 'Patto / matrimonio'], ['dice-d20', 'Sessione'],
  ];

  let ctx, root, voci = [];

  async function render(container, context) {
    ctx = context;
    root = container;
    assicuraModale();
    root.innerHTML = `<section class="dnd-section"><div class="dnd-empty">Srotolo gli annali...</div></section>`;
    const { data, error } = await db().from('dnd_cronologia').select('*')
      .eq('campagna_id', ctx.campagna.id).order('ordine').order('created_at');
    if (error) {
      console.error('[Cronologia]', error);
      root.innerHTML = `<section class="dnd-section"><div class="dnd-empty">Cronologia non disponibile.
        Se sei l'amministratore, esegui supabase/migrations/015_profilo_sessioni_tesoro.sql.</div></section>`;
      return;
    }
    voci = data || [];
    disegna();
    if (ctx.focus) setTimeout(() => document.getElementById(`tempo-${ctx.focus}`)?.scrollIntoView({ behavior: 'smooth', block: 'center' }), 60);
  }

  function disegna() {
    let epoca = null;
    const righe = voci.map((v, i) => {
      const titoloEpoca = v.epoca && v.epoca !== epoca ? `<li class="dnd-tempo__epoca"><span>${escapeHtml(v.epoca)}</span></li>` : '';
      epoca = v.epoca || epoca;
      const cap = v.capitolo_id && ctx.capitoli.find(c => c.id === v.capitolo_id);
      return `${titoloEpoca}
        <li class="dnd-tempo__voce ${v.nascosto ? 'is-nascosto' : ''} ${ctx.focus === v.id ? 'is-focus' : ''}" id="tempo-${v.id}">
          <span class="dnd-tempo__punto"><i class="fa-solid fa-${escapeHtml(v.icona || 'star')}" aria-hidden="true"></i></span>
          <article class="dnd-tempo__carta dnd-pergamena">
            ${v.immagine ? `<img class="dnd-tempo__img" src="${escapeHtml(v.immagine)}" alt="${escapeHtml(v.titolo)}" loading="lazy" data-zoom>` : ''}
            <div class="dnd-tempo__body">
              ${v.data_mondo ? `<p class="dnd-capitolo__meta">${escapeHtml(v.data_mondo)}</p>` : ''}
              <h3 class="dnd-tempo__titolo">${escapeHtml(v.titolo)}</h3>
              ${v.nascosto ? '<span class="dnd-tag-nascosto">nascosto ai giocatori</span>' : ''}
              ${v.descrizione ? `<div class="dnd-testo">${DND.md(v.descrizione)}</div>` : ''}
              ${cap ? `<p class="dnd-tempo__cap"><i class="fa-solid fa-scroll" aria-hidden="true"></i><a href="#${ctx.campagna.id}/cronaca" data-capitolo="${cap.id}">${escapeHtml(cap.titolo)}</a></p>` : ''}
              ${ctx.canEdit ? `
                <div class="dnd-tempo__azioni">
                  <button type="button" class="btn btn--outline" data-modifica="${v.id}"><i class="fa-solid fa-pen" aria-hidden="true"></i>Modifica</button>
                  <button type="button" class="btn btn--ghost" data-sposta="${v.id}" data-dir="-1" ${i === 0 ? 'disabled' : ''} aria-label="Sposta prima"><i class="fa-solid fa-arrow-up" aria-hidden="true"></i></button>
                  <button type="button" class="btn btn--ghost" data-sposta="${v.id}" data-dir="1" ${i === voci.length - 1 ? 'disabled' : ''} aria-label="Sposta dopo"><i class="fa-solid fa-arrow-down" aria-hidden="true"></i></button>
                </div>` : ''}
            </div>
          </article>
        </li>`;
    }).join('');

    root.innerHTML = `
      <section class="dnd-section">
        <div class="dnd-section__head">
          <h2 class="dnd-section__title"><i class="fa-solid fa-timeline" aria-hidden="true"></i>Cronologia</h2>
          ${ctx.canEdit ? `<button type="button" class="btn btn--outline" data-nuovo><i class="fa-solid fa-plus" aria-hidden="true"></i>Nuovo avvenimento</button>` : ''}
        </div>
        ${voci.length ? `<ol class="dnd-tempo">${righe}</ol>`
          : `<div class="dnd-empty">La storia di questo mondo deve ancora essere scritta.${ctx.canEdit ? '<br>Aggiungi il primo avvenimento: anche ciò che è successo prima che la compagnia si formasse.' : ''}</div>`}
      </section>`;

    root.querySelector('[data-nuovo]')?.addEventListener('click', () => apri(null));
    root.querySelectorAll('[data-modifica]').forEach(b => b.addEventListener('click', () => apri(voci.find(v => v.id === b.dataset.modifica))));
    root.querySelectorAll('[data-sposta]').forEach(b => b.addEventListener('click', () => sposta(b.dataset.sposta, Number(b.dataset.dir))));
    root.querySelectorAll('[data-zoom], .dnd-testo img').forEach(img => img.addEventListener('click', () => DND.apriLightbox(img.src, img.alt)));
    root.querySelectorAll('[data-capitolo]').forEach(a => a.addEventListener('click', () => {
      setTimeout(() => document.getElementById(`capitolo-${a.dataset.capitolo}`)?.scrollIntoView({ behavior: 'smooth' }), 150);
    }));
  }

  // Scambia la posizione con la voce vicina; rinumera tutto per evitare ordini uguali
  async function sposta(id, dir) {
    const i = voci.findIndex(v => v.id === id);
    const j = i + dir;
    if (j < 0 || j >= voci.length) return;
    [voci[i], voci[j]] = [voci[j], voci[i]];
    // Un'unica chiamata rinumera tutta la linea del tempo (o niente, se fallisce)
    const { error } = await db().rpc('dnd_cronologia_riordina', { p_campagna_id: ctx.campagna.id, p_ids: voci.map(v => v.id) });
    if (error) { showToast(error.message, 'error'); return render(root, ctx); }
    voci.forEach((v, k) => { v.ordine = (k + 1) * 10; });
    disegna();
  }

  /* ── Modale ─────────────────────────────────────────────────── */
  let apri = () => {};

  function assicuraModale() {
    if (document.getElementById('tempo-modal')) return;
    document.body.insertAdjacentHTML('beforeend', `
      <div class="modal-overlay hidden" id="tempo-modal">
        <div class="modal-box dnd-modal">
          <button class="modal-box__close" data-close aria-label="Chiudi" type="button">&times;</button>
          <h2 class="pw-box__title" id="tempo-modal-title">Nuovo Avvenimento</h2>
          <form id="tempo-form">
            <div class="dnd-form-grid">
              <div class="form-group dnd-span-all">
                <label class="form-label" for="tempo-titolo">Che cosa è successo <span class="required">*</span></label>
                <input type="text" id="tempo-titolo" class="form-input" required placeholder="es. La caduta della Torre di Salso">
              </div>
              <div class="form-group">
                <label class="form-label" for="tempo-data">Data nel mondo di gioco</label>
                <input type="text" id="tempo-data" class="form-input" placeholder="es. 3° giorno del Raccolto, 1492 DR">
              </div>
              <div class="form-group">
                <label class="form-label" for="tempo-epoca">Epoca / atto (facoltativo)</label>
                <input type="text" id="tempo-epoca" class="form-input" list="tempo-epoche" placeholder="es. Prima della compagnia">
                <datalist id="tempo-epoche"></datalist>
              </div>
              <div class="form-group">
                <label class="form-label" for="tempo-icona">Icona</label>
                <select id="tempo-icona" class="form-select">
                  ${ICONE.map(([k, l]) => `<option value="${k}">${l}</option>`).join('')}
                </select>
              </div>
              <div class="form-group">
                <label class="form-label" for="tempo-capitolo">Capitolo collegato</label>
                <select id="tempo-capitolo" class="form-select"></select>
              </div>
              <div class="form-group dnd-span-all">
                <label class="form-label" for="tempo-immagine-file">Immagine</label>
                <div class="dnd-img-field">
                  <img class="dnd-img-field__preview" id="tempo-immagine-preview" alt="">
                  <div class="dnd-img-field__inputs">
                    <input type="file" id="tempo-immagine-file" class="form-input" accept="image/*">
                    <input type="text" id="tempo-immagine" class="form-input" placeholder="oppure incolla un URL" aria-label="Indirizzo (URL) dell'immagine" style="margin-top:0.5rem;">
                  </div>
                </div>
              </div>
              <div class="form-group dnd-span-all">
                <label class="form-label" for="tempo-descrizione">Racconto (markdown)</label>
                <textarea id="tempo-descrizione" class="form-textarea" rows="4"></textarea>
              </div>
              <div class="form-group dnd-span-all">
                <label class="form-checkbox">
                  <input type="checkbox" id="tempo-nascosto">
                  <span class="form-checkbox__label">Nascosto ai giocatori (un segreto del Master)</span>
                </label>
              </div>
            </div>
            <p class="pw-box__error" id="tempo-error"></p>
            <div class="dnd-modal__actions">
              <button type="submit" class="btn btn--primary"><i class="fa-solid fa-floppy-disk" aria-hidden="true"></i>Salva</button>
              <button type="button" class="btn btn--ghost" data-close>Annulla</button>
              <span class="spacer"></span>
              <button type="button" class="btn btn--danger dnd-hidden" id="tempo-elimina"><i class="fa-solid fa-trash" aria-hidden="true"></i>Elimina</button>
            </div>
          </form>
        </div>
      </div>`);
    const o = document.getElementById('tempo-modal');
    o.querySelectorAll('[data-close]').forEach(b => b.addEventListener('click', () => ctx.chiudiModal(o)));
    o.addEventListener('mousedown', e => { if (e.target === o) ctx.chiudiModal(o); });
    const $ = id => document.getElementById(id);
    const img = ctx.campoImmagine('tempo');
    let editing = null;

    apri = v => {
      editing = v;
      $('tempo-modal-title').textContent = v ? 'Modifica Avvenimento' : 'Nuovo Avvenimento';
      $('tempo-titolo').value = v?.titolo || '';
      $('tempo-data').value = v?.data_mondo || '';
      // Di base un nuovo avvenimento eredita l'epoca dell'ultimo
      $('tempo-epoca').value = v ? (v.epoca || '') : (voci[voci.length - 1]?.epoca || '');
      $('tempo-epoche').innerHTML = [...new Set(voci.map(x => x.epoca).filter(Boolean))].map(e => `<option value="${escapeHtml(e)}"></option>`).join('');
      $('tempo-icona').value = v?.icona || 'star';
      $('tempo-capitolo').innerHTML = `<option value="">— Nessuno —</option>` +
        ctx.capitoli.map(c => `<option value="${c.id}">${c.sessione != null ? `S${c.sessione} · ` : ''}${escapeHtml(c.titolo)}</option>`).join('');
      $('tempo-capitolo').value = v?.capitolo_id || '';
      $('tempo-descrizione').value = v?.descrizione || '';
      $('tempo-nascosto').checked = !!v?.nascosto;
      $('tempo-error').textContent = '';
      $('tempo-elimina').classList.toggle('dnd-hidden', !v);
      img.set(v?.immagine);
      ctx.apriModal(o);
      $('tempo-titolo').focus();
    };

    $('tempo-form').addEventListener('submit', async e => {
      e.preventDefault();
      const payload = {
        campagna_id: ctx.campagna.id,
        titolo: $('tempo-titolo').value.trim(),
        data_mondo: $('tempo-data').value.trim() || null,
        epoca: $('tempo-epoca').value.trim() || null,
        icona: $('tempo-icona').value,
        capitolo_id: $('tempo-capitolo').value || null,
        immagine: img.get(),
        descrizione: $('tempo-descrizione').value.trim() || null,
        nascosto: $('tempo-nascosto').checked,
        ...(editing ? {} : { ordine: (Math.max(0, ...voci.map(x => x.ordine)) + 10) }),
      };
      const { data, error } = editing
        ? await db().from('dnd_cronologia').update(payload).eq('id', editing.id).select().single()
        : await db().from('dnd_cronologia').insert(payload).select().single();
      if (error) { $('tempo-error').textContent = error.message; return; }
      if (editing) Object.assign(editing, data); else voci.push(data);
      ctx.chiudiModal(o);
      showToast(editing ? 'Avvenimento aggiornato.' : 'Avvenimento aggiunto alla cronologia.');
      DND.caricaIndice(ctx.campagna.id);
      disegna();
    });

    $('tempo-elimina').addEventListener('click', async () => {
      if (!editing || !confirm(`Eliminare "${editing.titolo}" dalla cronologia?`)) return;
      const { error } = await db().from('dnd_cronologia').delete().eq('id', editing.id);
      if (error) { showToast(error.message, 'error'); return; }
      DND.rimuoviImmagini([editing.immagine, ...DND.immaginiNelTesto(editing.descrizione)]);
      voci = voci.filter(v => v !== editing);
      ctx.chiudiModal(o);
      showToast('Avvenimento eliminato.');
      disegna();
    });
  }

  return { render };
})();
