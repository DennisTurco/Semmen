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
  let isEditor  = false;
  let pg        = null;     // riga dnd_personaggi
  let giocatori = [];       // user_id collegati
  let campagna  = null;
  let nomi      = {};

  const puoModificare = () => isEditor || (!!profile && giocatori.includes(profile.id));

  /* ── Avvio ──────────────────────────────────────────────────── */
  document.addEventListener('DOMContentLoaded', async () => {
    if (!SemmenAuth.configured) { messaggio('Supabase non è ancora configurato per questo sito.'); return; }
    profile  = await SemmenAuth.getProfile();
    isEditor = DND.isEditor(profile);

    const nuovoIn = new URLSearchParams(location.search).get('nuovo');
    if (nuovoIn) {
      if (!isEditor) { messaggio('Solo Editor e Admin possono creare nuovi personaggi.'); return; }
      const { data } = await db().from('dnd_campagne').select('id, titolo').eq('id', nuovoIn).single();
      campagna = data;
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
      db().from('dnd_personaggi').select('*, dnd_campagne(id, titolo)').eq('id', id).maybeSingle(),
      db().from('dnd_personaggio_utenti').select('user_id').eq('personaggio_id', id),
    ]);
    if (error || !data) { messaggio('Questo personaggio non esiste, o è caduto nell\'oblio.'); return; }
    pg = data;
    campagna = data.dnd_campagne;
    giocatori = (link || []).map(l => l.user_id);
    [nomi] = await Promise.all([DND.nomiUtenti(), DND.caricaIndice(pg.campagna_id)]);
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
        ${testo ? `<div class="dnd-testo">${DND.md(testo)}</div>` : '<p class="dnd-vuoto dnd-solo-schermo">—</p>'}
        <div class="dnd-righe" style="--righe:${righe}" aria-hidden="true"></div>
      </div>`;
    const cerchi = n => '<span class="dnd-cerchio" aria-hidden="true"></span>'.repeat(n);

    // Incantesimi: caratteristica da incantatore, CD e bonus di attacco
    const carInc = pg.caratteristica_incantatore;
    const modInc = carInc ? modDi(carInc) : null;
    const slot = (pg.slot_incantesimi || []).map((n, i) => ({ livello: i + 1, n: Number(n) || 0 })).filter(x => x.n > 0);
    const haMagia = carInc || pg.trucchetti || pg.incantesimi || slot.length;
    const monete = [['mp', 'Platino'], ['mo', 'Oro'], ['me', 'Electrum'], ['ma', 'Argento'], ['mr', 'Rame']];

    schedaEl.innerHTML = `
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
          </div>
        </header>

        <div class="dnd-sheet__body">
          <!-- Colonna 1: caratteristiche -->
          <div class="dnd-abilities">
            ${DND.CARATTERISTICHE.map(c => `
              <div class="dnd-ability" data-roll="${c.label}" data-mod="${modDi(c.key)}" title="Prova di ${c.label}">
                <div class="dnd-ability__label">${c.label}</div>
                <div class="dnd-ability__mod">${DND.fmtMod(modDi(c.key))}</div>
                <div class="dnd-ability__score">${pg[c.key]}</div>
              </div>`).join('')}
          </div>

          <!-- Colonna 2: competenze, tiri salvezza, abilità -->
          <div>
            <div class="dnd-mini-stats">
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
              <div class="dnd-campi">
                <span class="dnd-campo"><span class="dnd-campo__label">PF attuali</span><span class="dnd-campo__linea"></span></span>
                <span class="dnd-campo"><span class="dnd-campo__label">PF temporanei</span><span class="dnd-campo__linea"></span></span>
                <span class="dnd-campo"><span class="dnd-campo__label">Dadi vita</span><span class="dnd-campo__val">${escapeHtml(pg.dadi_vita || '')}</span><span class="dnd-campo__linea"></span></span>
              </div>
              <div class="dnd-morte">
                <span class="dnd-campo__label">Tiri contro la morte</span>
                <span>Successi ${cerchi(3)}</span>
                <span>Fallimenti ${cerchi(3)}</span>
              </div>
            </div>
            ${box('Attacchi e Incantesimi da Combattimento', pg.attacchi, 5)}
            <div class="dnd-box dnd-box--scrivi">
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
            <div class="dnd-magia__grid">
              <div>
                <h3 class="dnd-magia__h">Trucchetti</h3>
                ${pg.trucchetti ? `<div class="dnd-testo">${DND.md(pg.trucchetti)}</div>` : ''}
                <div class="dnd-righe" style="--righe:5" aria-hidden="true"></div>
                <h3 class="dnd-magia__h">Slot incantesimo</h3>
                <table class="dnd-slot">
                  <tbody>
                    ${Array.from({ length: 9 }, (_, i) => {
                      const s = slot.find(x => x.livello === i + 1);
                      return `<tr class="${s ? '' : 'dnd-solo-stampa'}"><th>${i + 1}°</th><td>${s ? cerchi(s.n) : ''}<span class="dnd-campo__linea"></span></td></tr>`;
                    }).join('')}
                  </tbody>
                </table>
                ${slot.length ? '' : '<p class="dnd-vuoto dnd-solo-schermo">Nessuno slot.</p>'}
              </div>
              <div>
                <h3 class="dnd-magia__h">Incantesimi conosciuti / preparati</h3>
                ${pg.incantesimi ? `<div class="dnd-testo">${DND.md(pg.incantesimi)}</div>` : ''}
                <div class="dnd-righe" style="--righe:14" aria-hidden="true"></div>
              </div>
            </div>
          </section>

          <div class="dnd-sheet__lore">
            ${box('Equipaggiamento', pg.equipaggiamento, 8)}
            ${box('Privilegi e Tratti', pg.privilegi, 8)}
            ${box('Personalità', pg.personalita, 4)}
            ${box('Note di gioco', pg.note, 8)}
          </div>
          ${box('Storia', pg.storia, 6, '')}
          <div class="dnd-solo-schermo">${DND.htmlCitatoIn(pg.nome)}</div>
        </div>

        <div class="dnd-sheet__actions">
          <button type="button" class="btn btn--outline" id="pg-condividi"><i class="fa-brands fa-whatsapp" aria-hidden="true"></i>Condividi</button>
          <button type="button" class="btn btn--outline" id="pg-stampa"><i class="fa-solid fa-print" aria-hidden="true"></i>Stampa scheda</button>
          ${editabile ? `<button type="button" class="btn btn--outline" id="pg-modifica"><i class="fa-solid fa-pen" aria-hidden="true"></i>Modifica scheda</button>` : ''}
        </div>
      </article>`;

    hintEl.classList.remove('dnd-hidden');

    schedaEl.querySelectorAll('[data-roll]').forEach(el => {
      el.addEventListener('click', () => DND.tira(el.dataset.roll, Number(el.dataset.mod)));
    });
    schedaEl.querySelectorAll('[data-zoom], .dnd-testo img').forEach(img => {
      img.addEventListener('click', () => DND.apriLightbox(img.src, img.alt));
    });
    schedaEl.querySelectorAll('[data-pf]').forEach(btn => {
      btn.addEventListener('click', () => cambiaPf(Number(btn.dataset.pf)));
    });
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
    const slot = pg.slot_incantesimi || [];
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

        <div class="st-corpo">
          <div class="st-col st-col--car">
            ${DND.CARATTERISTICHE.map(c => `
              <div class="st-car">
                <span class="st-car__label">${c.label}</span>
                <span class="st-car__mod">${DND.fmtMod(modDi(c.key))}</span>
                <span class="st-car__val">${pg[c.key]}</span>
              </div>`).join('')}
            <div class="st-mini"><span class="st-mini__val">&nbsp;</span><span class="st-mini__label">Ispirazione</span></div>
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
            ${box('Attacchi e incantesimi', testo(pg.attacchi), 9)}
            ${box('Equipaggiamento', testo(pg.equipaggiamento), 20, 'st-riempi')}
            <section class="st-box">
              <h3 class="st-titolo">Monete</h3>
              <div class="st-monete">
                ${[['mr', 'Rame'], ['ma', 'Argento'], ['me', 'Electrum'], ['mo', 'Oro'], ['mp', 'Platino']].map(([k, l]) => `
                  <div class="st-moneta"><span class="st-moneta__abbr">${k.toUpperCase()}</span><span class="st-moneta__val">${pg[k] || ''}</span><span class="st-moneta__riga"></span><small>${l}</small></div>`).join('')}
              </div>
            </section>
          </div>
        </div>
        ${piede('I')}
      </div>

      <div class="st-pagina">
        <span class="st-angolo st-angolo--nw"></span><span class="st-angolo st-angolo--ne"></span>
        <span class="st-angolo st-angolo--sw"></span><span class="st-angolo st-angolo--se"></span>
        ${fascia('Grimorio e Memorie')}
        <header class="st-head st-head--mini">
          <div class="st-nome"><span>${e(pg.nome)}</span><small>Incantesimi, tratti e storia</small></div>
          <div class="st-head__campi st-head__campi--3">
            ${campo('Classe incantatore', pg.classe)}
            ${campo('Caratteristica da incantatore', carInc ? DND.CARATTERISTICHE.find(c => c.key === carInc).label : '')}
            ${campo('CD tiro salvezza · Bonus attacco', modInc != null ? `${8 + bc + modInc} · ${DND.fmtMod(bc + modInc)}` : '')}
          </div>
        </header>

        <div class="st-magia">
          <div class="st-magia__sx">
            ${box('Trucchetti', testo(pg.trucchetti), 10, 'st-trucchetti')}
            <section class="st-box">
              <h3 class="st-titolo">Slot incantesimo</h3>
              <table class="st-slot">
                ${Array.from({ length: 9 }, (_, i) => `
                  <tr><th>${i + 1}°</th><td class="st-slot__cerchi">${cerchi(Number(slot[i]) || 0)}</td><td class="st-slot__usati"></td></tr>`).join('')}
              </table>
              <p class="st-nota">Spunta gli slot usati, a matita: si recuperano col riposo.</p>
            </section>
          </div>
          ${box('Incantesimi conosciuti / preparati', testo(pg.incantesimi), 40, 'st-riempi st-incantesimi')}
        </div>

        <div class="st-fondo">
          ${box('Privilegi e tratti', testo(pg.privilegi), 30, 'st-riempi')}
          <div class="st-fondo__dx">
            ${box('Personalità, ideali, legami, difetti', testo(pg.personalita), 3)}
            ${box('Note di gioco', testo(pg.note), 30, 'st-riempi st-note')}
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

  // PF al volo durante la sessione: aggiornamento ottimistico, salvataggio ritardato
  let pfTimer = null;
  function cambiaPf(delta) {
    const max = pg.pf_massimi;
    pg.pf_attuali = Math.max(-max, Math.min(max, (pg.pf_attuali ?? max) + delta));
    document.getElementById('pf-val').innerHTML = `<span class="dnd-solo-schermo">${pg.pf_attuali} </span><small>/ ${max}</small>`;
    document.getElementById('pf-bar').style.width = `${Math.max(0, Math.round(100 * pg.pf_attuali / max))}%`;
    clearTimeout(pfTimer);
    pfTimer = setTimeout(async () => {
      const { error } = await db().from('dnd_personaggi').update({ pf_attuali: pg.pf_attuali }).eq('id', pg.id);
      if (error) showToast(`PF non salvati: ${error.message}`, 'error');
    }, 700);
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

  const TESTI = ['attacchi', 'trucchetti', 'incantesimi', 'equipaggiamento', 'privilegi', 'competenze_linguaggi', 'personalita', 'note', 'storia'];
  const MONETE = ['mp', 'mo', 'me', 'ma', 'mr'];
  const numOrNull = v => (v === '' ? null : Number(v));

  async function apriModifica(p) {
    editing = p;
    err.textContent = '';
    const nuovo = !p.id;
    el('modal-title') && (el('modal-title').textContent = nuovo ? 'Nuovo Personaggio' : `Modifica: ${p.nome}`);
    modal.querySelectorAll('.dnd-solo-editor').forEach(x => x.classList.toggle('dnd-hidden', !isEditor));
    el('elimina').classList.toggle('dnd-hidden', !isEditor || nuovo);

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
    el('car-inc').value    = p.caratteristica_incantatore || '';
    for (let i = 0; i < 9; i++) el(`slot-${i + 1}`).value = (p.slot_incantesimi || [])[i] || '';
    MONETE.forEach(k => { el(k).value = p[k] ?? ''; });
    el('ts').querySelectorAll('input').forEach(i => { i.checked = (p.tiri_salvezza || []).includes(i.value); });
    el('abilita').querySelectorAll('input').forEach(i => { i.checked = (p.abilita || []).includes(i.value); });
    TESTI.forEach(k => { el(k).value = p[k] || ''; });

    if (isEditor) {
      const [utenti, { data: camps }] = await Promise.all([
        DND.directory(),
        db().from('dnd_campagne').select('id, titolo').order('ordine'),
      ]);
      el('campagna').innerHTML = (camps || []).map(c => `<option value="${c.id}">${escapeHtml(c.titolo)}</option>`).join('');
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
    if (isEditor) {
      payload.campagna_id = el('campagna').value || editing.campagna_id;
      payload.ordine      = Number(el('ordine').value) || 0;
      payload.png         = el('png').checked;
    }

    try {
      const { data, error } = editing.id
        ? await db().from('dnd_personaggi').update(payload).eq('id', editing.id).select('id').single()
        : await db().from('dnd_personaggi').insert(payload).select('id').single();
      if (error) throw error;

      // Giocatori collegati (solo Editor/Admin): rimuove i tolti, aggiunge i nuovi
      if (isEditor) {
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
    showToast(`${editing.nome} è stato cancellato dalle cronache.`);
    location.href = `dnd.html#${editing.campagna_id}`;
  });
})();
