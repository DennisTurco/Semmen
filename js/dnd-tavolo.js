/**
 * dnd-tavolo.js — sezione "Tavolo" di dnd.html: gli strumenti da usare
 * durante la sessione.
 *  - Dadi: tiri liberi (d4…d100 o formula), registrati nello storico
 *    della campagna insieme a quelli fatti dalle schede; il Master può
 *    tirare in segreto.
 *  - Iniziativa: il Master prepara il combattimento (compagnia + nemici),
 *    tira, ordina e scorre i turni; i giocatori lo vedono in tempo reale.
 *  - Taccuino del Master: appunti della campagna visibili solo a lui.
 * Dati: semmen.dnd_tiri, semmen.dnd_iniziativa, semmen.dnd_note_private
 * (migrazione 017), aggiornati in tempo reale con Supabase Realtime.
 */

const DNDTavolo = (function () {
  const db = () => SemmenAuth.db();
  const DADI = [4, 6, 8, 10, 12, 20, 100];
  const TIPI = {
    pg:      { label: 'Compagnia', icon: 'fa-user-shield' },
    alleato: { label: 'Alleato',   icon: 'fa-handshake' },
    nemico:  { label: 'Nemico',    icon: 'fa-skull' },
  };

  let ctx, root;
  let tiri = [];
  let ini = null;          // riga dnd_iniziativa (o null)
  let taccuino = null;     // nota del Master sulla campagna
  let canale = null;
  let sondaggio = null;
  let tiroComeScelto = null;

  /* ── Avvio ──────────────────────────────────────────────────── */
  async function render(container, context) {
    ctx = context;
    root = container;
    root.innerHTML = `<section class="dnd-section"><div class="dnd-empty">Preparo il tavolo...</div></section>`;
    const c = ctx.campagna;
    const [t, i, n] = await Promise.all([
      db().from('dnd_tiri').select('*').eq('campagna_id', c.id).order('created_at', { ascending: false }).limit(30),
      db().from('dnd_iniziativa').select('*').eq('campagna_id', c.id).maybeSingle(),
      ctx.vedeSegreti
        ? db().from('dnd_note_private').select('*').eq('campagna_id', c.id).eq('visibilita', 'master').is('personaggio_id', null).maybeSingle()
        : { data: null },
    ]);
    if (t.error || i.error) {
      console.error('[Tavolo]', t.error || i.error);
      root.innerHTML = `<section class="dnd-section"><div class="dnd-empty">Il tavolo non è ancora pronto.
        Se sei l'amministratore, esegui supabase/migrations/017_dnd_master_tavolo.sql.</div></section>`;
      return;
    }
    tiri = t.data || [];
    ini = normalizza(i.data);
    taccuino = n.data || null;
    impostaTiroCome();
    disegna();
    ascolta();
  }

  // Con chi si tira: un proprio personaggio, se stessi o (per il Master) "Master"
  function opzioniTiroCome() {
    const io = ctx.profile;
    if (!io) return [];
    const miei = ctx.personaggi.filter(p => p.giocatori.includes(io.id))
      .map(p => ({ v: `pg:${p.id}`, label: p.nome, personaggio_id: p.id, chi: p.nome }));
    const nome = ctx.nomi[io.id] || io.username || io.full_name || 'Io';
    return [
      ...miei,
      ...(ctx.canEdit ? [{ v: 'master', label: 'Master', personaggio_id: null, chi: 'Master' }] : []),
      { v: 'io', label: nome, personaggio_id: null, chi: nome },
    ];
  }
  function impostaTiroCome() {
    const opz = opzioniTiroCome();
    const scelta = opz.find(o => o.v === tiroComeScelto) || opz[0];
    tiroComeScelto = scelta?.v || null;
    DND.impostaContestoTiri(scelta
      ? { campagna_id: ctx.campagna.id, personaggio_id: scelta.personaggio_id, chi: scelta.chi }
      : { campagna_id: ctx.campagna.id, chi: null });
  }

  /* ── Disegno ────────────────────────────────────────────────── */
  function disegna() {
    const opz = opzioniTiroCome();
    root.innerHTML = `
      <section class="dnd-section">
        <div class="dnd-section__head">
          <h2 class="dnd-section__title"><i class="fa-solid fa-dice" aria-hidden="true"></i>Il Tavolo</h2>
        </div>
        <div class="dnd-tavolo">
          <div class="dnd-tavolo__col">
            <div class="dnd-pergamena dnd-tavolo__box" id="tavolo-iniziativa">${htmlIniziativa()}</div>
            ${ctx.vedeSegreti ? `<div class="dnd-pergamena dnd-tavolo__box" id="tavolo-taccuino">${htmlTaccuino()}</div>` : ''}
          </div>
          <div class="dnd-tavolo__col">
            <div class="dnd-pergamena dnd-tavolo__box">
              <h3 class="dnd-tavolo__titolo"><i class="fa-solid fa-dice-d20" aria-hidden="true"></i>Dadi</h3>
              ${opz.length ? `
                <label class="dnd-tavolo__come">Tira come
                  <select class="form-select" id="tavolo-come">
                    ${opz.map(o => `<option value="${o.v}" ${o.v === tiroComeScelto ? 'selected' : ''}>${escapeHtml(o.label)}</option>`).join('')}
                  </select>
                </label>` : `<p class="dnd-vuoto"><a href="login.html?redirect=${encodeURIComponent('dnd.html' + location.hash)}">Accedi</a> per lasciare i tuoi tiri nello storico.</p>`}
              <div class="dnd-dadi">
                ${DADI.map(f => `<button type="button" class="dnd-dado" data-dado="${f}" aria-label="Tira un d${f}">d${f}</button>`).join('')}
              </div>
              <form class="dnd-dadi__formula" id="tavolo-formula">
                <input type="text" class="form-input" id="tavolo-formula-testo" placeholder="es. 2d6+3, 4d6, d20-1" aria-label="Formula dei dadi" autocomplete="off">
                <button type="submit" class="btn btn--primary btn--sm"><i class="fa-solid fa-dice" aria-hidden="true"></i>Tira</button>
              </form>
              ${ctx.canEdit ? `<label class="form-checkbox dnd-dadi__segreto"><input type="checkbox" id="tavolo-segreto"><span class="form-checkbox__label">Tiro segreto (lo vede solo il Master)</span></label>` : ''}
            </div>
            <div class="dnd-pergamena dnd-tavolo__box">
              <div class="dnd-tavolo__testa">
                <h3 class="dnd-tavolo__titolo"><i class="fa-solid fa-clock-rotate-left" aria-hidden="true"></i>Ultimi tiri</h3>
                ${ctx.canEdit && tiri.length ? `<button type="button" class="btn btn--ghost btn--sm" id="tavolo-svuota" title="Cancella lo storico dei tiri della campagna"><i class="fa-solid fa-broom" aria-hidden="true"></i>Svuota</button>` : ''}
              </div>
              <ul class="dnd-tiri" id="tavolo-tiri">${htmlTiri()}</ul>
            </div>
          </div>
        </div>
      </section>`;
    collega();
  }

  function htmlTiri() {
    if (!tiri.length) return '<li class="dnd-vuoto">Ancora nessun tiro. I dadi sono impazienti.</li>';
    return tiri.map(t => `
      <li class="dnd-tiro ${t.esito ? `dnd-tiro--${t.esito}` : ''} ${t.segreto ? 'dnd-tiro--segreto' : ''}">
        <span class="dnd-tiro__tot">${t.totale}</span>
        <span class="dnd-tiro__cosa">
          <strong>${escapeHtml(t.chi || ctx.nomi[t.user_id] || 'Qualcuno')}</strong> · ${escapeHtml(t.etichetta)}
          ${t.segreto ? '<i class="fa-solid fa-eye-slash" title="Tiro segreto" aria-label="Tiro segreto"></i>' : ''}
          <small>${escapeHtml(t.dettaglio || '')}${t.esito === 'critico' ? ' · CRITICO!' : t.esito === 'fallimento' ? ' · fallimento critico' : ''}</small>
        </span>
        <time class="dnd-tiro__ora" datetime="${t.created_at}">${new Date(t.created_at).toLocaleTimeString('it-IT', { hour: '2-digit', minute: '2-digit' })}</time>
      </li>`).join('');
  }

  /* ── Iniziativa ─────────────────────────────────────────────── */
  // Le voci arrivano da un campo JSON: si tengono solo campi e tipi attesi
  const numero = x => (x === null || x === undefined || x === '' || !isFinite(Number(x)) ? null : Math.trunc(Number(x)));
  function normalizza(riga) {
    if (!riga) return null;
    const voci = (Array.isArray(riga.voci) ? riga.voci : []).filter(v => v && v.nome).map(v => ({
      id: String(v.id || nuovoId()).replace(/[^\w-]/g, ''),
      nome: String(v.nome).slice(0, 80),
      tipo: TIPI[v.tipo] ? v.tipo : 'nemico',
      personaggio_id: v.personaggio_id ? String(v.personaggio_id).replace(/[^\w-]/g, '') : null,
      valore: numero(v.valore),
      pf_max: numero(v.pf_max),
      pf: numero(v.pf),
    }));
    return { ...riga, voci, round: Math.max(1, numero(riga.round) || 1), turno: Math.max(0, numero(riga.turno) || 0) };
  }

  const ordinate = () => (ini?.voci || []).slice().sort((a, b) => (Number(b.valore) || -99) - (Number(a.valore) || -99));
  const pgDi = v => v.personaggio_id && ctx.personaggi.find(p => p.id === v.personaggio_id);
  const modIniziativa = p => p.iniziativa ?? DND.mod(p.destrezza);

  function htmlIniziativa() {
    const attivo = ini?.attivo && ini.voci?.length;
    const m = ctx.canEdit;
    const testa = `<div class="dnd-tavolo__testa">
      <h3 class="dnd-tavolo__titolo"><i class="fa-solid fa-khanda" aria-hidden="true"></i>Iniziativa${attivo ? ` <span class="dnd-iniziativa__round">Round ${ini.round}</span>` : ''}</h3>
      ${m && attivo ? `<button type="button" class="btn btn--ghost btn--sm" data-ini="fine"><i class="fa-solid fa-flag-checkered" aria-hidden="true"></i>Fine combattimento</button>` : ''}
    </div>`;

    if (!ini?.voci?.length) {
      return testa + (m
        ? `<p class="dnd-vuoto">Nessun combattimento in corso.</p>
           <div class="dnd-iniziativa__azioni">
             <button type="button" class="btn btn--primary btn--sm" data-ini="compagnia"><i class="fa-solid fa-users" aria-hidden="true"></i>Aggiungi la compagnia</button>
           </div>${formVoce()}`
        : '<p class="dnd-vuoto">Nessun combattimento in corso. Quando il Master lo inizia, l\'ordine dei turni compare qui.</p>');
    }

    const lista = ordinate();
    const turno = Math.min(ini.turno, lista.length - 1);
    return testa + `
      <ol class="dnd-iniziativa">
        ${lista.map((v, i) => {
          const p = pgDi(v);
          const pf = p ? { att: p.pf_attuali ?? p.pf_massimi, max: p.pf_massimi } : (v.pf_max ? { att: v.pf ?? v.pf_max, max: v.pf_max } : null);
          const corrente = attivo && i === turno;
          return `
            <li class="dnd-iniziativa__voce dnd-iniziativa__voce--${v.tipo || 'nemico'} ${corrente ? 'is-turno' : ''} ${pf && pf.att <= 0 ? 'is-a-terra' : ''}" ${corrente ? 'aria-current="step"' : ''}>
              ${m ? `<input type="number" class="form-input dnd-iniziativa__val" data-valore="${v.id}" value="${v.valore ?? ''}" aria-label="Iniziativa di ${escapeHtml(v.nome)}">`
                  : `<span class="dnd-iniziativa__val">${v.valore ?? '—'}</span>`}
              <span class="dnd-iniziativa__nome">
                <i class="fa-solid ${TIPI[v.tipo]?.icon || 'fa-skull'}" aria-hidden="true" title="${TIPI[v.tipo]?.label || ''}"></i>
                ${p ? `<a href="dnd-scheda.html#${p.id}">${escapeHtml(v.nome)}</a>` : escapeHtml(v.nome)}
                ${p ? DND.htmlCondizioni(p, true) : ''}
              </span>
              ${pf ? `<span class="dnd-iniziativa__pf" title="Punti ferita">
                ${m && !p ? `<button type="button" class="dnd-hp__btn dnd-hp__btn--mini" data-pf="${v.id}" data-delta="-1" aria-label="Togli un PF a ${escapeHtml(v.nome)}">−</button>` : ''}
                <span>${pf.att}/${pf.max}</span>
                ${m && !p ? `<button type="button" class="dnd-hp__btn dnd-hp__btn--mini" data-pf="${v.id}" data-delta="1" aria-label="Aggiungi un PF a ${escapeHtml(v.nome)}">+</button>` : ''}
              </span>` : ''}
              ${m ? `<button type="button" class="dnd-iniziativa__togli" data-togli="${v.id}" aria-label="Togli ${escapeHtml(v.nome)} dal combattimento" title="Togli"><i class="fa-solid fa-xmark" aria-hidden="true"></i></button>` : ''}
            </li>`;
        }).join('')}
      </ol>
      ${m ? `
        <div class="dnd-iniziativa__azioni">
          ${attivo
            ? `<button type="button" class="btn btn--outline btn--sm" data-ini="indietro" aria-label="Turno precedente"><i class="fa-solid fa-backward-step" aria-hidden="true"></i></button>
               <button type="button" class="btn btn--primary btn--sm" data-ini="avanti"><i class="fa-solid fa-forward-step" aria-hidden="true"></i>Turno successivo</button>`
            : `<button type="button" class="btn btn--outline btn--sm" data-ini="tira"><i class="fa-solid fa-dice-d20" aria-hidden="true"></i>Tira per chi manca</button>
               <button type="button" class="btn btn--primary btn--sm" data-ini="inizia"><i class="fa-solid fa-play" aria-hidden="true"></i>Inizia</button>`}
          ${ctx.personaggi.some(p => !p.png && p.stato === 'attivo' && !(ini.voci || []).some(v => v.personaggio_id === p.id))
            ? `<button type="button" class="btn btn--ghost btn--sm" data-ini="compagnia"><i class="fa-solid fa-users" aria-hidden="true"></i>Aggiungi la compagnia</button>` : ''}
        </div>
        ${formVoce()}` : ''}`;
  }

  function formVoce() {
    return `
      <form class="dnd-iniziativa__nuova" id="tavolo-nuova-voce">
        <input type="text" class="form-input" name="nome" placeholder="Nome (es. Goblin 1)" aria-label="Nome" required>
        <input type="number" class="form-input" name="valore" placeholder="Init." aria-label="Iniziativa (vuoto = da tirare)">
        <input type="number" class="form-input" name="pf" placeholder="PF" min="1" aria-label="Punti ferita">
        <select class="form-select" name="tipo" aria-label="Tipo">
          <option value="nemico">Nemico</option><option value="alleato">Alleato</option>
        </select>
        <button type="submit" class="btn btn--outline btn--sm"><i class="fa-solid fa-plus" aria-hidden="true"></i>Aggiungi</button>
      </form>`;
  }

  // Salva lo stato del combattimento. Scrive il Master; i giocatori possono
  // solo aggiungere il proprio tiro dalla scheda prima dell'inizio
  // (funzione dnd_iniziativa_tiro), e il tempo reale li fa arrivare qui.
  async function salvaIni(nuovo) {
    const riga = { campagna_id: ctx.campagna.id, attivo: false, round: 1, turno: 0, voci: [], ...ini, ...nuovo, updated_at: new Date().toISOString() };
    ini = riga;
    disegnaIniziativa();
    const { error } = await db().from('dnd_iniziativa').upsert(riga);
    if (error) { showToast(`Iniziativa non salvata: ${error.message}`, 'error'); return false; }
    return true;
  }

  // "Tocca a te" sul telefono dei giocatori del personaggio di turno.
  // Si aspetta un attimo: se il Master scorre più turni di fila parte
  // solo l'ultimo. Senza notifiche configurate la chiamata fallisce in silenzio.
  let timerTurno = null;
  function avvisaTurno() {
    clearTimeout(timerTurno);
    const id = ctx.campagna.id;
    timerTurno = setTimeout(() => {
      const voce = ordinate()[ini?.turno];
      if (!ini?.attivo || !voce?.personaggio_id || ctx.campagna.id !== id) return;
      SemmenAuth.client.functions.invoke('semmen-notifica', { body: { turno_campagna_id: id } })
        .catch(() => { /* notifiche non attive: pazienza */ });
    }, 1500);
  }

  function disegnaIniziativa() {
    const box = document.getElementById('tavolo-iniziativa');
    if (!box) return;
    // Se il Master sta scrivendo nel modulo, non glielo cancelliamo sotto le dita
    const attivoEl = document.activeElement;
    if (attivoEl && box.contains(attivoEl) && attivoEl.closest('#tavolo-nuova-voce')) return;
    box.innerHTML = htmlIniziativa();
    collegaIniziativa();
  }

  const nuovoId = () => (crypto.randomUUID ? crypto.randomUUID() : String(Date.now() + Math.random()));

  function collegaIniziativa() {
    const box = document.getElementById('tavolo-iniziativa');
    box.querySelectorAll('[data-ini]').forEach(b => b.addEventListener('click', () => azioneIni(b.dataset.ini)));
    box.querySelectorAll('[data-valore]').forEach(inp => inp.addEventListener('change', () => {
      const voci = ini.voci.map(v => (v.id === inp.dataset.valore ? { ...v, valore: inp.value === '' ? null : Number(inp.value) } : v));
      salvaIni({ voci });
    }));
    box.querySelectorAll('[data-togli]').forEach(b => b.addEventListener('click', () => {
      const lista = ordinate();
      const idx = lista.findIndex(v => v.id === b.dataset.togli);
      const voci = ini.voci.filter(v => v.id !== b.dataset.togli);
      // Chi esce prima del turno corrente sposta indietro il segnalino
      const turno = idx > -1 && idx < ini.turno ? ini.turno - 1 : ini.turno;
      salvaIni({ voci, turno: Math.max(0, Math.min(turno, voci.length - 1)), attivo: ini.attivo && voci.length > 0 });
    }));
    box.querySelectorAll('[data-pf]').forEach(b => b.addEventListener('click', () => {
      const voci = ini.voci.map(v => (v.id === b.dataset.pf
        ? { ...v, pf: Math.max(0, Math.min(v.pf_max, (v.pf ?? v.pf_max) + Number(b.dataset.delta))) } : v));
      salvaIni({ voci });
    }));
    const form = document.getElementById('tavolo-nuova-voce');
    form?.addEventListener('submit', e => {
      e.preventDefault();
      const f = new FormData(form);
      const pf = Number(f.get('pf')) || null;
      const voce = {
        id: nuovoId(), nome: String(f.get('nome')).trim(), tipo: f.get('tipo'),
        valore: f.get('valore') === '' ? null : Number(f.get('valore')),
        pf_max: pf, pf,
      };
      if (!voce.nome) return;
      form.reset();
      document.activeElement?.blur();
      salvaIni({ voci: [...(ini?.voci || []), voce] });
    });
  }

  function azioneIni(azione) {
    const voci = ini?.voci || [];
    const n = voci.length;
    if (azione === 'compagnia') {
      const nuovi = ctx.personaggi
        .filter(p => !p.png && p.stato === 'attivo' && !voci.some(v => v.personaggio_id === p.id))
        .map(p => ({ id: nuovoId(), nome: p.nome, tipo: 'pg', personaggio_id: p.id, valore: null }));
      if (!nuovi.length) { showToast('La compagnia è già tutta schierata.'); return; }
      salvaIni({ voci: [...voci, ...nuovi] });
    } else if (azione === 'tira') {
      // d20 + modificatore per chi non ha ancora un valore (la compagnia usa la propria iniziativa)
      const tirati = voci.map(v => {
        if (v.valore != null) return v;
        const p = pgDi(v);
        const mod = p ? modIniziativa(p) : 0;
        return { ...v, valore: 1 + Math.floor(Math.random() * 20) + mod };
      });
      salvaIni({ voci: tirati });
      showToast('Iniziativa tirata per chi mancava.');
    } else if (azione === 'inizia') {
      if (voci.some(v => v.valore == null) && !confirm('Qualcuno non ha ancora un valore di iniziativa: iniziare lo stesso?')) return;
      salvaIni({ attivo: true, round: 1, turno: 0 }).then(ok => ok && avvisaTurno());
    } else if (azione === 'avanti' && n) {
      const fine = ini.turno + 1 >= n;
      salvaIni({ turno: fine ? 0 : ini.turno + 1, round: fine ? ini.round + 1 : ini.round }).then(ok => ok && avvisaTurno());
    } else if (azione === 'indietro' && n) {
      if (ini.turno === 0 && ini.round === 1) return;
      const inizio = ini.turno === 0;
      salvaIni({ turno: inizio ? n - 1 : ini.turno - 1, round: inizio ? ini.round - 1 : ini.round });
    } else if (azione === 'fine') {
      if (!confirm('Chiudere il combattimento e svuotare l\'ordine di iniziativa?')) return;
      salvaIni({ attivo: false, round: 1, turno: 0, voci: [] });
      showToast('Combattimento concluso.');
    }
  }

  /* ── Taccuino del Master ────────────────────────────────────── */
  function htmlTaccuino(modifica = false) {
    return `
      <div class="dnd-tavolo__testa">
        <h3 class="dnd-tavolo__titolo"><i class="fa-solid fa-book-skull" aria-hidden="true"></i>Taccuino del Master</h3>
        ${modifica ? '' : `<button type="button" class="btn btn--ghost btn--sm" data-taccuino-modifica><i class="fa-solid fa-pen" aria-hidden="true"></i>${taccuino?.testo ? 'Modifica' : 'Scrivi'}</button>`}
      </div>
      ${modifica
        ? `<textarea class="form-textarea" rows="10" id="taccuino-testo" aria-label="Taccuino del Master">${escapeHtml(taccuino?.testo || '')}</textarea>
           <div class="dnd-nota-privata__azioni">
             <button type="button" class="btn btn--primary btn--sm" data-taccuino-salva><i class="fa-solid fa-floppy-disk" aria-hidden="true"></i>Salva</button>
             <button type="button" class="btn btn--ghost btn--sm" data-taccuino-annulla>Annulla</button>
           </div>`
        : taccuino?.testo ? `<div class="dnd-testo">${DND.md(taccuino.testo)}</div>`
        : '<p class="dnd-vuoto">Trame in sospeso, nomi da ricordare, segreti dei PNG: lo vedi solo tu. Puoi citare le voci con [[Nome]].</p>'}`;
  }

  function collegaTaccuino() {
    const box = document.getElementById('tavolo-taccuino');
    if (!box) return;
    box.querySelector('[data-taccuino-modifica]')?.addEventListener('click', () => {
      box.innerHTML = htmlTaccuino(true);
      collegaTaccuino();
      document.getElementById('taccuino-testo').focus();
    });
    box.querySelector('[data-taccuino-annulla]')?.addEventListener('click', () => { box.innerHTML = htmlTaccuino(); collegaTaccuino(); });
    box.querySelector('[data-taccuino-salva]')?.addEventListener('click', async () => {
      const testo = document.getElementById('taccuino-testo').value.trim() || null;
      const { data, error } = taccuino
        ? await db().from('dnd_note_private').update({ testo, updated_at: new Date().toISOString() }).eq('id', taccuino.id).select().single()
        : await db().from('dnd_note_private').insert({ campagna_id: ctx.campagna.id, visibilita: 'master', testo }).select().single();
      if (error) { showToast(`Taccuino non salvato: ${error.message}`, 'error'); return; }
      taccuino = data;
      showToast('Taccuino salvato.');
      box.innerHTML = htmlTaccuino();
      collegaTaccuino();
    });
  }

  /* ── Collegamenti ───────────────────────────────────────────── */
  function collega() {
    const segreto = () => !!document.getElementById('tavolo-segreto')?.checked;
    document.getElementById('tavolo-come')?.addEventListener('change', e => { tiroComeScelto = e.target.value; impostaTiroCome(); });
    root.querySelectorAll('[data-dado]').forEach(b => b.addEventListener('click', () => {
      const f = Number(b.dataset.dado);
      if (f === 20) DND.tira('d20', 0, { segreto: segreto() });
      else DND.tiraFormula(`d${f}`, `1d${f}`, { segreto: segreto() });
      b.classList.remove('is-rotola');
      void b.offsetWidth;   // riavvia l'animazione
      b.classList.add('is-rotola');
    }));
    document.getElementById('tavolo-formula').addEventListener('submit', e => {
      e.preventDefault();
      const testo = document.getElementById('tavolo-formula-testo').value.trim();
      if (testo) DND.tiraFormula(testo, testo, { segreto: segreto() });
    });
    document.getElementById('tavolo-svuota')?.addEventListener('click', async () => {
      if (!confirm('Cancellare tutto lo storico dei tiri di questa campagna?')) return;
      const { error } = await db().from('dnd_tiri').delete().eq('campagna_id', ctx.campagna.id);
      if (error) { showToast(error.message, 'error'); return; }
      tiri = [];
      disegna();
    });
    collegaIniziativa();
    collegaTaccuino();
  }

  /* ── Tempo reale ────────────────────────────────────────────── */
  function ascolta() {
    smetti();
    const id = ctx.campagna.id;
    const ancoraQui = () => root.isConnected && root.querySelector('#tavolo-tiri') && ctx.campagna.id === id;
    const nuovoTiro = t => {
      if (!ancoraQui()) return smetti();
      if (tiri.some(x => x.id === t.id)) return;
      tiri = [t, ...tiri].slice(0, 30);
      const ul = document.getElementById('tavolo-tiri');
      ul.innerHTML = htmlTiri();
      ul.firstElementChild?.classList.add('is-nuovo');
    };
    const nuovaIni = riga => {
      if (!ancoraQui()) return smetti();
      ini = normalizza(riga);
      disegnaIniziativa();
    };
    const ricarica = async () => {
      if (!ancoraQui()) return smetti();
      const [t, i] = await Promise.all([
        db().from('dnd_tiri').select('*').eq('campagna_id', id).order('created_at', { ascending: false }).limit(30),
        db().from('dnd_iniziativa').select('*').eq('campagna_id', id).maybeSingle(),
      ]);
      if (!ancoraQui()) return;
      if (!t.error) { tiri = t.data || []; document.getElementById('tavolo-tiri').innerHTML = htmlTiri(); }
      if (!i.error && JSON.stringify(normalizza(i.data)) !== JSON.stringify(ini)) nuovaIni(i.data);
    };

    if (SemmenAuth.client?.channel) {
      canale = SemmenAuth.client.channel(`tavolo-${id}`)
        .on('postgres_changes', { event: 'INSERT', schema: 'semmen', table: 'dnd_tiri', filter: `campagna_id=eq.${id}` }, p => nuovoTiro(p.new))
        .on('postgres_changes', { event: '*', schema: 'semmen', table: 'dnd_iniziativa', filter: `campagna_id=eq.${id}` },
          p => nuovaIni(p.eventType === 'DELETE' ? null : p.new))
        .subscribe(stato => {
          // Senza Realtime (non attivo sul progetto, rete che lo blocca) si ricontrolla ogni 20 secondi
          if ((stato === 'CHANNEL_ERROR' || stato === 'TIMED_OUT') && !sondaggio) sondaggio = setInterval(ricarica, 20000);
        });
    } else {
      sondaggio = setInterval(ricarica, 20000);
    }
    // I tiri fatti da questa pagina arrivano subito, anche senza Realtime
    document.addEventListener('dnd:tiro', aggiornaDopoTiro);
  }

  // Dopo un proprio tiro si rilegge lo storico (Realtime potrebbe non esserci)
  let timerTiro = null;
  function aggiornaDopoTiro() {
    clearTimeout(timerTiro);
    timerTiro = setTimeout(async () => {
      if (!root?.isConnected || !document.getElementById('tavolo-tiri')) return;
      const { data, error } = await db().from('dnd_tiri').select('*').eq('campagna_id', ctx.campagna.id)
        .order('created_at', { ascending: false }).limit(30);
      if (error || !document.getElementById('tavolo-tiri')) return;
      const primo = tiri[0]?.id;
      tiri = data || [];
      const ul = document.getElementById('tavolo-tiri');
      ul.innerHTML = htmlTiri();
      if (tiri[0] && tiri[0].id !== primo) ul.firstElementChild?.classList.add('is-nuovo');
      // Il pulsante "Svuota" compare dopo il primo tiro
      if (ctx.canEdit && !document.getElementById('tavolo-svuota') && tiri.length) disegna();
    }, 400);
  }

  function smetti() {
    if (canale) { SemmenAuth.client.removeChannel(canale); canale = null; }
    if (sondaggio) { clearInterval(sondaggio); sondaggio = null; }
    document.removeEventListener('dnd:tiro', aggiornaDopoTiro);
  }

  return { render };
})();
