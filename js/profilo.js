/**
 * profilo.js — profilo pubblico di un membro (profilo.html?id=<uuid>).
 * Dati dalla RPC semmen.profilo_pubblico (migrazione 015): solo
 * informazioni non sensibili. Le partecipazioni agli eventi arrivano
 * solo a chi è almeno Compagno. Senza ?id mostra il proprio profilo.
 */

(function () {
  const el = document.getElementById('profilo');

  const vuoto = msg => { el.innerHTML = `<div class="dnd-empty" style="margin-top:2rem;">${msg}</div>`; };

  document.addEventListener('DOMContentLoaded', async () => {
    if (!SemmenAuth.configured) { vuoto('Supabase non è ancora configurato per questo sito.'); return; }

    const io = await SemmenAuth.getProfile();
    const id = new URLSearchParams(location.search).get('id') || io?.id;
    if (!id) { vuoto('Nessun profilo selezionato. <a href="login.html?redirect=profilo.html">Accedi</a> per vedere il tuo.'); return; }

    const { data: p, error } = await SemmenAuth.db().rpc('profilo_pubblico', { p_id: id });
    if (error) {
      console.error('[Profilo]', error);
      vuoto('Profilo non disponibile. Se sei l\'amministratore, esegui supabase/migrations/015_profilo_sessioni_tesoro.sql.');
      return;
    }
    if (!p) { vuoto('Questo membro non esiste, o si è dissolto nelle nebbie.'); return; }

    document.title = `${p.nome} | La Setta del Semmen`;
    const mio = io && io.id === p.id;
    const iniziale = (p.nome || '?').trim().charAt(0).toUpperCase();
    const anno = new Date(p.membro_dal).toLocaleDateString('it-IT', { month: 'long', year: 'numeric' });
    const condividi = linkCondivisione('p', p.id, `profilo.html?id=${p.id}`);

    el.innerHTML = `
      <header class="profilo-head" data-reveal>
        <div class="profilo-avatar" aria-hidden="true">${escapeHtml(iniziale)}</div>
        <div class="profilo-head__body">
          <p class="page-header__label">${p.ruolo === 'utente' ? 'Utente registrato' : "Membro dell'Ordine"}</p>
          <h1 class="profilo-nome">${escapeHtml(p.nome)}</h1>
          ${p.grado ? `<p class="profilo-grado">${escapeHtml([p.grado.simbolo, p.grado.nome].filter(Boolean).join(' '))}</p>` : ''}
          <p class="profilo-meta">
            <span><i class="fa-solid fa-hourglass-half" aria-hidden="true"></i>Nell'Ordine da ${escapeHtml(anno)}</span>
            ${p.invitato_da ? `<span><i class="fa-solid fa-user-plus" aria-hidden="true"></i>Invitato da <a href="profilo.html?id=${p.invitato_da.id}">${escapeHtml(p.invitato_da.nome)}</a></span>` : ''}
          </p>
          <div class="profilo-azioni">
            ${mio ? `<a class="btn btn--outline" href="account.html"><i class="fa-solid fa-gear" aria-hidden="true"></i>Modifica account</a>` : ''}
            <button type="button" class="btn btn--ghost" id="profilo-condividi"><i class="fa-brands fa-whatsapp" aria-hidden="true"></i>Condividi</button>
          </div>
        </div>
      </header>

      <div class="profilo-stats" data-reveal>
        ${stat(p.punti ?? '—', 'Punti')}
        ${stat(p.eventi ? p.eventi.length : '—', 'Eventi')}
        ${stat(p.personaggi.length, 'Personaggi D&D')}
        ${stat(p.invitati, 'Invitati')}
      </div>

      ${p.grado?.descrizione ? `
        <section class="profilo-sezione" data-reveal>
          <h2 class="dnd-section__title"><i class="fa-solid fa-ranking-star" aria-hidden="true"></i>Il suo grado</h2>
          <p class="profilo-testo">${escapeHtml(p.grado.descrizione)}</p>
        </section>` : ''}

      ${p.personaggi.length || p.master_di.length ? `
        <section class="profilo-sezione" data-reveal>
          <h2 class="dnd-section__title"><i class="fa-solid fa-dice-d20" aria-hidden="true"></i>Avventure</h2>
          ${p.master_di.length ? `<p class="profilo-testo"><i class="fa-solid fa-dragon" aria-hidden="true"></i> Dungeon Master di
            ${p.master_di.map(c => `<a href="dnd.html#${c.id}">${escapeHtml(c.titolo)}</a>`).join(', ')}</p>` : ''}
          ${p.personaggi.length ? `<div class="dnd-party" style="margin-top:1.25rem;">${p.personaggi.map(carta).join('')}</div>` : ''}
        </section>` : ''}

      ${p.eventi ? `
        <section class="profilo-sezione" data-reveal>
          <h2 class="dnd-section__title"><i class="fa-solid fa-calendar-days" aria-hidden="true"></i>Eventi</h2>
          ${p.eventi.length ? `<ul class="profilo-eventi">${p.eventi.map(e => `
            <li><a href="dettaglio-evento.html#${e.id}">
              <span class="profilo-eventi__data">${e.data ? escapeHtml(formatDataLunga(e.data)) : 'Data da definire'}</span>
              <span class="profilo-eventi__titolo">${escapeHtml(e.titolo)}</span>
              ${calcolaStatoEvento(e.data) !== 'Passato' ? '<span class="dnd-tag-nascosto">in arrivo</span>' : ''}
            </a></li>`).join('')}</ul>`
          : '<p class="profilo-testo">Non ha ancora partecipato a nessun evento.</p>'}
        </section>` : ''}`;

    el.querySelectorAll('[data-reveal]').forEach(x => x.classList.add('revealed', 'is-visible'));
    document.getElementById('profilo-condividi').addEventListener('click', () =>
      condividiWhatsApp(`${p.nome}, ${p.grado ? p.grado.nome : 'membro'} della Setta del Semmen: ${condividi}`));
  });

  function stat(valore, label) {
    return `<div class="profilo-stat"><span class="profilo-stat__val">${escapeHtml(valore)}</span><span class="profilo-stat__label">${label}</span></div>`;
  }

  function carta(pg) {
    return `
      <a class="dnd-card ${pg.stato === 'caduto' ? 'dnd-card--caduto' : ''}" href="dnd-scheda.html#${pg.id}">
        ${pg.ritratto
          ? `<img class="dnd-card__portrait" src="${escapeHtml(pg.ritratto)}" alt="${escapeHtml(pg.nome)}" loading="lazy">`
          : `<div class="dnd-card__portrait"><i class="fa-solid fa-user-shield" aria-hidden="true"></i></div>`}
        <div class="dnd-card__banner">${escapeHtml(pg.nome)}</div>
        <div class="dnd-card__info">
          ${[pg.razza, pg.classe].filter(Boolean).map(escapeHtml).join(' · ') || '&nbsp;'}<br>
          <strong>Livello ${pg.livello}</strong>
        </div>
        <div class="dnd-card__players">${escapeHtml(pg.campagna)}</div>
      </a>`;
  }
})();
