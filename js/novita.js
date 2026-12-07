/**
 * novita.js — "Novità dalla tua ultima visita" in home
 *
 * Solo per chi ha fatto l'accesso. L'ultima visita si ricorda in questo
 * browser (alla prima volta si guardano le ultime due settimane).
 * Raccoglie: nuovi eventi, foto caricate, capitoli di D&D, pagine
 * dell'Archivio aggiornate, la prossima sessione delle proprie campagne
 * e, per Editor/Admin, le nuove adesioni agli eventi.
 * Ogni ricerca rispetta i permessi del database: chi non può vedere
 * qualcosa (es. le foto per gli "utente") semplicemente non lo trova.
 */
(function () {
  const box = document.getElementById('novita');
  if (!box || typeof SemmenAuth === 'undefined' || !SemmenAuth.configured) return;
  const db = () => SemmenAuth.db();
  const GIORNI_PRIMA_VOLTA = 14;

  const quando = iso => new Date(iso).toLocaleString('it-IT', {
    weekday: 'long', day: 'numeric', month: 'long', hour: '2-digit', minute: '2-digit',
  });
  const giorno = iso => new Date(iso).toLocaleDateString('it-IT', { day: 'numeric', month: 'long' });
  // Una ricerca che fallisce (tabella mancante, permessi) non blocca le altre
  const prova = async q => { try { const { data, error } = await q; return error ? [] : data || []; } catch (_) { return []; } };

  document.addEventListener('DOMContentLoaded', async () => {
    const profile = await SemmenAuth.getProfile();
    if (!profile) return;
    const chiave = `semmen_ultima_visita_${profile.id}`;
    let dal;
    try { dal = localStorage.getItem(chiave); } catch (_) { dal = null; }
    const primaVolta = !dal;
    if (!dal) dal = new Date(Date.now() - GIORNI_PRIMA_VOLTA * 86400e3).toISOString();
    const ora = new Date().toISOString();
    const editor = ['admin', 'editor'].includes(profile.role);

    const [eventi, foto, capitoli, wiki, link, campagneMaster, adesioni] = await Promise.all([
      prova(db().from('eventi').select('id, titolo, data').gt('created_at', dal).order('created_at', { ascending: false }).limit(5)),
      prova(db().from('evento_foto').select('evento_id, eventi(titolo)').gt('created_at', dal).limit(200)),
      prova(db().from('dnd_capitoli').select('id, titolo, campagna_id, dnd_campagne(titolo)').gt('created_at', dal).order('created_at', { ascending: false }).limit(5)),
      prova(db().from('wiki_pagine').select('slug, titolo').gt('updated_at', dal).order('updated_at', { ascending: false }).limit(5)),
      prova(db().from('dnd_personaggio_utenti').select('dnd_personaggi(campagna_id)').eq('user_id', profile.id)),
      prova(db().from('dnd_campagne').select('id').eq('master_id', profile.id)),
      editor ? prova(db().from('event_partecipazioni').select('evento_id, eventi(titolo)').gt('created_at', dal).limit(200)) : [],
    ]);

    // Prossima sessione delle campagne in cui si gioca (o si fa il Master)
    const mie = [...new Set([...link.map(l => l.dnd_personaggi?.campagna_id), ...campagneMaster.map(c => c.id)].filter(Boolean))];
    const sessioni = mie.length
      ? await prova(db().from('dnd_campagne').select('id, titolo, prossima_sessione, sessione_luogo')
          .in('id', mie).gt('prossima_sessione', ora).order('prossima_sessione').limit(3))
      : [];

    const perEvento = righe => Object.values(righe.reduce((acc, r) => {
      const k = r.evento_id;
      acc[k] = acc[k] || { id: k, titolo: r.eventi?.titolo || 'Evento', n: 0 };
      acc[k].n++;
      return acc;
    }, {}));

    const voci = [
      ...sessioni.map(s => ({
        icona: 'fa-dice-d20', testo: `Si gioca a <strong>${escapeHtml(s.titolo)}</strong>: ${escapeHtml(quando(s.prossima_sessione))}${s.sessione_luogo ? ` · ${escapeHtml(s.sessione_luogo)}` : ''}`,
        href: `dnd.html#${s.id}`, cta: 'Dì se ci sei',
      })),
      ...eventi.map(e => ({
        icona: 'fa-calendar-plus', testo: `Nuovo evento: <strong>${escapeHtml(e.titolo)}</strong>${e.data ? ` · ${escapeHtml(giorno(e.data))}` : ''}`,
        href: `dettaglio-evento.html#${e.id}`, cta: 'Vedi',
      })),
      ...perEvento(foto).map(f => ({
        icona: 'fa-images', testo: `${f.n === 1 ? 'Una foto nuova' : `${f.n} foto nuove`} di <strong>${escapeHtml(f.titolo)}</strong>`,
        href: `dettaglio-evento.html#${f.id}`, cta: 'Guarda',
      })),
      ...capitoli.map(k => ({
        icona: 'fa-scroll', testo: `${escapeHtml(k.dnd_campagne?.titolo || 'Cronache')}: nuovo capitolo <strong>${escapeHtml(k.titolo)}</strong>`,
        href: `dnd.html#${k.campagna_id}/cronaca/${k.id}`, cta: 'Leggi',
      })),
      ...wiki.map(w => ({
        icona: 'fa-book', testo: `Archivio aggiornato: <strong>${escapeHtml(w.titolo)}</strong>`,
        href: `wiki.html#${encodeURIComponent(w.slug)}`, cta: 'Apri',
      })),
      ...perEvento(adesioni).map(a => ({
        icona: 'fa-user-plus', testo: `${a.n === 1 ? 'Una nuova adesione' : `${a.n} nuove adesioni`} a <strong>${escapeHtml(a.titolo)}</strong>`,
        href: `dettaglio-evento.html#${a.id}`, cta: 'Partecipanti',
      })),
    ];

    try { localStorage.setItem(chiave, ora); } catch (_) { /* niente storage: si riguardano sempre le ultime due settimane */ }
    if (!voci.length) return;

    box.innerHTML = `
      <div class="container">
        <div class="novita">
          <p class="novita__titolo"><i class="fa-solid fa-bell" aria-hidden="true"></i>
            ${primaVolta ? 'Le novità delle ultime due settimane' : `Novità dalla tua ultima visita (${escapeHtml(giorno(dal))})`}</p>
          <ul class="novita__lista">
            ${voci.slice(0, 10).map(v => `
              <li class="novita__voce">
                <i class="fa-solid ${v.icona}" aria-hidden="true"></i>
                <span class="novita__testo">${v.testo}</span>
                <a class="btn btn--ghost btn--sm" href="${escapeHtml(v.href)}">${v.cta}</a>
              </li>`).join('')}
          </ul>
        </div>
      </div>`;
    box.classList.remove('hidden');
  });
})();
