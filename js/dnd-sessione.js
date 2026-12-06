/**
 * dnd-sessione.js — riquadro "Prossima sessione" sotto la copertina della
 * campagna: data, luogo, conto alla rovescia, presenze (Ci sono / Forse /
 * Non ci sono), link a Google Calendar e condivisione su WhatsApp.
 * Editor/Admin fissano o spostano la data.
 * Dati: dnd_campagne.prossima_sessione/sessione_luogo/sessione_note e
 * semmen.dnd_presenze (migrazione 015).
 */

const DNDSessione = (function () {
  const db = () => SemmenAuth.db();
  const RISPOSTE = {
    si:    { label: 'Ci sono',     icon: 'fa-circle-check' },
    forse: { label: 'Forse',       icon: 'fa-circle-question' },
    no:    { label: 'Non ci sono', icon: 'fa-circle-xmark' },
  };

  let ctx, root, presenze = [];

  async function render(container, context) {
    ctx = context;
    root = container;
    assicuraModale();
    const c = ctx.campagna;
    presenze = [];
    if (c.prossima_sessione) {
      const { data } = await db().from('dnd_presenze').select('user_id, risposta')
        .eq('campagna_id', c.id).eq('sessione', c.prossima_sessione);
      presenze = data || [];
    }
    disegna();
  }

  // "mercoledì 9 dicembre · 21:00"
  const quando = iso => {
    const d = new Date(iso);
    return `${d.toLocaleDateString('it-IT', { weekday: 'long', day: 'numeric', month: 'long' })} · ${d.toLocaleTimeString('it-IT', { hour: '2-digit', minute: '2-digit' })}`;
  };

  function contoAllaRovescia(iso) {
    const ms = new Date(iso) - new Date();
    if (ms < -6 * 3600e3) return null;               // finita da un pezzo
    if (ms <= 0) return 'Si gioca adesso!';
    const ore = Math.round(ms / 3600e3);
    if (ore < 24) return `Tra ${ore} ${ore === 1 ? 'ora' : 'ore'}`;
    const giorni = Math.round(ms / 86400e3);
    return giorni === 1 ? 'Domani' : `Tra ${giorni} giorni`;
  }

  function calendario(c) {
    const d = new Date(c.prossima_sessione);
    const pad = n => String(n).padStart(2, '0');
    const fine = new Date(d.getTime() + 4 * 3600e3);   // durata indicativa: 4 ore
    return googleCalendarUrl({
      titolo: `D&D — ${c.titolo}`,
      data: `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`,
      oraInizio: `${pad(d.getHours())}:${pad(d.getMinutes())}`,
      oraFine: `${pad(fine.getHours())}:${pad(fine.getMinutes())}`,
      luogo: c.sessione_luogo,
      descrizione: [c.sessione_note, `La campagna: ${urlSito(`dnd.html#${c.id}`)}`].filter(Boolean).join('\n\n'),
    });
  }

  function disegna() {
    const c = ctx.campagna;
    const io = ctx.profile;
    const rovescia = c.prossima_sessione ? contoAllaRovescia(c.prossima_sessione) : null;

    if (!rovescia) {
      root.innerHTML = ctx.canEdit && !c.conclusa ? `
        <div class="dnd-sessione dnd-sessione--vuota">
          <span><i class="fa-regular fa-calendar" aria-hidden="true"></i> Nessuna sessione in programma.</span>
          <button type="button" class="btn btn--outline" data-fissa><i class="fa-solid fa-calendar-plus" aria-hidden="true"></i>Fissa la prossima sessione</button>
        </div>` : '';
      root.querySelector('[data-fissa]')?.addEventListener('click', apriModale);
      return;
    }

    const mia = io && presenze.find(p => p.user_id === io.id)?.risposta;
    const puoRispondere = io && io.role !== 'utente';
    const gruppi = Object.keys(RISPOSTE).map(k => ({ k, chi: presenze.filter(p => p.risposta === k) }));
    const nome = id => id === io?.id ? 'Tu' : (ctx.nomi[id] || 'Membro');

    root.innerHTML = `
      <div class="dnd-sessione">
        <div class="dnd-sessione__quando">
          <p class="dnd-sessione__label"><i class="fa-solid fa-dice-d20" aria-hidden="true"></i> Prossima sessione · ${escapeHtml(rovescia)}</p>
          <p class="dnd-sessione__data">${escapeHtml(quando(c.prossima_sessione))}</p>
          ${c.sessione_luogo ? `<p class="dnd-sessione__luogo"><i class="fa-solid fa-location-dot" aria-hidden="true"></i>${escapeHtml(c.sessione_luogo)}</p>` : ''}
          ${c.sessione_note ? `<p class="dnd-sessione__note">${escapeHtml(c.sessione_note)}</p>` : ''}
          <div class="dnd-sessione__azioni">
            <a class="btn btn--ghost" href="${escapeHtml(calendario(c))}" target="_blank" rel="noopener"><i class="fa-regular fa-calendar-plus" aria-hidden="true"></i>Calendar</a>
            <button type="button" class="btn btn--ghost" data-condividi><i class="fa-brands fa-whatsapp" aria-hidden="true"></i>Condividi</button>
            ${ctx.canEdit ? `<button type="button" class="btn btn--ghost" data-fissa><i class="fa-solid fa-pen" aria-hidden="true"></i>Modifica</button>` : ''}
          </div>
        </div>
        <div class="dnd-sessione__presenze">
          ${puoRispondere ? `
            <div class="dnd-sessione__risposte" role="group" aria-label="La tua presenza">
              ${Object.entries(RISPOSTE).map(([k, r]) => `
                <button type="button" data-risposta="${k}" class="dnd-risposta dnd-risposta--${k} ${mia === k ? 'active' : ''}" aria-pressed="${mia === k}">
                  <i class="fa-solid ${r.icon}" aria-hidden="true"></i>${r.label}
                </button>`).join('')}
            </div>`
          : !io ? `<p class="dnd-sessione__note"><a href="login.html?redirect=${encodeURIComponent('dnd.html' + location.hash)}">Accedi</a> per dire se ci sarai.</p>` : ''}
          <ul class="dnd-sessione__chi">
            ${gruppi.map(g => `
              <li class="dnd-sessione__gruppo dnd-sessione__gruppo--${g.k}">
                <span class="dnd-sessione__conta"><i class="fa-solid ${RISPOSTE[g.k].icon}" aria-hidden="true"></i>${g.chi.length}</span>
                <span>${g.chi.length ? g.chi.map(p => escapeHtml(nome(p.user_id))).join(', ') : '—'}</span>
              </li>`).join('')}
          </ul>
        </div>
      </div>`;

    root.querySelector('[data-fissa]')?.addEventListener('click', apriModale);
    root.querySelector('[data-condividi]').addEventListener('click', () => condividiWhatsApp(
      `🎲 Prossima sessione di ${c.titolo}: ${quando(c.prossima_sessione)}` +
      (c.sessione_luogo ? ` · ${c.sessione_luogo}` : '') +
      `\nDite se ci siete: ${urlSito(`dnd.html#${c.id}`)}`));
    root.querySelectorAll('[data-risposta]').forEach(b => b.addEventListener('click', () => rispondi(b.dataset.risposta)));
  }

  async function rispondi(risposta) {
    const c = ctx.campagna;
    const io = ctx.profile;
    const attuale = presenze.find(p => p.user_id === io.id);
    // Un secondo clic sulla stessa risposta la toglie
    if (attuale?.risposta === risposta) {
      const { error } = await db().from('dnd_presenze').delete()
        .eq('campagna_id', c.id).eq('user_id', io.id).eq('sessione', c.prossima_sessione);
      if (error) { showToast(error.message, 'error'); return; }
      presenze = presenze.filter(p => p !== attuale);
    } else {
      const { error } = await db().from('dnd_presenze').upsert({
        campagna_id: c.id, user_id: io.id, sessione: c.prossima_sessione, risposta, updated_at: new Date().toISOString(),
      });
      if (error) { showToast(error.message, 'error'); return; }
      if (attuale) attuale.risposta = risposta;
      else presenze.push({ user_id: io.id, risposta });
      showToast(risposta === 'si' ? 'Segnato: ci sarai. Prepara i dadi!' : risposta === 'forse' ? 'Segnato come "forse".' : 'Segnato: questa volta salti.');
    }
    disegna();
  }

  /* ── Modale: fissa / sposta la sessione ─────────────────────── */
  function assicuraModale() {
    if (document.getElementById('sessione-modal')) return;
    document.body.insertAdjacentHTML('beforeend', `
      <div class="modal-overlay hidden" id="sessione-modal">
        <div class="modal-box dnd-modal" style="max-width:520px;">
          <button class="modal-box__close" data-close aria-label="Chiudi" type="button">&times;</button>
          <h2 class="pw-box__title">Prossima Sessione</h2>
          <form id="sessione-form">
            <div class="form-group">
              <label class="form-label" for="sessione-quando">Data e ora <span class="required">*</span></label>
              <input type="datetime-local" id="sessione-quando" class="form-input" required>
              <p class="form-hint">Se cambi la data, le risposte date per quella vecchia non contano più.</p>
            </div>
            <div class="form-group">
              <label class="form-label" for="sessione-luogo">Dove</label>
              <input type="text" id="sessione-luogo" class="form-input" placeholder="es. Casa del fratello Dona">
            </div>
            <div class="form-group">
              <label class="form-label" for="sessione-note">Note</label>
              <textarea id="sessione-note" class="form-textarea" rows="3" placeholder="es. Portate le schede aggiornate e qualcosa da bere"></textarea>
            </div>
            <p class="pw-box__error" id="sessione-error"></p>
            <div class="dnd-modal__actions">
              <button type="submit" class="btn btn--primary"><i class="fa-solid fa-floppy-disk" aria-hidden="true"></i>Salva</button>
              <button type="button" class="btn btn--ghost" data-close>Annulla</button>
              <span class="spacer"></span>
              <button type="button" class="btn btn--danger" id="sessione-rimuovi"><i class="fa-solid fa-calendar-xmark" aria-hidden="true"></i>Nessuna sessione</button>
            </div>
          </form>
        </div>
      </div>`);
    const o = document.getElementById('sessione-modal');
    o.querySelectorAll('[data-close]').forEach(b => b.addEventListener('click', () => ctx.chiudiModal(o)));
    o.addEventListener('mousedown', e => { if (e.target === o) ctx.chiudiModal(o); });

    document.getElementById('sessione-form').addEventListener('submit', async e => {
      e.preventDefault();
      const v = document.getElementById('sessione-quando').value;
      await salva({
        prossima_sessione: new Date(v).toISOString(),
        sessione_luogo: document.getElementById('sessione-luogo').value.trim() || null,
        sessione_note: document.getElementById('sessione-note').value.trim() || null,
      }, 'Sessione fissata.');
    });
    document.getElementById('sessione-rimuovi').addEventListener('click', () =>
      salva({ prossima_sessione: null, sessione_luogo: null, sessione_note: null }, 'Sessione tolta dal calendario.'));
  }

  function apriModale() {
    const c = ctx.campagna;
    const pad = n => String(n).padStart(2, '0');
    let v = '';
    if (c.prossima_sessione) {
      const d = new Date(c.prossima_sessione);
      v = `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
    }
    document.getElementById('sessione-quando').value = v;
    document.getElementById('sessione-luogo').value = c.sessione_luogo || '';
    document.getElementById('sessione-note').value = c.sessione_note || '';
    document.getElementById('sessione-error').textContent = '';
    ctx.apriModal(document.getElementById('sessione-modal'));
  }

  async function salva(payload, msg) {
    const { data, error } = await db().from('dnd_campagne').update(payload).eq('id', ctx.campagna.id).select().single();
    if (error) { document.getElementById('sessione-error').textContent = error.message; return; }
    Object.assign(ctx.campagna, data);
    ctx.chiudiModal(document.getElementById('sessione-modal'));
    showToast(msg);
    render(root, ctx);
  }

  return { render };
})();
