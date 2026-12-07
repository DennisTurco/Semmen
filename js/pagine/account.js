// Script della pagina account.html (spostato fuori dall'HTML per la Content-Security-Policy)
(async () => {
  const profile = await SemmenAuth.requireRole();
  if (!profile) return;

  document.getElementById('account-email').textContent = profile.email;
  document.getElementById('account-role').textContent  = SemmenAuth.ROLE_LABELS[profile.role] || profile.role;
  document.getElementById('account-nome').value = profile.full_name || '';
  document.getElementById('account-username').value = profile.username || '';

  if (profile.grado_id) {
    const { data: grado } = await SemmenAuth.db().from('gradi').select('nome, simbolo').eq('id', profile.grado_id).single();
    if (grado) document.getElementById('account-grado').textContent = `${grado.simbolo || ''} ${grado.nome}`.trim();
  } else {
    document.getElementById('account-grado').textContent = 'Nessuno';
  }

  SemmenPush.monta(document.getElementById('push-notifiche'));

  // Notifiche email sui nuovi eventi (colonna aggiunta dalla migrazione 012)
  const PREFERENZE = [
    { el: document.getElementById('account-notifiche'),     col: 'notifiche_email', cosa: 'sui nuovi eventi' },
    { el: document.getElementById('account-notifiche-dnd'), col: 'notifiche_dnd',   cosa: 'sui nuovi capitoli D&D' },
  ];
  SemmenAuth.db().from('profiles').select('notifiche_email, notifiche_dnd').eq('id', profile.id).single()
    .then(({ data, error }) => {
      if (error) {
        // notifiche_dnd arriva con la migrazione 015: senza, resta solo quella degli eventi
        PREFERENZE[1].el.closest('label').classList.add('hidden');
        SemmenAuth.db().from('profiles').select('notifiche_email').eq('id', profile.id).single()
          .then(r => r.error ? PREFERENZE[0].el.closest('.card').classList.add('hidden')
                             : (PREFERENZE[0].el.checked = r.data.notifiche_email));
        return;
      }
      PREFERENZE.forEach(p => { p.el.checked = data[p.col]; });
    });
  PREFERENZE.forEach(p => p.el.addEventListener('change', async () => {
    const { error } = await SemmenAuth.db().from('profiles')
      .update({ [p.col]: p.el.checked }).eq('id', profile.id);
    if (error) { p.el.checked = !p.el.checked; showToast(error.message, 'error'); return; }
    showToast(p.el.checked ? `Riceverai le email ${p.cosa}.` : `Non riceverai più email ${p.cosa}.`);
  }));

  document.getElementById('profile-form').addEventListener('submit', async e => {
    e.preventDefault();
    const errorEl = document.getElementById('profile-error');
    const successEl = document.getElementById('profile-success');
    errorEl.textContent = '';
    successEl.textContent = '';

    const full_name = document.getElementById('account-nome').value.trim();
    const username  = document.getElementById('account-username').value.trim() || null;
    const { error } = await SemmenAuth.db()
      .from('profiles')
      .update({ full_name, username })
      .eq('id', profile.id);

    if (error) { errorEl.textContent = error.message; return; }
    successEl.textContent = '✓ Profilo aggiornato.';
  });

  document.getElementById('password-form').addEventListener('submit', async e => {
    e.preventDefault();
    const errorEl = document.getElementById('password-error');
    const successEl = document.getElementById('password-success');
    errorEl.textContent = '';
    successEl.textContent = '';

    const password = document.getElementById('new-password').value;
    const { error } = await SemmenAuth.client.auth.updateUser({ password });

    if (error) { errorEl.textContent = error.message; return; }
    successEl.textContent = '✓ Password aggiornata.';
    document.getElementById('password-form').reset();
  });

  document.getElementById('logout-btn').addEventListener('click', SemmenAuth.signOut);

  /* ── Le tue partecipazioni agli eventi ─────────────────── */
  const listEl = document.getElementById('partecipazioni-list');

  async function loadPartecipazioni() {
    const { data, error } = await SemmenAuth.db()
      .from('event_partecipazioni')
      .select('id, note, created_at, eventi(titolo, data, data_testo)')
      .eq('user_id', profile.id)
      .order('created_at', { ascending: false });

    if (error) { listEl.innerHTML = `<p class="pw-box__error">${error.message}</p>`; return; }

    if (!data || data.length === 0) {
      listEl.innerHTML = `<p class="list-empty">
        Nessuna candidatura ad eventi. Sfoglia gli <a href="eventi.html">Eventi</a> della Setta.
      </p>`;
      return;
    }

    listEl.innerHTML = data.map(p => {
      const ev = p.eventi;
      const stato = ev ? calcolaStatoEvento(ev.data) : '—';
      return `
        <div class="list-row">
          <div>
            <p class="list-row__title">${ev ? ev.titolo : 'Evento eliminato'}</p>
            <p class="list-row__meta">
              ${ev ? (ev.data_testo || ev.data || '') : ''} · ${stato}
            </p>
          </div>
          ${stato !== 'Passato' ? `<button type="button" class="btn btn--ghost" style="font-size:0.7rem;padding:0.4rem 0.7rem;" data-ritira="${p.id}">Ritira</button>` : ''}
        </div>`;
    }).join('');

    listEl.querySelectorAll('[data-ritira]').forEach(btn => {
      btn.addEventListener('click', async () => {
        if (!confirm('Ritirare questa candidatura?')) return;
        const { error } = await SemmenAuth.db().from('event_partecipazioni').delete().eq('id', btn.dataset.ritira);
        if (error) { alert(error.message); return; }
        loadPartecipazioni();
      });
    });
  }

  loadPartecipazioni();

  /* ── Punti e prossimo grado (solo Compagno+) ───────────── */
  const VOCI_PUNTI = [
    // Stessi valori di semmen.calcola_punti() (migrazione 010)
    ['eventi',   'Eventi frequentati',          10],
    ['pagine',   "Pagine dell'Archivio scritte", 15],
    ['attivita', 'Attività completate',          10],
    ['inviti',   'Persone invitate diventate Compagni', 20],
    ['foto',     'Foto nelle gallerie',           2],
    ['voti',     'Voti nei sondaggi',             5],
  ];

  async function loadPunti() {
    if (profile.role === 'utente') return;
    const [{ data: classifica, error }, { data: gradi }] = await Promise.all([
      SemmenAuth.db().rpc('classifica'),
      SemmenAuth.db().from('gradi').select('nome, simbolo, punti_minimi').not('punti_minimi', 'is', null).order('punti_minimi'),
    ]);
    if (error) return;
    const mio = (classifica || []).find(c => c.user_id === profile.id);
    if (!mio) return;

    document.getElementById('punti-card').classList.remove('hidden');
    document.getElementById('punti-totale').textContent = mio.punti;
    document.getElementById('punti-dettaglio').innerHTML = VOCI_PUNTI
      .filter(([k]) => mio[k] > 0)
      .map(([k, label, valore]) => `<li><span>${label} × ${mio[k]}</span><span>+${mio[k] * valore}</span></li>`)
      .join('') || '<li><span>Ancora nessun punto: partecipa a un evento o scrivi nell\'Archivio.</span></li>';

    const prossimo = (gradi || []).find(g => g.punti_minimi > mio.punti);
    if (prossimo) {
      const precedente = [...(gradi || [])].reverse().find(g => g.punti_minimi <= mio.punti);
      const base = precedente ? precedente.punti_minimi : 0;
      const perc = Math.round(((mio.punti - base) / (prossimo.punti_minimi - base)) * 100);
      document.getElementById('punti-barra').style.width = `${perc}%`;
      document.getElementById('punti-prossimo').textContent =
        `Mancano ${prossimo.punti_minimi - mio.punti} punti a ${prossimo.simbolo ? prossimo.simbolo + ' ' : ''}${prossimo.nome}.`;
      document.getElementById('punti-progresso').classList.remove('hidden');
    }
  }

  /* ── Link di invito + persone invitate ─────────────────── */
  async function loadInviti() {
    const body = document.getElementById('invito-body');
    if (!profile.username) return;

    const link = urlSito(`registrati.html?invito=${encodeURIComponent(profile.username)}`);
    const { data: invitati } = await SemmenAuth.db().rpc('miei_invitati');

    body.innerHTML = `
      <p class="form-hint" style="margin-bottom:0.75rem;">
        Chi si registra da questo link risulta invitato da te. Ogni invitato che diventa Compagno vale 20 punti.
      </p>
      <div class="invito-link">
        <input type="text" class="form-input" id="invito-link" readonly value="${escapeHtml(link)}" aria-label="Il tuo link di invito">
        <button type="button" class="btn btn--outline" id="invito-copia"><i class="fa-solid fa-copy" aria-hidden="true"></i>Copia</button>
        <button type="button" class="btn btn--primary" id="invito-whatsapp"><i class="fa-brands fa-whatsapp" aria-hidden="true"></i>WhatsApp</button>
      </div>
      <p class="list-row__meta" style="margin-top:1rem;">
        ${(invitati || []).length
          ? `Hai invitato: ${invitati.map(i => escapeHtml(i.display_name) + (i.membro ? '' : ' (non ancora Compagno)')).join(', ')}`
          : 'Non hai ancora invitato nessuno.'}
      </p>`;

    document.getElementById('invito-copia').addEventListener('click', async () => {
      try {
        await navigator.clipboard.writeText(link);
        showToast('Link di invito copiato.');
      } catch {
        document.getElementById('invito-link').select();
        showToast('Seleziona il link e copialo a mano.', 'info');
      }
    });
    document.getElementById('invito-whatsapp').addEventListener('click', () => {
      condividiWhatsApp(`La Setta del Semmen ti attende. Registrati da qui: ${link}`);
    });
  }

  loadPunti();
  loadInviti();
})();
