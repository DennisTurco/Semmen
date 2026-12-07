/**
 * dnd-tesoro.js — sezione "Tesoro" di dnd.html: la borsa comune della
 * compagnia (monete) e l'inventario degli oggetti, con chi li porta.
 * Possono modificarli Editor/Admin e chi gioca nella campagna
 * (giocatori collegati a una scheda e Master).
 * Dati: semmen.dnd_tesoro, semmen.dnd_inventario (migrazione 015).
 * Le monete si muovono con le funzioni dnd_tesoro_movimento/_correggi
 * (migrazione 017): il calcolo lo fa il database, così due spese fatte
 * insieme non si sovrascrivono, e tutto finisce nello storico.
 */

const DNDTesoro = (function () {
  const db = () => SemmenAuth.db();

  const MONETE = [
    { k: 'mp', label: 'Platino',  abbr: 'mp', valore: 10,   colore: '#cfd6dc' },
    { k: 'mo', label: 'Oro',      abbr: 'mo', valore: 1,    colore: '#e8c56a' },
    { k: 'me', label: 'Electrum', abbr: 'me', valore: 0.5,  colore: '#c9c08a' },
    { k: 'ma', label: 'Argento',  abbr: 'ma', valore: 0.1,  colore: '#b8b8b8' },
    { k: 'mr', label: 'Rame',     abbr: 'mr', valore: 0.01, colore: '#b87333' },
  ];
  const RARITA = ['comune', 'non comune', 'raro', 'molto raro', 'leggendario', 'artefatto'];

  let ctx, root;
  let borsa = null;
  let oggetti = [];
  let movimenti = [];
  let filtro = 'tutti';
  let storicoAperto = false;

  const puo = () => ctx.canEdit || ctx.giocaCampagna;

  async function render(container, context) {
    ctx = context;
    root = container;
    assicuraModale();
    root.innerHTML = `<section class="dnd-section"><div class="dnd-empty">Conto le monete...</div></section>`;
    const [t, inv, mov] = await Promise.all([
      db().from('dnd_tesoro').select('*').eq('campagna_id', ctx.campagna.id).maybeSingle(),
      db().from('dnd_inventario').select('*').eq('campagna_id', ctx.campagna.id).order('ordine').order('nome'),
      db().from('dnd_tesoro_movimenti').select('*').eq('campagna_id', ctx.campagna.id)
        .order('created_at', { ascending: false }).limit(40),
    ]);
    // Lo storico arriva con la migrazione 017: senza, il tesoro funziona lo stesso
    if (mov.error) console.warn('[Tesoro] storico non disponibile:', mov.error.message);
    movimenti = mov.data || [];
    if (t.error || inv.error) {
      console.error('[Tesoro]', t.error || inv.error);
      root.innerHTML = `<section class="dnd-section"><div class="dnd-empty">Tesoro non disponibile.
        Se sei l'amministratore, esegui supabase/migrations/015_profilo_sessioni_tesoro.sql.</div></section>`;
      return;
    }
    borsa = t.data || { campagna_id: ctx.campagna.id, mr: 0, ma: 0, me: 0, mo: 0, mp: 0, note: null };
    oggetti = inv.data || [];
    disegna();
  }

  const totaleOro = b => MONETE.reduce((s, m) => s + (b[m.k] || 0) * m.valore, 0);
  const fmt = n => n.toLocaleString('it-IT', { maximumFractionDigits: 2 });

  function disegna() {
    const pg = ctx.personaggi;
    const gruppi = [{ id: null, nome: 'Bottino comune', icon: 'fa-sack-dollar' }]
      .concat(pg.map(p => ({ id: p.id, nome: p.nome, icon: p.png ? 'fa-mask' : 'fa-user-shield' })));
    const visibili = oggetti.filter(o => filtro === 'tutti' || (filtro === 'magici' ? o.magico : !o.magico));

    root.innerHTML = `
      <section class="dnd-section">
        <div class="dnd-section__head">
          <h2 class="dnd-section__title"><i class="fa-solid fa-coins" aria-hidden="true"></i>Il Tesoro della Compagnia</h2>
        </div>

        <div class="dnd-borsa dnd-pergamena">
          <div class="dnd-borsa__monete">
            ${MONETE.map(m => `
              <div class="dnd-moneta" style="--moneta:${m.colore}" title="${m.label}">
                <span class="dnd-moneta__disco">${m.abbr}</span>
                <span class="dnd-moneta__val">${fmt(borsa[m.k] || 0)}</span>
                <span class="dnd-moneta__label">${m.label}</span>
              </div>`).join('')}
          </div>
          <p class="dnd-borsa__totale">Valore totale: <strong>${fmt(totaleOro(borsa))} mo</strong></p>
          ${borsa.note ? `<p class="dnd-borsa__note">${escapeHtml(borsa.note)}</p>` : ''}
          ${puo() ? `
            <form class="dnd-borsa__movimento" id="tesoro-movimento">
              <input type="number" class="form-input" id="tesoro-quanti" min="1" step="1" placeholder="Quante" aria-label="Quantità di monete" required>
              <select class="form-select" id="tesoro-moneta" aria-label="Tipo di moneta">
                ${MONETE.map(m => `<option value="${m.k}" ${m.k === 'mo' ? 'selected' : ''}>${m.label} (${m.abbr})</option>`).join('')}
              </select>
              <button type="submit" class="btn btn--primary" data-segno="1"><i class="fa-solid fa-plus" aria-hidden="true"></i>Incassa</button>
              <button type="submit" class="btn btn--outline" data-segno="-1"><i class="fa-solid fa-minus" aria-hidden="true"></i>Spendi</button>
              <button type="button" class="btn btn--ghost" id="tesoro-modifica"><i class="fa-solid fa-pen" aria-hidden="true"></i>Correggi</button>
            </form>` : ''}
        </div>

        ${movimenti.length ? `
          <details class="dnd-storico" ${storicoAperto ? 'open' : ''}>
            <summary><i class="fa-solid fa-clock-rotate-left" aria-hidden="true"></i>Storico del tesoro</summary>
            <ul class="dnd-storico__lista">
              ${movimenti.map(m => `
                <li class="${m.delta > 0 ? 'piu' : m.delta < 0 ? 'meno' : ''}">
                  <span class="dnd-storico__testo">${escapeHtml(m.descrizione)}</span>
                  <span class="dnd-storico__chi">${escapeHtml(ctx.nomi[m.user_id] || (m.user_id === ctx.profile?.id ? 'Tu' : 'Qualcuno'))} · ${quando(m.created_at)}</span>
                </li>`).join('')}
            </ul>
          </details>` : ''}

        <div class="dnd-section__head" style="margin-top:2.5rem;">
          <h3 class="dnd-section__title" style="font-size:1.2rem;"><i class="fa-solid fa-box-open" aria-hidden="true"></i>Inventario</h3>
          ${puo() ? `<button type="button" class="btn btn--outline" data-nuovo-oggetto><i class="fa-solid fa-plus" aria-hidden="true"></i>Nuovo oggetto</button>` : ''}
        </div>
        ${oggetti.length ? `
          <div class="dnd-chips" role="group" aria-label="Filtra oggetti">
            ${[['tutti', 'Tutti'], ['magici', 'Magici'], ['comuni', 'Comuni']].map(([k, l]) =>
              `<button type="button" data-filtro="${k}" class="${filtro === k ? 'active' : ''}" aria-pressed="${filtro === k}">${l}</button>`).join('')}
          </div>
          ${gruppi.map(g => {
            const lista = visibili.filter(o => (o.portatore_id || null) === g.id);
            if (!lista.length) return '';
            return `
              <p class="dnd-subtitle"><i class="fa-solid ${g.icon}" aria-hidden="true"></i> ${escapeHtml(g.nome)}</p>
              <div class="dnd-oggetti">${lista.map(oggettoHtml).join('')}</div>`;
          }).join('') || '<div class="dnd-empty">Nessun oggetto con questo filtro.</div>'}`
        : `<div class="dnd-empty">Lo zaino della compagnia è vuoto. Per ora.</div>`}
      </section>`;

    const form = root.querySelector('#tesoro-movimento');
    if (form) {
      let segno = 1;
      form.querySelectorAll('[data-segno]').forEach(b => b.addEventListener('click', () => { segno = Number(b.dataset.segno); }));
      form.addEventListener('submit', e => {
        e.preventDefault();
        movimento(document.getElementById('tesoro-moneta').value, segno * Number(document.getElementById('tesoro-quanti').value));
      });
      document.getElementById('tesoro-modifica').addEventListener('click', apriBorsa);
    }
    root.querySelector('.dnd-storico')?.addEventListener('toggle', e => { storicoAperto = e.target.open; });
    root.querySelector('[data-nuovo-oggetto]')?.addEventListener('click', () => apriOggetto(null));
    root.querySelectorAll('[data-filtro]').forEach(b => b.addEventListener('click', () => { filtro = b.dataset.filtro; disegna(); }));
    root.querySelectorAll('[data-oggetto]').forEach(b => b.addEventListener('click', () => apriOggetto(oggetti.find(o => o.id === b.dataset.oggetto))));
    root.querySelectorAll('.dnd-oggetto .dnd-testo img').forEach(img => img.addEventListener('click', () => DND.apriLightbox(img.src, img.alt)));
  }

  function oggettoHtml(o) {
    const slug = (o.rarita || 'comune').replace(' ', '-');
    return `
      <article class="dnd-oggetto ${o.magico ? `dnd-oggetto--magico dnd-rarita--${slug}` : ''}">
        ${o.immagine ? `<img class="dnd-oggetto__img" src="${escapeHtml(o.immagine)}" alt="${escapeHtml(o.nome)}" loading="lazy">`
                     : `<span class="dnd-oggetto__icona"><i class="fa-solid ${o.magico ? 'fa-wand-sparkles' : 'fa-box'}" aria-hidden="true"></i></span>`}
        <div class="dnd-oggetto__body">
          <h4 class="dnd-oggetto__nome">${escapeHtml(o.nome)}${o.quantita !== 1 ? ` <span class="dnd-oggetto__qta">×${o.quantita}</span>` : ''}</h4>
          <p class="dnd-oggetto__meta">
            ${o.magico ? `<span class="dnd-rarita">${escapeHtml(o.rarita || 'magico')}</span>` : ''}
            ${o.sintonia ? '<span>richiede sintonia</span>' : ''}
            ${o.valore ? `<span>${escapeHtml(o.valore)}</span>` : ''}
          </p>
          ${o.descrizione ? `<div class="dnd-testo">${DND.md(o.descrizione)}</div>` : ''}
        </div>
        ${puo() ? `<button type="button" class="dnd-oggetto__edit" data-oggetto="${o.id}" aria-label="Modifica ${escapeHtml(o.nome)}"><i class="fa-solid fa-pen" aria-hidden="true"></i></button>` : ''}
      </article>`;
  }

  // "3 ore fa", "ieri", "12 nov"
  function quando(iso) {
    const d = new Date(iso);
    const min = Math.round((Date.now() - d) / 60000);
    if (min < 1) return 'adesso';
    if (min < 60) return `${min} min fa`;
    if (min < 24 * 60) return `${Math.round(min / 60)} ore fa`;
    return d.toLocaleDateString('it-IT', { day: 'numeric', month: 'short' });
  }

  // Dopo un cambio: borsa nuova dal database e storico aggiornato
  async function dopoCambio(riga, msg) {
    borsa = riga;
    const { data } = await db().from('dnd_tesoro_movimenti').select('*').eq('campagna_id', ctx.campagna.id)
      .order('created_at', { ascending: false }).limit(40);
    if (data) movimenti = data;
    showToast(msg);
    disegna();
  }

  async function movimento(k, delta) {
    if (!delta) return;
    const m = MONETE.find(x => x.k === k);
    const { data, error } = await db().rpc('dnd_tesoro_movimento', { p_campagna_id: ctx.campagna.id, p_moneta: k, p_delta: delta });
    if (error) {
      showToast(/abbastanza/.test(error.message)
        ? `Non ci sono abbastanza monete di ${m.label.toLowerCase()}.` : error.message, 'error');
      return;
    }
    dopoCambio(data, delta > 0 ? `+${delta} ${m.abbr} nella borsa comune.` : `${delta} ${m.abbr}: speso.`);
  }

  /* ── Modali ─────────────────────────────────────────────────── */
  function assicuraModale() {
    if (document.getElementById('oggetto-modal')) return;
    document.body.insertAdjacentHTML('beforeend', `
      <div class="modal-overlay hidden" id="borsa-modal">
        <div class="modal-box dnd-modal" style="max-width:560px;">
          <button class="modal-box__close" data-close aria-label="Chiudi" type="button">&times;</button>
          <h2 class="pw-box__title">Borsa Comune</h2>
          <form id="borsa-form">
            <div class="dnd-form-grid dnd-form-grid--3">
              ${MONETE.map(m => `
                <div class="form-group">
                  <label class="form-label" for="borsa-${m.k}">${m.label} (${m.abbr})</label>
                  <input type="number" id="borsa-${m.k}" class="form-input" min="0" step="1">
                </div>`).join('')}
            </div>
            <div class="form-group">
              <label class="form-label" for="borsa-note">Note</label>
              <input type="text" id="borsa-note" class="form-input" placeholder="es. 200 mo promesse dal Barone, da riscuotere">
            </div>
            <div class="dnd-modal__actions">
              <button type="submit" class="btn btn--primary"><i class="fa-solid fa-floppy-disk" aria-hidden="true"></i>Salva</button>
              <button type="button" class="btn btn--ghost" data-close>Annulla</button>
            </div>
          </form>
        </div>
      </div>

      <div class="modal-overlay hidden" id="oggetto-modal">
        <div class="modal-box dnd-modal">
          <button class="modal-box__close" data-close aria-label="Chiudi" type="button">&times;</button>
          <h2 class="pw-box__title" id="oggetto-modal-title">Nuovo Oggetto</h2>
          <form id="oggetto-form">
            <div class="dnd-form-grid dnd-form-grid--3">
              <div class="form-group" style="grid-column:span 2;">
                <label class="form-label" for="oggetto-nome">Nome <span class="required">*</span></label>
                <input type="text" id="oggetto-nome" class="form-input" required placeholder="es. Pozione di Guarigione">
              </div>
              <div class="form-group">
                <label class="form-label" for="oggetto-quantita">Quantità</label>
                <input type="number" id="oggetto-quantita" class="form-input" min="0" value="1">
              </div>
              <div class="form-group">
                <label class="form-label" for="oggetto-portatore">Chi lo porta</label>
                <select id="oggetto-portatore" class="form-select"></select>
              </div>
              <div class="form-group">
                <label class="form-label" for="oggetto-valore">Valore</label>
                <input type="text" id="oggetto-valore" class="form-input" placeholder="es. 50 mo">
              </div>
              <div class="form-group">
                <label class="form-label" for="oggetto-rarita">Rarità (se magico)</label>
                <select id="oggetto-rarita" class="form-select">
                  ${RARITA.map(r => `<option value="${r}">${r.charAt(0).toUpperCase() + r.slice(1)}</option>`).join('')}
                </select>
              </div>
              <div class="form-group dnd-span-all" style="display:flex;gap:1.5rem;flex-wrap:wrap;">
                <label class="form-checkbox"><input type="checkbox" id="oggetto-magico"><span class="form-checkbox__label">Oggetto magico</span></label>
                <label class="form-checkbox"><input type="checkbox" id="oggetto-sintonia"><span class="form-checkbox__label">Richiede sintonia</span></label>
              </div>
              <div class="form-group dnd-span-all">
                <label class="form-label" for="oggetto-immagine-file">Immagine</label>
                <div class="dnd-img-field">
                  <img class="dnd-img-field__preview" id="oggetto-immagine-preview" alt="">
                  <div class="dnd-img-field__inputs">
                    <input type="file" id="oggetto-immagine-file" class="form-input" accept="image/*">
                    <input type="text" id="oggetto-immagine" class="form-input" placeholder="oppure incolla un URL" aria-label="Indirizzo (URL) dell'immagine" style="margin-top:0.5rem;">
                  </div>
                </div>
              </div>
              <div class="form-group dnd-span-all">
                <label class="form-label" for="oggetto-descrizione">Descrizione ed effetti (markdown)</label>
                <textarea id="oggetto-descrizione" class="form-textarea" rows="4"></textarea>
              </div>
            </div>
            <p class="pw-box__error" id="oggetto-error"></p>
            <div class="dnd-modal__actions">
              <button type="submit" class="btn btn--primary"><i class="fa-solid fa-floppy-disk" aria-hidden="true"></i>Salva</button>
              <button type="button" class="btn btn--ghost" data-close>Annulla</button>
              <span class="spacer"></span>
              <button type="button" class="btn btn--danger dnd-hidden" id="oggetto-elimina"><i class="fa-solid fa-trash" aria-hidden="true"></i>Elimina</button>
            </div>
          </form>
        </div>
      </div>`);

    ['borsa-modal', 'oggetto-modal'].forEach(id => {
      const o = document.getElementById(id);
      o.querySelectorAll('[data-close]').forEach(b => b.addEventListener('click', () => ctx.chiudiModal(o)));
      o.addEventListener('mousedown', e => { if (e.target === o) ctx.chiudiModal(o); });
    });
    const $ = id => document.getElementById(id);

    $('borsa-form').addEventListener('submit', async e => {
      e.preventDefault();
      const v = k => Math.max(0, Number($(`borsa-${k}`).value) || 0);
      const { data, error } = await db().rpc('dnd_tesoro_correggi', {
        p_campagna_id: ctx.campagna.id, p_mr: v('mr'), p_ma: v('ma'), p_me: v('me'), p_mo: v('mo'), p_mp: v('mp'),
        p_note: $('borsa-note').value,
      });
      if (error) { showToast(error.message, 'error'); return; }
      ctx.chiudiModal($('borsa-modal'));
      dopoCambio(data, 'Borsa aggiornata.');
    });

    const img = ctx.campoImmagine('oggetto');
    let editing = null;
    $('oggetto-magico').addEventListener('change', () => { $('oggetto-rarita').disabled = !$('oggetto-magico').checked; });

    apriOggetto = o => {
      editing = o;
      $('oggetto-modal-title').textContent = o ? `Modifica: ${o.nome}` : 'Nuovo Oggetto';
      $('oggetto-portatore').innerHTML = `<option value="">Bottino comune</option>` +
        ctx.personaggi.map(p => `<option value="${p.id}">${escapeHtml(p.nome)}</option>`).join('');
      $('oggetto-nome').value = o?.nome || '';
      $('oggetto-quantita').value = o?.quantita ?? 1;
      $('oggetto-portatore').value = o?.portatore_id || '';
      $('oggetto-valore').value = o?.valore || '';
      $('oggetto-magico').checked = !!o?.magico;
      $('oggetto-rarita').value = o?.rarita || 'non comune';
      $('oggetto-rarita').disabled = !o?.magico;
      $('oggetto-sintonia').checked = !!o?.sintonia;
      $('oggetto-descrizione').value = o?.descrizione || '';
      $('oggetto-error').textContent = '';
      $('oggetto-elimina').classList.toggle('dnd-hidden', !o);
      img.set(o?.immagine);
      ctx.apriModal($('oggetto-modal'));
      $('oggetto-nome').focus();
    };

    $('oggetto-form').addEventListener('submit', async e => {
      e.preventDefault();
      const magico = $('oggetto-magico').checked;
      const payload = {
        campagna_id: ctx.campagna.id,
        nome: $('oggetto-nome').value.trim(),
        quantita: Math.max(0, Number($('oggetto-quantita').value) || 0),
        portatore_id: $('oggetto-portatore').value || null,
        valore: $('oggetto-valore').value.trim() || null,
        magico,
        rarita: magico ? $('oggetto-rarita').value : null,
        sintonia: $('oggetto-sintonia').checked,
        immagine: img.get(),
        descrizione: $('oggetto-descrizione').value.trim() || null,
        updated_at: new Date().toISOString(),
      };
      const { data, error } = editing
        ? await db().from('dnd_inventario').update(payload).eq('id', editing.id).select().single()
        : await db().from('dnd_inventario').insert(payload).select().single();
      if (error) { $('oggetto-error').textContent = error.message; return; }
      if (editing?.immagine && editing.immagine !== data.immagine) DND.rimuoviImmagini([editing.immagine]);
      if (editing) Object.assign(editing, data); else oggetti.push(data);
      ctx.chiudiModal($('oggetto-modal'));
      showToast(editing ? `"${data.nome}" aggiornato.` : `"${data.nome}" finisce nello zaino.`);
      disegna();
    });

    $('oggetto-elimina').addEventListener('click', async () => {
      if (!editing || !confirm(`Eliminare "${editing.nome}" dall'inventario?`)) return;
      const { error } = await db().from('dnd_inventario').delete().eq('id', editing.id);
      if (error) { showToast(error.message, 'error'); return; }
      DND.rimuoviImmagini([editing.immagine]);
      oggetti = oggetti.filter(o => o !== editing);
      ctx.chiudiModal($('oggetto-modal'));
      showToast('Oggetto eliminato.');
      disegna();
    });
  }

  let apriOggetto = () => {};

  function apriBorsa() {
    MONETE.forEach(m => { document.getElementById(`borsa-${m.k}`).value = borsa[m.k] || 0; });
    document.getElementById('borsa-note').value = borsa.note || '';
    ctx.apriModal(document.getElementById('borsa-modal'));
  }

  return { render };
})();
