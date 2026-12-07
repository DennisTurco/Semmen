/**
 * dnd-scheda.js — scheda personaggio a tema (dnd-scheda.html#<id>).
 * Editor/Admin creano (dnd-scheda.html?nuovo=<campagna_id>), modificano
 * ed eliminano; i giocatori collegati alla scheda possono aggiornarla
 * (PF, equipaggiamento, note...). Clic su caratteristiche/abilità = tiro d20.
 */

(function () {
  const db = () => SemmenAuth.db();
  const schedaEl = document.getElementById('scheda');
  const hintEl   = document.getElementById('scheda-hint');
  const indietro = document.getElementById('scheda-indietro');

  let profile   = null;
  let isEditor  = false;    // Editor/Admin del sito
  let gestisce  = false;    // Editor/Admin o Master della campagna di questa scheda
  let note      = [];       // note private visibili a chi guarda (dnd_note_private)
  let pg        = null;     // riga dnd_personaggi
  let giocatori = [];       // user_id collegati
  let campagna  = null;
  let nomi      = {};

  const puoModificare = () => gestisce || (!!profile && giocatori.includes(profile.id));
  const eMaster = c => isEditor || (!!profile && !!c && c.master_id === profile.id);
  // Appunti del Master: li vede il Master, un Admin, o un Editor se la campagna non ha Master
  const vedeSegreti = () => !!profile && (profile.role === 'admin' || campagna?.master_id === profile.id || (!campagna?.master_id && isEditor));

  // I quattro riquadri della personalità, come sulla scheda cartacea
  const PERSONALITA = [['tratti', 'Tratti caratteriali'], ['ideali', 'Ideali'], ['legami', 'Legami'], ['difetti', 'Difetti']];

  // Numero di dadi vita dal testo: "3d10" → 3, "2d10 + 1d8" → 3
  const contaDadi = t => (String(t || '').match(/\d*\s*d\s*\d+/gi) || []).reduce((n, m) => n + (parseInt(m, 10) || 1), 0);
  const dadiRimasti = () => {
    const tot = contaDadi(pg.dadi_vita);
    return Math.max(0, Math.min(tot, pg.dadi_vita_rimasti ?? tot));
  };
  // Incantesimi conosciuti, con l'indice originale (serve per segnarli preparati)
  const listaIncantesimi = () => (Array.isArray(pg.incantesimi_lista) ? pg.incantesimi_lista : [])
    .map((x, i) => ({ ...x, i, livello: Number(x?.livello) || 0 })).filter(x => x.nome);
  const slotTotali = l => Math.max(0, Number((pg.slot_incantesimi || [])[l - 1]) || 0);
  const slotSpesi  = l => Math.max(0, Math.min(slotTotali(l), Number((pg.slot_spesi || [])[l - 1]) || 0));
  const armiValide = () => (Array.isArray(pg.armi) ? pg.armi : []).filter(a => a && a.nome);
  const haBonus = a => a.bonus !== null && a.bonus !== undefined && a.bonus !== '';

  /* ── Avvio ──────────────────────────────────────────────────── */
  document.addEventListener('DOMContentLoaded', async () => {
    if (!SemmenAuth.configured) { messaggio('Supabase non è ancora configurato per questo sito.'); return; }
    profile  = await SemmenAuth.getProfile();
    isEditor = DND.isEditor(profile);

    const nuovoIn = new URLSearchParams(location.search).get('nuovo');
    if (nuovoIn) {
      const { data } = await db().from('dnd_campagne').select('id, titolo, master_id').eq('id', nuovoIn).single();
      campagna = data;
      gestisce = eMaster(campagna);
      if (!gestisce) { messaggio('Solo il Master della campagna, gli Editor e gli Admin possono creare nuovi personaggi.'); return; }
      indietro.href = `dnd.html#${nuovoIn}`;
      schedaEl.innerHTML = '';
      apriModifica({ campagna_id: nuovoIn, livello: 1, stato: 'attivo', tiri_salvezza: [], abilita: [] });
      return;
    }
    await carica(location.hash.slice(1));
  });

  window.addEventListener('hashchange', () => carica(location.hash.slice(1)));

  function messaggio(testo) {
    schedaEl.innerHTML = `<div class="dnd-empty" style="margin-top:2rem;">${testo}</div>`;
  }

  async function carica(id) {
    if (!id) { messaggio('Nessun personaggio selezionato. <a href="dnd.html">Torna alle campagne</a>.'); return; }
    const [{ data, error }, { data: link }] = await Promise.all([
      db().from('dnd_personaggi').select('*, dnd_campagne(id, titolo, master_id)').eq('id', id).maybeSingle(),
      db().from('dnd_personaggio_utenti').select('user_id').eq('personaggio_id', id),
    ]);
    if (error || !data) { messaggio('Questo personaggio non esiste, o è caduto nell\'oblio.'); return; }
    pg = data;
    campagna = data.dnd_campagne;
    giocatori = (link || []).map(l => l.user_id);
    gestisce = eMaster(campagna);
    const [nomiRes, , noteRes] = await Promise.all([
      DND.nomiUtenti(), DND.caricaIndice(pg.campagna_id),
      profile ? db().from('dnd_note_private').select('*').eq('personaggio_id', id) : { data: [] },
    ]);
    nomi = nomiRes;
    // Senza la migrazione 017 la tabella non c'è: niente note, la scheda funziona lo stesso
    note = noteRes.error ? [] : noteRes.data || [];
    // I tiri fatti da questa scheda finiscono nello storico della campagna
    DND.impostaContestoTiri({ campagna_id: pg.campagna_id, personaggio_id: pg.id, chi: pg.nome });
    indietro.href = `dnd.html#${pg.campagna_id}`;
    indietro.lastChild.textContent = campagna ? `Torna a ${campagna.titolo}` : 'Torna alla campagna';
    document.title = `${pg.nome} | La Setta del Semmen`;
    render();
  }

  /* ── Render scheda ──────────────────────────────────────────── */
  function render() {
    const bc  = DND.bonusCompetenza(pg);
    const ts  = new Set(pg.tiri_salvezza || []);
    const ab  = new Set(pg.abilita || []);
    const modDi = key => DND.mod(pg[key]);
    const perc = 10 + modDi('saggezza') + (ab.has('percezione') ? bc : 0);
    const iniz = pg.iniziativa ?? modDi('destrezza');
    const pfMax = pg.pf_massimi;
    const pfAtt = pg.pf_attuali ?? pfMax;
    const pfPerc = pfMax ? Math.max(0, Math.min(100, Math.round(100 * pfAtt / pfMax))) : 0;
    const editabile = puoModificare();
    const nomiGiocatori = giocatori.map(id => nomi[id]).filter(Boolean);
    const stato = pg.stato !== 'attivo' ? DND.STATI[pg.stato] : null;

    const tag = (label, value) => `
      <div class="dnd-tag"><div class="dnd-tag__value">${escapeHtml(value ?? '') || '&nbsp;'}</div><div class="dnd-tag__label">${label}</div></div>`;
    // Riquadro di testo; "righe" = righe vuote in più, visibili sulla carta stampata
    const box = (titolo, testo, righe = 4, extra = '') => `
      <div class="dnd-box dnd-box--scrivi">
        <p class="dnd-box__title dnd-box__title--top">${titolo}</p>
        ${extra}
        ${testo ? `<div class="dnd-testo">${DND.md(testo)}</div>` : extra ? '' : '<p class="dnd-vuoto dnd-solo-schermo">—</p>'}
        <div class="dnd-righe" style="--righe:${righe}" aria-hidden="true"></div>
      </div>`;
    const cerchi = n => '<span class="dnd-cerchio" aria-hidden="true"></span>'.repeat(n);
    // Contatore con − / + (PF temporanei, dadi vita) per chi può modificare
    const contatore = (campo, label, attivo) => `
      <span class="dnd-campo">
        <span class="dnd-campo__label">${label}</span>
        <span class="dnd-contatore">
          ${editabile && attivo ? `<button type="button" class="dnd-hp__btn dnd-hp__btn--mini" data-conta="${campo}" data-delta="-1" aria-label="${label}: togli uno">−</button>` : ''}
          <span class="dnd-contatore__val" id="conta-${campo}">${testoContatore(campo)}</span>
          ${editabile && attivo ? `<button type="button" class="dnd-hp__btn dnd-hp__btn--mini" data-conta="${campo}" data-delta="1" aria-label="${label}: aggiungi uno">+</button>` : ''}
        </span>
      </span>`;

    // Armi: clic su nome o bonus = tiro per colpire, clic sui danni = tiro dei danni
    const armi = armiValide();
    const tabellaArmi = armi.length ? `
      <table class="dnd-armi">
        <thead><tr><th>Nome</th><th>Bonus</th><th>Danni / Tipo</th></tr></thead>
        <tbody>
          ${armi.map(a => {
            const tiro = `data-roll="Attacco con ${escapeHtml(a.nome)}" data-mod="${Number(a.bonus) || 0}" title="Tira per colpire"`;
            return `<tr>
              <td ${tiro}>${escapeHtml(a.nome)}</td>
              <td ${tiro}>${haBonus(a) ? DND.fmtMod(Number(a.bonus)) : '—'}</td>
              <td ${a.danni ? `data-danni="${escapeHtml(a.danni)}" data-arma="${escapeHtml(a.nome)}" title="Tira i danni"` : ''}>${escapeHtml(a.danni || '—')}</td>
            </tr>`;
          }).join('')}
        </tbody>
      </table>` : '';

    const personalita = PERSONALITA.map(([k, l]) => `
      <h3 class="dnd-magia__h">${l}</h3>
      ${pg[k] ? `<div class="dnd-testo">${DND.md(pg[k])}</div>` : '<p class="dnd-vuoto dnd-solo-schermo">—</p>'}`).join('');

    // Incantesimi: caratteristica da incantatore, CD e bonus di attacco
    const carInc = pg.caratteristica_incantatore;
    const modInc = carInc ? modDi(carInc) : null;
    // Incantesimi divisi per livello (0 = trucchetti), come sul retro della scheda cartacea:
    // a schermo solo i livelli con incantesimi o slot
    const incantesimi = listaIncantesimi();
    const livelli = Array.from({ length: 10 }, (_, l) => l)
      .filter(l => incantesimi.some(x => x.livello === l) || slotTotali(l) > 0);
    const haMagia = carInc || pg.incantesimi || livelli.length;
    // Slot: cerchi pieni = spesi; clic per spenderli o recuperarli
    const cerchiSlot = l => Array.from({ length: slotTotali(l) }, (_, k) => {
      const speso = k < slotSpesi(l) ? 'is-speso' : '';
      return editabile
        ? `<button type="button" class="dnd-cerchio dnd-cerchio--slot ${speso}" data-slot="${l}" data-k="${k + 1}" aria-label="Slot di ${l}° livello n. ${k + 1}${speso ? ', speso' : ''}"></button>`
        : `<span class="dnd-cerchio ${speso}" aria-hidden="true"></span>`;
    }).join('');
    const htmlLivelli = livelli.map(l => {
      const voci = incantesimi.filter(x => x.livello === l);
      const cliccabile = editabile && l > 0;
      return `
        <div class="dnd-livello">
          <h3 class="dnd-magia__h">
            <span class="dnd-livello__num">${l}</span>${l === 0 ? 'Trucchetti' : `${l}° livello`}
            ${l > 0 && slotTotali(l) ? `<span class="dnd-livello__slot" title="Slot: i cerchi pieni sono spesi">${cerchiSlot(l)}</span>` : ''}
          </h3>
          ${voci.length ? `<ul class="dnd-rolls dnd-incantesimi">${voci.map(x => `
            <li class="${x.preparato ? 'prof' : ''} ${cliccabile ? '' : 'dnd-fisso'}" ${cliccabile ? `data-prepara="${x.i}" title="${x.preparato ? 'Togli dai preparati' : 'Segna come preparato'}"` : ''}>
              ${l > 0 ? '<span class="pip"></span>' : '<span class="dnd-incantesimi__punto" aria-hidden="true">✦</span>'}${escapeHtml(x.nome)}
            </li>`).join('')}</ul>` : '<p class="dnd-vuoto">—</p>'}
        </div>`;
    }).join('');
    const monete = [['mp', 'Platino'], ['mo', 'Oro'], ['me', 'Electrum'], ['ma', 'Argento'], ['mr', 'Rame']];

    schedaEl.innerHTML = `
      <div class="dnd-sheet__actions dnd-sheet__actions--top">
        <button type="button" class="btn btn--outline" id="pg-condividi"><i class="fa-brands fa-whatsapp" aria-hidden="true"></i>Condividi</button>
        <button type="button" class="btn btn--outline" id="pg-stampa"><i class="fa-solid fa-print" aria-hidden="true"></i>Stampa scheda</button>
        ${editabile ? `
          <button type="button" class="btn btn--ghost" id="pg-riposo-breve"><i class="fa-solid fa-mug-hot" aria-hidden="true"></i>Riposo breve</button>
          <button type="button" class="btn btn--ghost" id="pg-riposo-lungo"><i class="fa-solid fa-campground" aria-hidden="true"></i>Riposo lungo</button>
          ${gestisce && (pg.livello || 1) < 20 ? `<button type="button" class="btn btn--ghost" id="pg-livello"><i class="fa-solid fa-angles-up" aria-hidden="true"></i>Sali di livello</button>` : ''}
          <button type="button" class="btn btn--primary" id="pg-modifica"><i class="fa-solid fa-pen" aria-hidden="true"></i>Modifica scheda</button>` : ''}
      </div>
      <article class="dnd-sheet">
        ${stato ? `<span class="dnd-sheet__stamp">${stato.label}</span>` : ''}
        <header class="dnd-sheet__head">
          ${pg.ritratto
            ? `<img class="dnd-sheet__portrait" src="${escapeHtml(pg.ritratto)}" alt="${escapeHtml(pg.nome)}" data-zoom>`
            : `<div class="dnd-sheet__portrait"><i class="fa-solid ${pg.png ? 'fa-mask' : 'fa-user-shield'}" aria-hidden="true"></i></div>`}
          <div>
            <h1 class="dnd-sheet__name">${escapeHtml(pg.nome)}</h1>
            <div class="dnd-sheet__tags">
              ${tag('Classe e Livello', [pg.classe, `Liv. ${pg.livello}`].filter(Boolean).join(' · '))}
              ${tag('Razza', pg.razza)}
              ${tag('Background', pg.background)}
              ${tag('Allineamento', pg.allineamento)}
              ${tag('Punti Esperienza', pg.esperienza)}
              ${tag('Campagna', campagna?.titolo)}
            </div>
            <p class="dnd-sheet__players">${pg.png
              ? '<i class="fa-solid fa-mask" aria-hidden="true"></i>Personaggio non giocante'
              : `<i class="fa-solid fa-dice-d20" aria-hidden="true"></i>${nomiGiocatori.length ? `Giocato da ${giocatori.filter(id => nomi[id]).map(id => `<a class="link-profilo" href="profilo.html?id=${id}">${escapeHtml(nomi[id])}</a>`).join(', ')}` : 'Nessun giocatore collegato'}`}</p>
            ${DND.htmlCondizioni(pg)}
            ${editabile ? `
              <details class="dnd-condizioni-edit">
                <summary><i class="fa-solid fa-heart-crack" aria-hidden="true"></i>Condizioni</summary>
                <div class="dnd-chips">
                  ${DND.CONDIZIONI.map(c => {
                    const on = (pg.condizioni || []).includes(c.key);
                    return `<button type="button" data-condizione="${c.key}" class="${on ? 'active' : ''}" aria-pressed="${on}"><i class="fa-solid ${c.icon}" aria-hidden="true"></i>${c.label}</button>`;
                  }).join('')}
                </div>
                <div class="dnd-contatore dnd-contatore--indeb">
                  <span class="dnd-campo__label">Indebolimento</span>
                  <button type="button" class="dnd-hp__btn dnd-hp__btn--mini" data-indeb="-1" aria-label="Togli un livello di indebolimento">−</button>
                  <span class="dnd-contatore__val">${Number(pg.indebolimento) || 0}</span>
                  <button type="button" class="dnd-hp__btn dnd-hp__btn--mini" data-indeb="1" aria-label="Aggiungi un livello di indebolimento">+</button>
                </div>
              </details>` : ''}
          </div>
        </header>

        <div class="dnd-sheet__body">
          <!-- Colonna 1: caratteristiche -->
          <div class="dnd-abilities">
            ${DND.CARATTERISTICHE.map(c => `
              <div class="dnd-ability" data-roll="${c.label}" data-mod="${modDi(c.key)}" title="Prova di ${c.label}">
                <div class="dnd-ability__label">${c.label}</div>
                <!-- Come sulla scheda cartacea: punteggio grande, modificatore nella bolla -->
                <div class="dnd-ability__mod">${pg[c.key]}</div>
                <div class="dnd-ability__score">${DND.fmtMod(modDi(c.key))}</div>
              </div>`).join('')}
          </div>

          <!-- Colonna 2: competenze, tiri salvezza, abilità -->
          <div>
            <div class="dnd-mini-stats dnd-mini-stats--3">
              <div class="dnd-mini dnd-ispirazione ${pg.ispirazione ? 'is-on' : ''} ${editabile ? 'dnd-shield--click' : ''}" id="pg-ispirazione-toggle"
                ${editabile ? `role="button" tabindex="0" aria-pressed="${!!pg.ispirazione}" title="Concedi o spendi l'ispirazione"` : ''}>
                <div class="dnd-mini__val">${pg.ispirazione ? '✦' : '&nbsp;'}</div><div class="dnd-mini__label">Ispirazione</div>
              </div>
              <div class="dnd-mini"><div class="dnd-mini__val">${DND.fmtMod(bc)}</div><div class="dnd-mini__label">Bonus Competenza</div></div>
              <div class="dnd-mini"><div class="dnd-mini__val">${perc}</div><div class="dnd-mini__label">Percezione Passiva</div></div>
            </div>
            <div class="dnd-box">
              <ul class="dnd-rolls">
                ${DND.CARATTERISTICHE.map(c => {
                  const v = modDi(c.key) + (ts.has(c.key) ? bc : 0);
                  return `<li class="${ts.has(c.key) ? 'prof' : ''}" data-roll="Tiro salvezza su ${c.label}" data-mod="${v}">
                    <span class="pip"></span><span class="val">${DND.fmtMod(v)}</span>${c.label}</li>`;
                }).join('')}
              </ul>
              <p class="dnd-box__title">Tiri Salvezza</p>
            </div>
            <div class="dnd-box">
              <ul class="dnd-rolls">
                ${DND.ABILITA.map(a => {
                  const v = modDi(a.car) + (ab.has(a.key) ? bc : 0);
                  const car = DND.CARATTERISTICHE.find(c => c.key === a.car).abbr;
                  return `<li class="${ab.has(a.key) ? 'prof' : ''}" data-roll="${a.label}" data-mod="${v}">
                    <span class="pip"></span><span class="val">${DND.fmtMod(v)}</span>${a.label}<span class="car">${car}</span></li>`;
                }).join('')}
              </ul>
              <p class="dnd-box__title">Abilità</p>
            </div>
            ${box('Competenze e Linguaggi', pg.competenze_linguaggi, 4)}
          </div>

          <!-- Colonna 3: combattimento, attacchi, monete -->
          <div class="dnd-sheet__col3">
            <div class="dnd-combat">
              <div class="dnd-shield"><div class="dnd-mini__val">${pg.classe_armatura ?? '—'}</div><div class="dnd-mini__label">Classe Armatura</div></div>
              <div class="dnd-shield dnd-shield--rect dnd-shield--click" data-roll="Iniziativa" data-mod="${iniz}" title="Tira l'iniziativa"><div class="dnd-mini__val">${DND.fmtMod(iniz)}</div><div class="dnd-mini__label">Iniziativa</div></div>
              <div class="dnd-shield dnd-shield--rect"><div class="dnd-mini__val" style="font-size:1.15rem;line-height:1.9;">${escapeHtml(pg.velocita || '—')}</div><div class="dnd-mini__label">Velocità</div></div>
            </div>
            <div class="dnd-hp">
              <div class="dnd-hp__row">
                ${editabile && pfMax ? `<button type="button" class="dnd-hp__btn" data-pf="-1" title="Subisci 1 danno" aria-label="Togli un punto ferita">−</button>` : ''}
                <div class="dnd-hp__val" id="pf-val">${pfMax ? `<span class="dnd-solo-schermo">${pfAtt} </span><small>/ ${pfMax}</small>` : '—'}</div>
                ${editabile && pfMax ? `<button type="button" class="dnd-hp__btn" data-pf="1" title="Recupera 1 PF" aria-label="Aggiungi un punto ferita">+</button>` : ''}
              </div>
              ${pfMax ? `<div class="dnd-hp__bar dnd-solo-schermo"><span id="pf-bar" style="width:${pfPerc}%"></span></div>` : ''}
              <p class="dnd-box__title">Punti Ferita</p>
              <div class="dnd-campi dnd-campi--2">
                ${contatore('pf_temporanei', 'PF temporanei', true)}
                ${contatore('dadi_vita_rimasti', 'Dadi vita rimasti', contaDadi(pg.dadi_vita) > 0)}
              </div>
              <div class="dnd-morte">
                <span class="dnd-campo__label">Tiri contro la morte</span>
                <span>Successi ${cerchi(3)}</span>
                <span>Fallimenti ${cerchi(3)}</span>
              </div>
            </div>
            ${box('Attacchi e Incantesimi da Combattimento', pg.attacchi, 5, tabellaArmi)}
            <div class="dnd-box dnd-box--monete">
              <p class="dnd-box__title dnd-box__title--top">Monete</p>
              <div class="dnd-monete">
                ${monete.map(([k, l]) => `
                  <div class="dnd-monete__voce dnd-monete__voce--${k}">
                    <span class="dnd-monete__abbr" title="${l}">${k}</span>
                    <span class="dnd-monete__val">${pg[k] || 0}</span>
                    <span class="dnd-campo__linea"></span>
                  </div>`).join('')}
              </div>
            </div>
          </div>
        </div>

        <!-- Seconda pagina (in stampa): magia, equipaggiamento, tratti, storia -->
        <div class="dnd-sheet__pagina2">
          <section class="dnd-box dnd-box--scrivi dnd-magia">
            <p class="dnd-box__title dnd-box__title--top">Incantesimi</p>
            ${haMagia ? '' : '<p class="dnd-vuoto dnd-solo-schermo">Nessuna capacità magica registrata.</p>'}
            <div class="dnd-magia__stats">
              <div class="dnd-mini"><div class="dnd-mini__val dnd-mini__val--testo">${carInc ? DND.CARATTERISTICHE.find(c => c.key === carInc).label : '&nbsp;'}</div><div class="dnd-mini__label">Caratteristica</div></div>
              <div class="dnd-mini"><div class="dnd-mini__val">${modInc != null ? 8 + bc + modInc : '&nbsp;'}</div><div class="dnd-mini__label">CD Tiro Salvezza</div></div>
              <div class="dnd-mini ${modInc != null ? 'dnd-shield--click' : ''}" ${modInc != null ? `data-roll="Attacco con incantesimo" data-mod="${bc + modInc}" title="Tira l'attacco con incantesimo"` : ''}><div class="dnd-mini__val">${modInc != null ? DND.fmtMod(bc + modInc) : '&nbsp;'}</div><div class="dnd-mini__label">Bonus Attacco</div></div>
            </div>
            ${livelli.length ? `<div class="dnd-livelli">${htmlLivelli}</div>` : haMagia ? '<p class="dnd-vuoto dnd-solo-schermo">Nessun incantesimo registrato.</p>' : ''}
            ${pg.incantesimi ? `<h3 class="dnd-magia__h">Note sugli incantesimi</h3><div class="dnd-testo">${DND.md(pg.incantesimi)}</div>` : ''}
          </section>

          <div class="dnd-sheet__lore">
            ${box('Equipaggiamento', pg.equipaggiamento, 8)}
            ${box('Privilegi e Tratti', pg.privilegi, 8)}
            ${box('Personalità', null, 4, personalita)}
            ${box('Note di gioco', pg.note, 8)}
          </div>
          ${box('Storia', pg.storia, 6, '')}
          ${htmlNotePrivate()}
          <div class="dnd-solo-schermo">${DND.htmlCitatoIn(pg.nome)}</div>
        </div>

      </article>`;

    hintEl.classList.remove('dnd-hidden');

    schedaEl.querySelectorAll('[data-roll]').forEach(el => {
      el.addEventListener('click', () => {
        const { tot } = DND.tira(el.dataset.roll, Number(el.dataset.mod));
        if (el.dataset.roll === 'Iniziativa' && editabile) segnaIniziativa(tot);
      });
    });
    document.getElementById('pg-riposo-breve')?.addEventListener('click', riposoBreve);
    document.getElementById('pg-riposo-lungo')?.addEventListener('click', riposoLungo);
    document.getElementById('pg-livello')?.addEventListener('click', saliDiLivello);
    schedaEl.querySelectorAll('[data-zoom], .dnd-testo img').forEach(img => {
      img.addEventListener('click', () => DND.apriLightbox(img.src, img.alt));
    });
    schedaEl.querySelectorAll('[data-danni]').forEach(el => {
      el.addEventListener('click', () => DND.tiraFormula(`Danni ${el.dataset.arma}`, el.dataset.danni, { minimoZero: true }));
    });
    schedaEl.querySelectorAll('[data-pf]').forEach(btn => {
      btn.addEventListener('click', () => cambiaPf(Number(btn.dataset.pf)));
    });
    schedaEl.querySelectorAll('[data-prepara]').forEach(li => {
      li.addEventListener('click', () => cambiaPreparato(Number(li.dataset.prepara)));
    });
    schedaEl.querySelectorAll('[data-slot]').forEach(btn => {
      btn.addEventListener('click', () => cambiaSlot(Number(btn.dataset.slot), Number(btn.dataset.k)));
    });
    schedaEl.querySelectorAll('[data-condizione]').forEach(btn => {
      btn.addEventListener('click', () => cambiaCondizione(btn.dataset.condizione));
    });
    schedaEl.querySelectorAll('[data-indeb]').forEach(btn => {
      btn.addEventListener('click', () => cambiaIndebolimento(Number(btn.dataset.indeb)));
    });
    schedaEl.querySelectorAll('[data-nota-modifica]').forEach(btn => {
      btn.addEventListener('click', () => modificaNota(btn.dataset.notaModifica));
    });
    schedaEl.querySelectorAll('[data-conta]').forEach(btn => {
      btn.addEventListener('click', () => cambiaContatore(btn.dataset.conta, Number(btn.dataset.delta)));
    });
    const ispirazione = document.getElementById('pg-ispirazione-toggle');
    if (editabile) {
      ispirazione.addEventListener('click', cambiaIspirazione);
      ispirazione.addEventListener('keydown', e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); cambiaIspirazione(); } });
    }
    document.getElementById('pg-modifica')?.addEventListener('click', () => apriModifica(pg));
    document.getElementById('pg-stampa').addEventListener('click', () => window.print());
    preparaStampa(bc, ts, ab, modDi, perc, iniz);
    document.getElementById('pg-condividi').addEventListener('click', () => condividiWhatsApp(
      `🎲 ${pg.nome}, ${[pg.razza, pg.classe].filter(Boolean).join(' ')} di livello ${pg.livello}\n${linkCondivisione('s', pg.id, `dnd-scheda.html#${pg.id}`)}`));
  }

  /* ── Versione da stampare (2 pagine A4) ─────────────────────────
     Un foglio a parte, visibile solo in stampa: impaginazione fissa
     come la scheda cartacea, solo bordi (si stampa anche senza
     "grafica di sfondo"), righe vuote per scrivere a penna. Ogni
     pagina ha l'altezza di un A4 e taglia ciò che non ci sta, così
     le pagine restano sempre due. */
  function preparaStampa(bc, ts, ab, modDi, perc, iniz) {
    let foglio = document.getElementById('dnd-stampa');
    if (!foglio) {
      foglio = document.createElement('div');
      foglio.id = 'dnd-stampa';
      foglio.className = 'dnd-stampa';
      document.body.appendChild(foglio);
    }
    const e = escapeHtml;
    const righe = n => `<div class="st-righe">${'<div></div>'.repeat(n)}</div>`;
    const cerchi = n => '<span class="st-cerchio"></span>'.repeat(n);
    // Testo libero: markdown senza immagini, link resi come testo
    const testo = t => t ? `<div class="st-testo">${DND.md(t).replace(/<img[^>]*>/g, '').replace(/<figure[\s\S]*?<\/figure>/g, '')}</div>` : '';
    const box = (titolo, contenuto, n, classe = '') =>
      `<section class="st-box ${classe}"><h3 class="st-titolo">${titolo}</h3>${contenuto || ''}${righe(n)}</section>`;
    const campo = (label, valore) => `<div class="st-campo"><span class="st-campo__val">${e(valore ?? '') || '&nbsp;'}</span><span class="st-campo__label">${label}</span></div>`;
    const giocatore = giocatori.map(id => nomi[id]).filter(Boolean).join(', ');
    const carInc = pg.caratteristica_incantatore;
    const modInc = carInc ? modDi(carInc) : null;
    // Retro della scheda cartacea: un riquadro per livello (0-9) in tre colonne,
    // con gli incantesimi scritti e righe vuote col pallino "preparato"
    const incantesimi = listaIncantesimi();
    const PESI = [3, 4, 4, 4, 3, 3, 2, 2, 2, 2];   // spazio relativo dei riquadri, come sulla carta
    const livelloStampa = l => `
      <section class="st-box st-livello" style="flex:${PESI[l]} 1 0">
        <div class="st-livello__testa">
          <span class="st-livello__num">${l}</span>
          ${l === 0
            ? '<span class="st-livello__nome">Trucchetti</span>'
            : `<span class="st-livello__slot"><small>Slot totali</small><span>${cerchi(slotTotali(l)) || '&nbsp;'}</span></span>
               <span class="st-livello__slot st-livello__slot--spesi"><small>Slot spesi</small><span>&nbsp;</span></span>`}
        </div>
        <ul class="st-lista st-incantesimi">
          ${incantesimi.filter(x => x.livello === l).map(x => `<li>${l ? `<span class="st-pallino ${x.preparato ? 'pieno' : ''}"></span>` : ''}${e(x.nome)}</li>`).join('')}
          ${`<li>${l ? '<span class="st-pallino"></span>' : ''}</li>`.repeat(24)}
        </ul>
      </section>`;
    // Tabella delle armi come sulla carta: almeno tre righe, le vuote per la penna
    const armi = armiValide();
    const tabellaArmi = `
      <table class="st-armi">
        <thead><tr><th>Nome</th><th>Bonus</th><th>Danni / Tipo</th></tr></thead>
        <tbody>
          ${Array.from({ length: Math.max(3, armi.length) }, (_, i) => {
            const a = armi[i];
            return `<tr><td>${a ? e(a.nome) : ''}</td><td>${a && haBonus(a) ? DND.fmtMod(Number(a.bonus)) : ''}</td><td>${a ? e(a.danni || '') : ''}</td></tr>`;
          }).join('')}
        </tbody>
      </table>`;
    const storia = (pg.storia || '').length > 700 ? pg.storia.slice(0, 700).replace(/\s\S*$/, '') + '…' : pg.storia;

    // Elementi della Setta: sigillo, fascia in alto, piè di pagina
    const sigillo = (classe = '') => `<span class="st-sigillo ${classe}" aria-hidden="true"><img src="img/star.png" alt=""></span>`;
    const ritratto = pg.ritratto
      ? `<div class="st-ritratto"><img src="${e(pg.ritratto)}" alt=""></div>`
      : `<div class="st-ritratto st-ritratto--vuoto">${sigillo('st-sigillo--grande')}<small>Ritratto</small></div>`;
    const fascia = titolo => `
      <div class="st-fascia">
        ${sigillo()}
        <span class="st-fascia__setta">La Setta del Semmen</span>
        <span class="st-fascia__titolo">✦ ${titolo} ✦</span>
        <span class="st-fascia__campagna">${e(campagna?.titolo || '')}</span>
      </div>`;
    // Ornamenti interni: sigillo in filigrana al centro del foglio e fregi tra le sezioni
    const filigrana = `<span class="st-filigrana" aria-hidden="true"><img src="img/star.png" alt=""></span>`;
    const fregio = `<div class="st-fregio" aria-hidden="true"><span></span><i>✦</i><b>❦</b><i>✦</i><span></span></div>`;
    const piede = n => `
      <footer class="st-piede">
        <span>Ordo Arcanus Memorum</span>
        <span>✦ Che i dadi ti siano propizi ✦</span>
        <span>Foglio ${n} di II</span>
      </footer>`;

    foglio.innerHTML = `
      <div class="st-pagina">
        <span class="st-angolo st-angolo--nw"></span><span class="st-angolo st-angolo--ne"></span>
        <span class="st-angolo st-angolo--sw"></span><span class="st-angolo st-angolo--se"></span>
        ${filigrana}
        ${fascia("Pergamena dell'Avventuriero")}
        <header class="st-head st-head--ritratto">
          ${ritratto}
          <div class="st-nome"><span>${e(pg.nome)}</span><small>Nome del personaggio</small></div>
          <div class="st-head__campi">
            ${campo('Classe e livello', [pg.classe, `Liv. ${pg.livello}`].filter(Boolean).join(' · '))}
            ${campo('Background', pg.background)}
            ${campo('Giocatore', giocatore)}
            ${campo('Razza', pg.razza)}
            ${campo('Allineamento', pg.allineamento)}
            ${campo('Punti esperienza', pg.esperienza)}
          </div>
        </header>
        ${fregio}

        <div class="st-corpo">
          <div class="st-col st-col--car">
            ${DND.CARATTERISTICHE.map(c => `
              <div class="st-car">
                <span class="st-car__label">${c.label}</span>
                <span class="st-car__mod">${pg[c.key]}</span>
                <span class="st-car__val">${DND.fmtMod(modDi(c.key))}</span>
              </div>`).join('')}
            <div class="st-mini"><span class="st-mini__val">${pg.ispirazione ? '✦' : '&nbsp;'}</span><span class="st-mini__label">Ispirazione</span></div>
            <div class="st-mini"><span class="st-mini__val">${DND.fmtMod(bc)}</span><span class="st-mini__label">Bonus competenza</span></div>
            <div class="st-mini"><span class="st-mini__val">${perc}</span><span class="st-mini__label">Percezione passiva</span></div>
          </div>

          <div class="st-col st-col--abilita">
            <section class="st-box">
              <h3 class="st-titolo">Tiri salvezza</h3>
              <ul class="st-lista">
                ${DND.CARATTERISTICHE.map(c => `<li><span class="st-pallino ${ts.has(c.key) ? 'pieno' : ''}"></span><span class="st-num">${DND.fmtMod(modDi(c.key) + (ts.has(c.key) ? bc : 0))}</span>${c.label}</li>`).join('')}
              </ul>
            </section>
            <section class="st-box">
              <h3 class="st-titolo">Abilità</h3>
              <ul class="st-lista">
                ${DND.ABILITA.map(a => `<li><span class="st-pallino ${ab.has(a.key) ? 'pieno' : ''}"></span><span class="st-num">${DND.fmtMod(modDi(a.car) + (ab.has(a.key) ? bc : 0))}</span>${a.label}<small>${DND.CARATTERISTICHE.find(c => c.key === a.car).abbr}</small></li>`).join('')}
              </ul>
            </section>
            ${box('Competenze e linguaggi', testo(pg.competenze_linguaggi), 20, 'st-riempi')}
          </div>

          <div class="st-col st-col--combat">
            <div class="st-tris">
              <div class="st-mini st-mini--scudo"><span class="st-mini__val">${pg.classe_armatura ?? '&nbsp;'}</span><span class="st-mini__label">Classe armatura</span></div>
              <div class="st-mini"><span class="st-mini__val">${DND.fmtMod(iniz)}</span><span class="st-mini__label">Iniziativa</span></div>
              <div class="st-mini"><span class="st-mini__val st-mini__val--piccolo">${e(pg.velocita || '') || '&nbsp;'}</span><span class="st-mini__label">Velocità</span></div>
            </div>
            <section class="st-box st-pf">
              <div class="st-pf__max">Punti ferita massimi: <strong>${pg.pf_massimi ?? '____'}</strong></div>
              <div class="st-pf__vuoto"></div>
              <h3 class="st-titolo st-titolo--sotto">Punti ferita attuali</h3>
            </section>
            <section class="st-box st-pf st-pf--temp">
              <div class="st-pf__vuoto st-pf__vuoto--basso"></div>
              <h3 class="st-titolo st-titolo--sotto">Punti ferita temporanei</h3>
            </section>
            <div class="st-duo">
              <section class="st-box">
                <div class="st-dadi">Totale: <strong>${e(pg.dadi_vita || '____')}</strong></div>
                <div class="st-pf__vuoto st-pf__vuoto--mini"></div>
                <h3 class="st-titolo st-titolo--sotto">Dadi vita</h3>
              </section>
              <section class="st-box">
                <div class="st-morte"><span>Successi</span>${cerchi(3)}</div>
                <div class="st-morte"><span>Fallimenti</span>${cerchi(3)}</div>
                <h3 class="st-titolo st-titolo--sotto">Tiri contro la morte</h3>
              </section>
            </div>
            ${box('Attacchi e incantesimi', tabellaArmi + testo(pg.attacchi), 4)}
            ${box('Equipaggiamento', testo(pg.equipaggiamento), 20, 'st-riempi')}
            <!-- Monete su una sola riga: lo spazio va all'equipaggiamento -->
            <section class="st-box st-monete">
              <h3 class="st-titolo">Monete</h3>
              ${[['mr', 'Rame'], ['ma', 'Argento'], ['me', 'Electrum'], ['mo', 'Oro'], ['mp', 'Platino']].map(([k, l]) => `
                <div class="st-moneta" title="${l}"><span class="st-moneta__abbr">${k.toUpperCase()}</span><span class="st-moneta__val">${pg[k] || ''}</span></div>`).join('')}
            </section>
          </div>
        </div>
        ${piede('I')}
      </div>

      <div class="st-pagina">
        <span class="st-angolo st-angolo--nw"></span><span class="st-angolo st-angolo--ne"></span>
        <span class="st-angolo st-angolo--sw"></span><span class="st-angolo st-angolo--se"></span>
        ${filigrana}
        ${fascia('Grimorio e Memorie')}
        <header class="st-head st-head--mini">
          <div class="st-nome"><span>${e(pg.nome)}</span><small>Incantesimi, tratti e storia</small></div>
          <div class="st-head__campi st-head__campi--3">
            ${campo('Classe incantatore', pg.classe)}
            ${campo('Caratteristica da incantatore', carInc ? DND.CARATTERISTICHE.find(c => c.key === carInc).label : '')}
            ${campo('CD tiro salvezza · Bonus attacco', modInc != null ? `${8 + bc + modInc} · ${DND.fmtMod(bc + modInc)}` : '')}
          </div>
        </header>

        ${fregio}
        <div class="st-magia">
          ${[[0, 1, 2], [3, 4, 5], [6, 7, 8, 9]].map(col => `<div class="st-magia__col">${col.map(livelloStampa).join('')}</div>`).join('')}
        </div>

        ${fregio}
        <div class="st-fondo">
          ${box('Privilegi e tratti', testo(pg.privilegi), 30, 'st-riempi')}
          <div class="st-fondo__dx">
            <section class="st-box st-personalita">
              <h3 class="st-titolo">Personalità</h3>
              <div class="st-personalita__griglia">
                ${PERSONALITA.map(([k, l]) => `
                  <div class="st-personalita__voce"><span class="st-campo__label">${l}</span>${testo(pg[k])}${righe(1)}</div>`).join('')}
              </div>
            </section>
            ${box('Note di gioco', testo(pg.note) + (pg.incantesimi ? `<p class="st-sottotitolo">Note sugli incantesimi</p>${testo(pg.incantesimi)}` : ''), 30, 'st-riempi st-note')}
            ${box('Storia', testo(storia), 2)}
            <section class="st-box st-giuramento">
              <div class="st-giuramento__firma"><span class="st-giuramento__riga"></span><small>Firma dell'avventuriero</small></div>
              <div class="st-giuramento__timbro">${sigillo('st-sigillo--timbro')}<small>Sigillo del Master</small></div>
            </section>
          </div>
        </div>
        ${piede('II')}
      </div>`;
  }

  // Cambi al volo durante la sessione (PF, ispirazione, dadi vita):
  // aggiornamento ottimistico, un solo salvataggio ritardato per i clic ravvicinati
  let salvaTimer = null;
  let daSalvare = {};
  function salvaRitardato(campi) {
    Object.assign(daSalvare, campi);
    clearTimeout(salvaTimer);
    salvaTimer = setTimeout(async () => {
      const payload = daSalvare;
      daSalvare = {};
      const { error } = await db().from('dnd_personaggi').update(payload).eq('id', pg.id);
      if (error) showToast(`Scheda non salvata: ${error.message}`, 'error');
    }, 700);
  }

  function testoContatore(campo) {
    if (campo === 'pf_temporanei') return String(pg.pf_temporanei || 0);
    if (!contaDadi(pg.dadi_vita)) return '—';
    return `${dadiRimasti()} <small>/ ${escapeHtml(pg.dadi_vita)}</small>`;
  }

  function aggiornaContatore(campo) {
    const el = document.getElementById(`conta-${campo}`);
    if (el) el.innerHTML = testoContatore(campo);
  }

  // Il danno toglie prima i PF temporanei, poi quelli attuali (regola del manuale)
  function cambiaPf(delta) {
    const max = pg.pf_massimi;
    if (delta < 0 && pg.pf_temporanei > 0) {
      pg.pf_temporanei -= 1;
      aggiornaContatore('pf_temporanei');
      salvaRitardato({ pf_temporanei: pg.pf_temporanei });
      return;
    }
    pg.pf_attuali = Math.max(-max, Math.min(max, (pg.pf_attuali ?? max) + delta));
    document.getElementById('pf-val').innerHTML = `<span class="dnd-solo-schermo">${pg.pf_attuali} </span><small>/ ${max}</small>`;
    document.getElementById('pf-bar').style.width = `${Math.max(0, Math.round(100 * pg.pf_attuali / max))}%`;
    salvaRitardato({ pf_attuali: pg.pf_attuali });
  }

  function cambiaContatore(campo, delta) {
    if (campo === 'pf_temporanei') {
      pg.pf_temporanei = Math.max(0, (pg.pf_temporanei || 0) + delta);
    } else {
      pg.dadi_vita_rimasti = Math.max(0, Math.min(contaDadi(pg.dadi_vita), dadiRimasti() + delta));
    }
    aggiornaContatore(campo);
    salvaRitardato({ [campo]: pg[campo] });
  }

  function cambiaPreparato(i) {
    pg.incantesimi_lista = pg.incantesimi_lista.map((x, j) => (j === i ? { ...x, preparato: !x.preparato } : x));
    salvaRitardato({ incantesimi_lista: pg.incantesimi_lista });
    render();
  }

  // Clic su un cerchio: se è già speso lo si recupera (con quelli dopo), altrimenti si spende fin lì
  function cambiaSlot(l, k) {
    const spesi = Array.from({ length: 9 }, (_, i) => slotSpesi(i + 1));
    spesi[l - 1] = k <= spesi[l - 1] ? k - 1 : k;
    while (spesi.length && !spesi[spesi.length - 1]) spesi.pop();
    pg.slot_spesi = spesi;
    salvaRitardato({ slot_spesi: spesi });
    render();
  }

  // Le condizioni cambiano spesso al tavolo: si salvano al volo, il riquadro resta aperto
  function cambiaCondizione(key) {
    const set = new Set(pg.condizioni || []);
    if (set.has(key)) set.delete(key); else set.add(key);
    pg.condizioni = DND.CONDIZIONI.map(c => c.key).filter(k => set.has(k));
    salvaRitardato({ condizioni: pg.condizioni });
    renderTenendoCondizioniAperte();
  }
  function cambiaIndebolimento(delta) {
    pg.indebolimento = Math.max(0, Math.min(6, (Number(pg.indebolimento) || 0) + delta));
    salvaRitardato({ indebolimento: pg.indebolimento });
    renderTenendoCondizioniAperte();
  }
  function renderTenendoCondizioniAperte() {
    render();
    schedaEl.querySelector('.dnd-condizioni-edit')?.setAttribute('open', '');
  }

  /* ── Note private ────────────────────────────────────────────
     "giocatore": le vedono e scrivono solo i giocatori collegati alla scheda.
     "master": appunti del Master su questo personaggio. Solo a schermo. */
  const TIPI_NOTA = {
    giocatore: { titolo: 'Note private del giocatore', icon: 'fa-lock', aiuto: 'Le vedi solo tu (e chi gioca questa scheda con te).' },
    master:    { titolo: 'Appunti del Master',         icon: 'fa-dragon', aiuto: 'Li vede solo il Master: segreti, agganci di trama, debiti in sospeso.' },
  };
  const notaDi = tipo => note.find(n => n.visibilita === tipo && n.personaggio_id === pg.id);
  const tipiNotaVisibili = () => [
    ...(profile && giocatori.includes(profile.id) ? ['giocatore'] : []),
    ...(vedeSegreti() ? ['master'] : []),
  ];

  function htmlNotePrivate() {
    const tipi = tipiNotaVisibili();
    if (!tipi.length) return '';
    return `<div class="dnd-note-private dnd-solo-schermo">${tipi.map(t => {
      const n = notaDi(t);
      return `
        <section class="dnd-box dnd-nota-privata dnd-nota-privata--${t}" data-nota="${t}">
          <p class="dnd-box__title dnd-box__title--top"><i class="fa-solid ${TIPI_NOTA[t].icon}" aria-hidden="true"></i> ${TIPI_NOTA[t].titolo}</p>
          <div class="dnd-nota-privata__corpo">
            ${n?.testo ? `<div class="dnd-testo">${DND.md(n.testo)}</div>` : `<p class="dnd-vuoto">${TIPI_NOTA[t].aiuto}</p>`}
          </div>
          <button type="button" class="btn btn--ghost btn--sm" data-nota-modifica="${t}"><i class="fa-solid fa-pen" aria-hidden="true"></i>${n?.testo ? 'Modifica' : 'Scrivi'}</button>
        </section>`;
    }).join('')}</div>`;
  }

  function modificaNota(tipo) {
    const sez = schedaEl.querySelector(`[data-nota="${tipo}"]`);
    const n = notaDi(tipo);
    sez.querySelector('.dnd-nota-privata__corpo').innerHTML = `
      <textarea class="form-textarea" rows="6" aria-label="${TIPI_NOTA[tipo].titolo}">${escapeHtml(n?.testo || '')}</textarea>
      <div class="dnd-nota-privata__azioni">
        <button type="button" class="btn btn--primary btn--sm" data-salva><i class="fa-solid fa-floppy-disk" aria-hidden="true"></i>Salva</button>
        <button type="button" class="btn btn--ghost btn--sm" data-annulla>Annulla</button>
      </div>`;
    sez.querySelector('[data-nota-modifica]').remove();
    const area = sez.querySelector('textarea');
    area.focus();
    sez.querySelector('[data-annulla]').addEventListener('click', render);
    sez.querySelector('[data-salva]').addEventListener('click', async () => {
      const testo = area.value.trim() || null;
      const { data, error } = n
        ? await db().from('dnd_note_private').update({ testo, updated_at: new Date().toISOString() }).eq('id', n.id).select().single()
        : await db().from('dnd_note_private').insert({ campagna_id: pg.campagna_id, personaggio_id: pg.id, visibilita: tipo, testo }).select().single();
      if (error) { showToast(`Nota non salvata: ${error.message}`, 'error'); return; }
      note = note.filter(x => x !== n).concat(data);
      showToast('Nota salvata.');
      render();
    });
  }

  function cambiaIspirazione() {
    pg.ispirazione = !pg.ispirazione;
    const el = document.getElementById('pg-ispirazione-toggle');
    el.classList.toggle('is-on', pg.ispirazione);
    el.setAttribute('aria-pressed', String(pg.ispirazione));
    el.querySelector('.dnd-mini__val').innerHTML = pg.ispirazione ? '✦' : '&nbsp;';
    salvaRitardato({ ispirazione: pg.ispirazione });
  }

  /* ── Iniziativa nel Tavolo ──────────────────────────────────────
     Se il Master sta preparando un combattimento (ordine con qualcuno
     dentro, non ancora iniziato), il tiro fatto dalla scheda ci entra. */
  async function segnaIniziativa(valore) {
    const { data: ini, error } = await db().from('dnd_iniziativa').select('attivo, voci').eq('campagna_id', pg.campagna_id).maybeSingle();
    if (error || !ini || ini.attivo || !(ini.voci || []).length) return;
    const { error: e2 } = await db().rpc('dnd_iniziativa_tiro', { p_personaggio_id: pg.id, p_valore: valore });
    if (e2) { if (e2.code !== '55000') console.warn('[D&D] iniziativa:', e2.message); return; }
    showToast(`Iniziativa ${valore} segnata nel Tavolo.`);
  }

  /* ── Riposi e salita di livello ──────────────────────────────── */
  const CASTER_PIENO = /bard|chieric|cleric|druid|mago|wizard|stregon|sorcer/i;
  const MEZZO_CASTER = /paladin|ranger/i;
  const WARLOCK      = /warlock/i;
  const DADO_CLASSE  = [[/barbar/i, 12], [/guerrier|fighter|paladin|ranger/i, 10], [/mago|wizard|stregon|sorcer/i, 6],
                        [/bard|chieric|cleric|druid|monac|monk|ladr|rogue|warlock/i, 8]];
  // Slot degli incantatori completi per livello del personaggio (1-20), dal 1° al 9° livello di incantesimo
  const SLOT_PIENO = [null, [2], [3], [4, 2], [4, 3], [4, 3, 2], [4, 3, 3], [4, 3, 3, 1], [4, 3, 3, 2], [4, 3, 3, 3, 1],
    [4, 3, 3, 3, 2], [4, 3, 3, 3, 2, 1], [4, 3, 3, 3, 2, 1], [4, 3, 3, 3, 2, 1, 1], [4, 3, 3, 3, 2, 1, 1],
    [4, 3, 3, 3, 2, 1, 1, 1], [4, 3, 3, 3, 2, 1, 1, 1], [4, 3, 3, 3, 2, 1, 1, 1, 1], [4, 3, 3, 3, 3, 1, 1, 1, 1],
    [4, 3, 3, 3, 3, 2, 1, 1, 1], [4, 3, 3, 3, 3, 2, 2, 1, 1]];
  const multiclasse = () => /[\/,+&]/.test(pg.classe || '');

  // Slot previsti dalle regole base (Manuale 2014) per la classe; null = non si sa (multiclasse, classe non magica)
  function slotPerLivello(liv) {
    const classe = pg.classe || '';
    if (!classe || multiclasse()) return null;
    if (CASTER_PIENO.test(classe)) return SLOT_PIENO[liv];
    if (MEZZO_CASTER.test(classe)) return liv < 2 ? [] : SLOT_PIENO[Math.ceil(liv / 2)];
    if (WARLOCK.test(classe)) {
      const quanti = liv < 2 ? 1 : liv < 11 ? 2 : liv < 17 ? 3 : 4;
      const livSlot = Math.min(5, Math.ceil(liv / 2));
      return Array.from({ length: livSlot }, (_, i) => (i === livSlot - 1 ? quanti : 0));
    }
    return null;
  }
  const nove = arr => Array.from({ length: 9 }, (_, i) => Number((arr || [])[i]) || 0);
  // Come li salva il modulo: fino all'ultimo livello che ha slot
  const senzaZeriInCoda = arr => { const v = nove(arr); while (v.length && !v[v.length - 1]) v.pop(); return v; };
  const testoSlot = arr => nove(arr).map((n, i) => (n ? `${n}×${i + 1}°` : '')).filter(Boolean).join(' · ') || 'nessuno';

  // Dadi vita: tipi presenti nel testo ("2d10 + 1d8" → [10, 8]), altrimenti dalla classe
  function tipiDado() {
    const dal_testo = [...String(pg.dadi_vita || '').matchAll(/d\s*(\d+)/gi)].map(m => Number(m[1])).filter(Boolean);
    if (dal_testo.length) return [...new Set(dal_testo)];
    const c = DADO_CLASSE.find(([re]) => re.test(pg.classe || ''));
    return c ? [c[1]] : [];
  }
  const modCos = () => DND.mod(pg.costituzione);
  const formula = dado => `1d${dado}${modCos() ? (modCos() > 0 ? '+' : '') + modCos() : ''}`;

  // Finestra di dialogo nativa: Esc, focus e sfondo li gestisce il browser
  function dialogo(titolo, corpo) {
    const d = document.createElement('dialog');
    d.className = 'dnd-dialog';
    d.setAttribute('aria-labelledby', 'dnd-dialog-titolo');
    d.innerHTML = `
      <button type="button" class="modal-box__close" data-chiudi aria-label="Chiudi">&times;</button>
      <h2 class="pw-box__title" id="dnd-dialog-titolo">${titolo}</h2>
      ${corpo}`;
    document.body.appendChild(d);
    d.querySelectorAll('[data-chiudi]').forEach(b => b.addEventListener('click', () => d.close()));
    d.addEventListener('click', e => { if (e.target === d) d.close(); });   // clic sullo sfondo
    d.addEventListener('close', () => d.remove());
    d.showModal();
    return d;
  }

  async function salvaSubito(campi) {
    clearTimeout(salvaTimer);
    const payload = { ...daSalvare, ...campi };
    daSalvare = {};
    Object.assign(pg, campi);
    const { error } = await db().from('dnd_personaggi').update(payload).eq('id', pg.id);
    if (error) { showToast(`Scheda non salvata: ${error.message}`, 'error'); return false; }
    return true;
  }

  function riposoBreve() {
    const tipi = tipiDado();
    const max = pg.pf_massimi || 0;
    const patto = WARLOCK.test(pg.classe || '') && (pg.slot_spesi || []).some(Number);
    const d = dialogo('Riposo breve', `
      <p class="form-hint">Spendi i dadi vita che vuoi: ognuno fa recuperare il risultato più la Costituzione (${DND.fmtMod(modCos())}).</p>
      <div class="dnd-riposo__stato">
        <span>Punti ferita <strong data-r="pf">${pg.pf_attuali ?? max} / ${max || '—'}</strong></span>
        <span>Dadi vita <strong data-r="dv">${dadiRimasti()} / ${contaDadi(pg.dadi_vita) || '—'}</strong></span>
      </div>
      ${tipi.length
        ? `<div class="dnd-riposo__dadi">${tipi.map((t, i) => `<button type="button" class="btn btn--outline" data-dado="${t}" ${i ? '' : 'autofocus'}>Spendi un d${t}</button>`).join('')}</div>`
        : '<p class="form-hint">Scrivi i dadi vita nella scheda (es. "3d10") per tirarli da qui.</p>'}
      <ul class="dnd-riposo__log" aria-live="polite"></ul>
      ${patto ? `<label class="form-checkbox" style="margin-top:0.75rem;"><input type="checkbox" data-patto checked>
        <span class="form-checkbox__label">Recupera gli slot del Patto (warlock)</span></label>` : ''}
      <div class="form-actions"><button type="button" class="btn btn--primary" data-fine ${tipi.length ? '' : 'autofocus'}>Fatto</button></div>`);
    // A PF pieni o senza dadi vita non si tira più
    const aggiornaBottoni = () => d.querySelectorAll('[data-dado]').forEach(b => {
      b.disabled = dadiRimasti() <= 0 || !max || (pg.pf_attuali ?? max) >= max;
    });
    aggiornaBottoni();
    d.querySelectorAll('[data-dado]').forEach(b => b.addEventListener('click', () => {
      const r = DND.tiraFormula('Dado vita (riposo breve)', formula(b.dataset.dado), { minimoZero: true });
      if (!r) return;
      const prima = pg.pf_attuali ?? max;
      pg.pf_attuali = Math.min(max, prima + r.totale);
      pg.dadi_vita_rimasti = dadiRimasti() - 1;
      salvaRitardato({ pf_attuali: pg.pf_attuali, dadi_vita_rimasti: pg.dadi_vita_rimasti });
      d.querySelector('[data-r="pf"]').textContent = `${pg.pf_attuali} / ${max}`;
      d.querySelector('[data-r="dv"]').textContent = `${dadiRimasti()} / ${contaDadi(pg.dadi_vita)}`;
      d.querySelector('.dnd-riposo__log').insertAdjacentHTML('beforeend',
        `<li>d${b.dataset.dado}: ${r.parti.join(' ')} → +${pg.pf_attuali - prima} PF</li>`);
      aggiornaBottoni();
    }));
    d.querySelector('[data-fine]').addEventListener('click', async () => {
      if (d.querySelector('[data-patto]')?.checked) await salvaSubito({ slot_spesi: [] });
      d.close();
    });
    d.addEventListener('close', () => render());
  }

  function riposoLungo() {
    const tot = contaDadi(pg.dadi_vita);
    const recupera = tot ? Math.min(tot - dadiRimasti(), Math.max(1, Math.floor(tot / 2))) : 0;
    const indeb = Number(pg.indebolimento) || 0;
    const voci = [
      pg.pf_massimi ? `Punti ferita al massimo (${pg.pf_massimi})` : null,
      Number(pg.pf_temporanei) ? 'PF temporanei azzerati' : null,
      (pg.slot_spesi || []).some(Number) ? 'Tutti gli slot incantesimo recuperati' : null,
      recupera > 0 ? `${recupera} dad${recupera === 1 ? 'o' : 'i'} vita recuperat${recupera === 1 ? 'o' : 'i'}` : null,
      indeb ? `Indebolimento da ${indeb} a ${indeb - 1}` : null,
    ].filter(Boolean);
    const d = dialogo('Riposo lungo', `
      <p class="form-hint">Otto ore di sonno e guardie a turno. Alla fine:</p>
      ${voci.length ? `<ul class="dnd-riposo__elenco">${voci.map(v => `<li>${v}</li>`).join('')}</ul>` : '<p>Sei già in piena forma: non cambia niente.</p>'}
      <div class="form-actions">
        <button type="button" class="btn btn--ghost" data-chiudi>Annulla</button>
        <button type="button" class="btn btn--primary" data-ok ${voci.length ? 'autofocus' : 'disabled'}>Riposa</button>
      </div>`);
    d.querySelector('[data-ok]').addEventListener('click', async () => {
      const ok = await salvaSubito({
        ...(pg.pf_massimi ? { pf_attuali: pg.pf_massimi } : {}),
        pf_temporanei: 0,
        slot_spesi: [],
        ...(tot ? { dadi_vita_rimasti: dadiRimasti() + Math.max(0, recupera) } : {}),
        indebolimento: Math.max(0, indeb - 1),
      });
      d.close();
      if (ok) { showToast('Riposo lungo completato: la compagnia riparte.'); render(); }
    });
  }

  // Solo il Master della campagna (o un Editor/Admin) fa salire di livello
  function saliDiLivello() {
    if (!gestisce) return;
    const nuovo = (pg.livello || 1) + 1;
    if (nuovo > 20) return;
    const dado = tipiDado()[0] || null;
    const mediaPf = dado ? Math.max(1, dado / 2 + 1 + modCos()) : '';
    const dv = String(pg.dadi_vita || '').match(/^\s*(\d+)\s*d\s*(\d+)\s*$/i);
    const nuoviDv = dv ? `${Number(dv[1]) + 1}d${dv[2]}` : null;
    const bcPrima = DND.bonusCompetenza(pg);
    const bcDopo  = 2 + Math.floor((nuovo - 1) / 4);
    const slotNuovi = slotPerLivello(nuovo);
    const slotCambiano = slotNuovi && testoSlot(slotNuovi) !== testoSlot(pg.slot_incantesimi);
    const promemoria = [
      [4, 8, 12, 16, 19].includes(nuovo) ? 'Aumento dei punteggi di caratteristica (o un talento)' : null,
      'I nuovi privilegi della classe (e della sottoclasse)',
      slotNuovi || CASTER_PIENO.test(pg.classe || '') ? 'Nuovi incantesimi da imparare o preparare' : null,
      multiclasse() ? 'Multiclasse: dadi vita e slot vanno aggiornati a mano dal modulo' : null,
    ].filter(Boolean);

    const d = dialogo(`Sali al livello ${nuovo}`, `
      <form class="dnd-livello-su" novalidate>
        <div class="form-group">
          <label class="form-label" for="lv-pf">Punti ferita in più</label>
          <div class="dnd-livello-su__pf">
            <input class="form-input" id="lv-pf" type="number" min="1" max="99" required value="${mediaPf}">
            ${dado ? `<button type="button" class="btn btn--outline" data-tira>Tira ${formula(dado)}</button>` : ''}
          </div>
          <p class="form-hint">${dado ? `Media del d${dado} (${dado / 2 + 1}) più la Costituzione (${DND.fmtMod(modCos())}), oppure tira.` : 'Scrivi quanti PF guadagni.'}</p>
        </div>
        <ul class="dnd-riposo__elenco">
          <li>Punti ferita massimi: <strong>${pg.pf_massimi || 0} → <span data-pfmax>${(pg.pf_massimi || 0) + (Number(mediaPf) || 0)}</span></strong></li>
          ${nuoviDv ? `<li>Dadi vita: <strong>${escapeHtml(pg.dadi_vita)} → ${nuoviDv}</strong></li>` : ''}
          ${bcDopo !== bcPrima ? `<li>Bonus di competenza: <strong>${DND.fmtMod(bcPrima)} → ${DND.fmtMod(bcDopo)}</strong></li>` : ''}
        </ul>
        ${slotCambiano ? `<label class="form-checkbox"><input type="checkbox" data-slot-auto checked>
          <span class="form-checkbox__label">Slot incantesimo: ${testoSlot(pg.slot_incantesimi)} → <strong>${testoSlot(slotNuovi)}</strong></span></label>` : ''}
        <p class="form-hint" style="margin-top:1rem;">Da controllare a mano:</p>
        <ul class="dnd-riposo__elenco">${promemoria.map(p => `<li>${p}</li>`).join('')}</ul>
        <p class="pw-box__error" data-errore></p>
        <div class="form-actions">
          <button type="button" class="btn btn--ghost" data-chiudi>Annulla</button>
          <button type="submit" class="btn btn--primary">Sali al livello ${nuovo}</button>
        </div>
      </form>`);
    const input = d.querySelector('#lv-pf');
    const anteprima = () => { d.querySelector('[data-pfmax]').textContent = (pg.pf_massimi || 0) + (Number(input.value) || 0); };
    input.addEventListener('input', anteprima);
    d.querySelector('[data-tira]')?.addEventListener('click', () => {
      const r = DND.tiraFormula(`PF livello ${nuovo}`, formula(dado));
      if (r) { input.value = Math.max(1, r.totale); anteprima(); }
    });
    d.querySelector('form').addEventListener('submit', async e => {
      e.preventDefault();
      const piu = Math.round(Number(input.value));
      if (!(piu >= 1 && piu <= 99)) { d.querySelector('[data-errore]').textContent = 'Scrivi quanti punti ferita guadagni (almeno 1).'; input.focus(); return; }
      const max = pg.pf_massimi || 0;
      const campi = {
        livello: nuovo,
        pf_massimi: max + piu,
        pf_attuali: (pg.pf_attuali ?? max) + piu,
        ...(nuoviDv ? { dadi_vita: nuoviDv, dadi_vita_rimasti: dadiRimasti() + 1 } : {}),
        ...(pg.bonus_competenza != null ? { bonus_competenza: bcDopo } : {}),
        ...(d.querySelector('[data-slot-auto]')?.checked ? { slot_incantesimi: senzaZeriInCoda(slotNuovi) } : {}),
      };
      const btn = e.submitter;
      if (btn) btn.disabled = true;
      const ok = await salvaSubito(campi);
      d.close();
      if (ok) { showToast(`${pg.nome} è salito al livello ${nuovo}!`); render(); }
    });
    input.focus();
    input.select();
  }

  /* ── Modifica / creazione ───────────────────────────────────── */
  const modal = document.getElementById('pg-modal');
  const form  = document.getElementById('pg-form');
  const err   = document.getElementById('pg-error');
  const el    = id => document.getElementById(`pg-${id}`);
  let editing = null;

  modal.querySelectorAll('[data-close]').forEach(b => b.addEventListener('click', chiudi));
  modal.addEventListener('mousedown', e => { if (e.target === modal) chiudi(); });
  function chiudi() {
    modal.classList.add('hidden');
    if (!pg) location.href = indietro.href;   // creazione annullata
  }

  // Caratteristiche e checkbox generati dalle costanti
  el('caratteristiche').innerHTML = DND.CARATTERISTICHE.map(c => `
    <div class="form-group">
      <label class="form-label" for="pg-car-${c.key}" title="${c.label}">${c.abbr}</label>
      <input type="number" id="pg-car-${c.key}" class="form-input" min="1" max="30" value="10" required>
    </div>`).join('');
  el('ts').innerHTML = DND.CARATTERISTICHE.map(c => `
    <label class="form-checkbox"><input type="checkbox" value="${c.key}"><span class="form-checkbox__label">${c.label}</span></label>`).join('');
  el('car-inc').innerHTML = `<option value="">— Nessuna —</option>` +
    DND.CARATTERISTICHE.map(c => `<option value="${c.key}">${c.label}</option>`).join('');
  el('slot').innerHTML = Array.from({ length: 9 }, (_, i) => `
    <div class="form-group">
      <label class="form-label" for="pg-slot-${i + 1}">${i + 1}°</label>
      <input type="number" id="pg-slot-${i + 1}" class="form-input" min="0" max="9">
    </div>`).join('');
  el('abilita').innerHTML = DND.ABILITA.map(a => `
    <label class="form-checkbox"><input type="checkbox" value="${a.key}"><span class="form-checkbox__label">${a.label}</span></label>`).join('');

  // Ritratto: upload o URL
  const ritratto = el('ritratto');
  const ritrattoPreview = el('ritratto-preview');
  const aggiornaRitratto = () => {
    ritrattoPreview.style.visibility = ritratto.value.trim() ? 'visible' : 'hidden';
    if (ritratto.value.trim()) ritrattoPreview.src = ritratto.value.trim();
  };
  ritratto.addEventListener('input', aggiornaRitratto);
  el('ritratto-file').addEventListener('change', async e => {
    const file = e.target.files[0];
    e.target.value = '';
    if (!file) return;
    showToast('Caricamento ritratto...', 'info');
    const { url, error } = await DND.upload(file);
    if (error) { showToast(`Caricamento non riuscito: ${error.message}`, 'error'); return; }
    ritratto.value = url;
    aggiornaRitratto();
  });

  const TESTI = ['attacchi', 'incantesimi', 'equipaggiamento', 'privilegi', 'competenze_linguaggi',
                 'tratti', 'ideali', 'legami', 'difetti', 'note', 'storia'];
  const MONETE = ['mp', 'mo', 'me', 'ma', 'mr'];
  const numOrNull = v => (v === '' ? null : Number(v));

  // Righe della tabella armi nel modulo: nome · bonus · danni / tipo
  const armiForm = el('armi');
  function rigaArma(a = {}) {
    const riga = document.createElement('div');
    riga.className = 'dnd-armi-form__riga';
    riga.innerHTML = `
      <input type="text" class="form-input" data-k="nome" placeholder="Nome (es. Spada lunga)" aria-label="Nome dell'arma">
      <input type="number" class="form-input" data-k="bonus" placeholder="+5" aria-label="Bonus di attacco">
      <input type="text" class="form-input" data-k="danni" placeholder="Danni / tipo (es. 1d8+3 taglienti)" aria-label="Danni e tipo">
      <button type="button" class="btn btn--ghost btn--sm" aria-label="Togli l'arma" title="Togli l'arma"><i class="fa-solid fa-trash" aria-hidden="true"></i></button>`;
    riga.querySelector('[data-k="nome"]').value  = a.nome || '';
    riga.querySelector('[data-k="bonus"]').value = haBonus(a) ? a.bonus : '';
    riga.querySelector('[data-k="danni"]').value = a.danni || '';
    riga.querySelector('button').addEventListener('click', () => riga.remove());
    armiForm.appendChild(riga);
    return riga;
  }
  // Righe degli incantesimi nel modulo: livello · nome · preparato
  const incForm = el('incantesimi-lista');
  function rigaIncantesimo(x = {}) {
    const riga = document.createElement('div');
    riga.className = 'dnd-inc-form__riga';
    riga.innerHTML = `
      <select class="form-select" data-k="livello" aria-label="Livello">
        ${Array.from({ length: 10 }, (_, l) => `<option value="${l}">${l === 0 ? 'Trucchetto' : `${l}° livello`}</option>`).join('')}
      </select>
      <input type="text" class="form-input" data-k="nome" placeholder="Nome (es. Favore divino)" aria-label="Nome dell'incantesimo">
      <label class="form-checkbox"><input type="checkbox" data-k="preparato"><span class="form-checkbox__label">Preparato</span></label>
      <button type="button" class="btn btn--ghost btn--sm" aria-label="Togli l'incantesimo" title="Togli l'incantesimo"><i class="fa-solid fa-trash" aria-hidden="true"></i></button>`;
    riga.querySelector('[data-k="livello"]').value     = String(Number(x.livello) || 0);
    riga.querySelector('[data-k="nome"]').value        = x.nome || '';
    riga.querySelector('[data-k="preparato"]').checked = !!x.preparato;
    riga.querySelector('button').addEventListener('click', () => riga.remove());
    incForm.appendChild(riga);
    return riga;
  }
  el('incantesimi-aggiungi').addEventListener('click', () => {
    // Il nuovo parte dallo stesso livello dell'ultimo inserito: si scrivono di fila
    const ultimo = incForm.lastElementChild?.querySelector('[data-k="livello"]').value;
    const riga = rigaIncantesimo({ livello: ultimo || 0 });
    riga.querySelector('[data-k="nome"]').focus();
  });
  const leggiIncantesimi = () => [...incForm.querySelectorAll('.dnd-inc-form__riga')].map(r => ({
    nome:      r.querySelector('[data-k="nome"]').value.trim(),
    livello:   Number(r.querySelector('[data-k="livello"]').value) || 0,
    preparato: r.querySelector('[data-k="preparato"]').checked,
  })).filter(x => x.nome).sort((a, b) => a.livello - b.livello);   // sort stabile: l'ordine scritto resta

  el('armi-aggiungi').addEventListener('click', () => rigaArma().querySelector('input').focus());
  const leggiArmi = () => [...armiForm.querySelectorAll('.dnd-armi-form__riga')].map(r => ({
    nome:  r.querySelector('[data-k="nome"]').value.trim(),
    bonus: numOrNull(r.querySelector('[data-k="bonus"]').value),
    danni: r.querySelector('[data-k="danni"]').value.trim() || null,
  })).filter(a => a.nome);

  async function apriModifica(p) {
    editing = p;
    err.textContent = '';
    const nuovo = !p.id;
    el('modal-title') && (el('modal-title').textContent = nuovo ? 'Nuovo Personaggio' : `Modifica: ${p.nome}`);
    modal.querySelectorAll('.dnd-solo-editor').forEach(x => x.classList.toggle('dnd-hidden', !gestisce));
    el('elimina').classList.toggle('dnd-hidden', !gestisce || nuovo);

    el('nome').value         = p.nome || '';
    el('razza').value        = p.razza || '';
    el('classe').value       = p.classe || '';
    el('livello').value      = p.livello || 1;
    el('background').value   = p.background || '';
    el('allineamento').value = p.allineamento || '';
    el('esperienza').value   = p.esperienza ?? '';
    el('stato').value        = p.stato || 'attivo';
    el('ordine').value       = p.ordine ?? 0;
    el('png').checked        = !!p.png;
    ritratto.value           = p.ritratto || '';
    aggiornaRitratto();
    DND.CARATTERISTICHE.forEach(c => { document.getElementById(`pg-car-${c.key}`).value = p[c.key] ?? 10; });
    el('ca').value         = p.classe_armatura ?? '';
    el('pf-attuali').value = p.pf_attuali ?? '';
    el('pf-massimi').value = p.pf_massimi ?? '';
    el('velocita').value   = p.velocita || '';
    el('iniziativa').value = p.iniziativa ?? '';
    el('bonus').value      = p.bonus_competenza ?? '';
    el('dadi-vita').value  = p.dadi_vita || '';
    el('dadi-vita-rimasti').value = p.dadi_vita_rimasti ?? '';
    el('pf-temporanei').value     = p.pf_temporanei ?? '';
    el('ispirazione').checked     = !!p.ispirazione;
    armiForm.innerHTML = '';
    (Array.isArray(p.armi) ? p.armi : []).forEach(a => rigaArma(a));
    if (!armiForm.children.length) rigaArma();
    incForm.innerHTML = '';
    (Array.isArray(p.incantesimi_lista) ? p.incantesimi_lista : []).forEach(x => rigaIncantesimo(x));
    el('car-inc').value    = p.caratteristica_incantatore || '';
    for (let i = 0; i < 9; i++) el(`slot-${i + 1}`).value = (p.slot_incantesimi || [])[i] || '';
    MONETE.forEach(k => { el(k).value = p[k] ?? ''; });
    el('ts').querySelectorAll('input').forEach(i => { i.checked = (p.tiri_salvezza || []).includes(i.value); });
    el('abilita').querySelectorAll('input').forEach(i => { i.checked = (p.abilita || []).includes(i.value); });
    TESTI.forEach(k => { el(k).value = p[k] || ''; });

    if (gestisce) {
      const [utenti, { data: camps }] = await Promise.all([
        DND.directory(),
        db().from('dnd_campagne').select('id, titolo, master_id').order('ordine'),
      ]);
      // Il Master può spostare la scheda solo tra le campagne che gestisce
      el('campagna').innerHTML = (camps || []).filter(eMaster).map(c => `<option value="${c.id}">${escapeHtml(c.titolo)}</option>`).join('');
      el('campagna').value = p.campagna_id;
      el('giocatori').innerHTML = utenti.map(u => `
        <label class="form-checkbox"><input type="checkbox" value="${u.id}" ${giocatori.includes(u.id) ? 'checked' : ''}>
        <span class="form-checkbox__label">${escapeHtml(u.display_name)}</span></label>`).join('')
        || '<p class="form-hint">Nessun utente registrato.</p>';
    }

    modal.classList.remove('hidden');
    el('nome').focus();
  }

  form.addEventListener('submit', async e => {
    e.preventDefault();
    err.textContent = '';
    const salva = el('salva');
    salva.disabled = true;

    const payload = {
      nome:         el('nome').value.trim(),
      razza:        el('razza').value.trim() || null,
      classe:       el('classe').value.trim() || null,
      livello:      Number(el('livello').value) || 1,
      background:   el('background').value.trim() || null,
      allineamento: el('allineamento').value.trim() || null,
      esperienza:   numOrNull(el('esperienza').value),
      stato:        el('stato').value,
      ritratto:     ritratto.value.trim() || null,
      classe_armatura:  numOrNull(el('ca').value),
      pf_attuali:       numOrNull(el('pf-attuali').value),
      pf_massimi:       numOrNull(el('pf-massimi').value),
      velocita:         el('velocita').value.trim() || null,
      iniziativa:       numOrNull(el('iniziativa').value),
      bonus_competenza: numOrNull(el('bonus').value),
      dadi_vita: el('dadi-vita').value.trim() || null,
      dadi_vita_rimasti: numOrNull(el('dadi-vita-rimasti').value),
      pf_temporanei:     numOrNull(el('pf-temporanei').value),
      ispirazione:       el('ispirazione').checked,
      armi:              leggiArmi(),
      incantesimi_lista: leggiIncantesimi(),
      caratteristica_incantatore: el('car-inc').value || null,
      // Si salvano fino all'ultimo livello che ha slot (niente zeri in coda)
      slot_incantesimi: (() => {
        const v = Array.from({ length: 9 }, (_, i) => Math.max(0, Number(el(`slot-${i + 1}`).value) || 0));
        while (v.length && !v[v.length - 1]) v.pop();
        return v;
      })(),
      tiri_salvezza: [...el('ts').querySelectorAll('input:checked')].map(i => i.value),
      abilita:       [...el('abilita').querySelectorAll('input:checked')].map(i => i.value),
    };
    DND.CARATTERISTICHE.forEach(c => { payload[c.key] = Number(document.getElementById(`pg-car-${c.key}`).value) || 10; });
    TESTI.forEach(k => { payload[k] = el(k).value.trim() || null; });
    MONETE.forEach(k => { payload[k] = Math.max(0, Number(el(k).value) || 0); });
    if (gestisce) {
      payload.campagna_id = el('campagna').value || editing.campagna_id;
      payload.ordine      = Number(el('ordine').value) || 0;
      payload.png         = el('png').checked;
    }

    try {
      const { data, error } = editing.id
        ? await db().from('dnd_personaggi').update(payload).eq('id', editing.id).select('id').single()
        : await db().from('dnd_personaggi').insert(payload).select('id').single();
      if (error) throw error;

      // Ritratto sostituito: il vecchio file non serve più
      if (editing.id && editing.ritratto && editing.ritratto !== payload.ritratto) DND.rimuoviImmagini([editing.ritratto]);

      // Giocatori collegati (Master, Editor, Admin): rimuove i tolti, aggiunge i nuovi
      if (gestisce) {
        const scelti = payload.png ? [] : [...el('giocatori').querySelectorAll('input:checked')].map(i => i.value);
        const prima  = editing.id ? giocatori : [];
        const via    = prima.filter(id => !scelti.includes(id));
        const nuovi  = scelti.filter(id => !prima.includes(id));
        if (via.length) {
          const { error: e1 } = await db().from('dnd_personaggio_utenti').delete()
            .eq('personaggio_id', data.id).in('user_id', via);
          if (e1) throw e1;
        }
        if (nuovi.length) {
          const { error: e2 } = await db().from('dnd_personaggio_utenti')
            .insert(nuovi.map(user_id => ({ personaggio_id: data.id, user_id })));
          if (e2) throw e2;
        }
        DND.resetNomi();
      }

      modal.classList.add('hidden');
      showToast(editing.id ? 'Scheda aggiornata.' : `${payload.nome} si unisce alla compagnia!`);
      if (!editing.id) history.replaceState(null, '', `dnd-scheda.html#${data.id}`);
      await carica(data.id);
    } catch (ex) {
      err.textContent = ex.message;
    } finally {
      salva.disabled = false;
    }
  });

  el('elimina').addEventListener('click', async () => {
    if (!editing?.id) return;
    if (!confirm(`Eliminare definitivamente la scheda di ${editing.nome}? L'azione è irreversibile.`)) return;
    const { error } = await db().from('dnd_personaggi').delete().eq('id', editing.id);
    if (error) { showToast(error.message, 'error'); return; }
    await DND.rimuoviImmagini([editing.ritratto]);
    showToast(`${editing.nome} è stato cancellato dalle cronache.`);
    location.href = `dnd.html#${editing.campagna_id}`;
  });
})();
