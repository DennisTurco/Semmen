/**
 * dnd-common.js — costanti e helper condivisi da dnd.html e dnd-scheda.html
 * (regole D&D 5e, markdown, upload immagini, nomi dei giocatori).
 */

const DND = (function () {
  const CARATTERISTICHE = [
    { key: 'forza',        label: 'Forza',        abbr: 'FOR' },
    { key: 'destrezza',    label: 'Destrezza',    abbr: 'DES' },
    { key: 'costituzione', label: 'Costituzione', abbr: 'COS' },
    { key: 'intelligenza', label: 'Intelligenza', abbr: 'INT' },
    { key: 'saggezza',     label: 'Saggezza',     abbr: 'SAG' },
    { key: 'carisma',      label: 'Carisma',      abbr: 'CAR' },
  ];

  const ABILITA = [
    { key: 'acrobazia',          label: 'Acrobazia',          car: 'destrezza' },
    { key: 'addestrare_animali', label: 'Addestrare Animali', car: 'saggezza' },
    { key: 'arcano',             label: 'Arcano',             car: 'intelligenza' },
    { key: 'atletica',           label: 'Atletica',           car: 'forza' },
    { key: 'furtivita',          label: 'Furtività',          car: 'destrezza' },
    { key: 'indagare',           label: 'Indagare',           car: 'intelligenza' },
    { key: 'inganno',            label: 'Inganno',            car: 'carisma' },
    { key: 'intimidire',         label: 'Intimidire',         car: 'carisma' },
    { key: 'intrattenere',       label: 'Intrattenere',       car: 'carisma' },
    { key: 'intuizione',         label: 'Intuizione',         car: 'saggezza' },
    { key: 'medicina',           label: 'Medicina',           car: 'saggezza' },
    { key: 'natura',             label: 'Natura',             car: 'intelligenza' },
    { key: 'percezione',         label: 'Percezione',         car: 'saggezza' },
    { key: 'persuasione',        label: 'Persuasione',        car: 'carisma' },
    { key: 'rapidita_di_mano',   label: 'Rapidità di Mano',   car: 'destrezza' },
    { key: 'religione',          label: 'Religione',          car: 'intelligenza' },
    { key: 'sopravvivenza',      label: 'Sopravvivenza',      car: 'saggezza' },
    { key: 'storia',             label: 'Storia',             car: 'intelligenza' },
  ];

  const STATI = {
    attivo:   { label: 'In viaggio', icon: 'fa-person-walking' },
    caduto:   { label: 'Caduto',     icon: 'fa-skull' },
    ritirato: { label: 'Ritirato',   icon: 'fa-house-chimney' },
    disperso: { label: 'Disperso',   icon: 'fa-question' },
  };

  const mod = score => Math.floor(((Number(score) || 10) - 10) / 2);
  const fmtMod = n => (n >= 0 ? `+${n}` : `${n}`);
  const bonusCompetenza = pg => pg.bonus_competenza ?? (2 + Math.floor(((pg.livello || 1) - 1) / 4));

  /* ── Indice dei collegamenti [[Nome]] ───────────────────────
     Ogni testo markdown può citare un'altra voce della campagna con
     [[Nome]] (o [[Nome|testo mostrato]]): personaggi della compagnia,
     personaggi incontrati, creature, luoghi della mappa, capitoli e
     avvenimenti della cronologia. L'indice si carica una volta per
     campagna con caricaIndice(). */
  const TIPI_LINK = {
    pg:        { label: 'Scheda',       icon: 'fa-user-shield' },
    incontro:  { label: 'Personaggio',  icon: 'fa-masks-theater' },
    nemico:    { label: 'Bestiario',    icon: 'fa-dragon' },
    luogo:     { label: 'Luogo',        icon: 'fa-location-dot' },
    capitolo:  { label: 'Capitolo',     icon: 'fa-scroll' },
    tempo:     { label: 'Cronologia',   icon: 'fa-timeline' },
  };
  let indice = [];
  const norm = s => String(s || '').trim().toLowerCase();

  async function caricaIndice(campagnaId) {
    const sb = SemmenAuth.db();
    const base = `dnd.html#${campagnaId}`;
    const ok = r => (r && !r.error ? r.data || [] : []);
    const [pg, comp, cap, mappe, tempo] = await Promise.all([
      sb.from('dnd_personaggi').select('id, nome').eq('campagna_id', campagnaId),
      sb.from('dnd_compendio').select('id, nome, tipo').eq('campagna_id', campagnaId),
      sb.from('dnd_capitoli').select('id, titolo, sessione, contenuto').eq('campagna_id', campagnaId),
      sb.from('dnd_mappe').select('id, dnd_mappa_punti(id, titolo)').eq('campagna_id', campagnaId),
      sb.from('dnd_cronologia').select('id, titolo').eq('campagna_id', campagnaId),
    ]);
    indice = [
      ...ok(pg).map(x => ({ tipo: 'pg', id: x.id, nome: x.nome, href: `dnd-scheda.html#${x.id}` })),
      ...ok(comp).map(x => ({ tipo: x.tipo === 'nemico' ? 'nemico' : 'incontro', id: x.id, nome: x.nome,
        href: `${base}/${x.tipo === 'nemico' ? 'bestiario' : 'personaggi'}/${x.id}` })),
      ...ok(mappe).flatMap(m => (m.dnd_mappa_punti || []).map(x => ({ tipo: 'luogo', id: x.id, nome: x.titolo, mappa: m.id, href: `${base}/mappa/${x.id}` }))),
      ...ok(cap).map(x => ({ tipo: 'capitolo', id: x.id, nome: x.titolo, sessione: x.sessione, testo: x.contenuto || '', href: `${base}/cronaca/${x.id}` })),
      ...ok(tempo).map(x => ({ tipo: 'tempo', id: x.id, nome: x.titolo, href: `${base}/cronologia/${x.id}` })),
    ];
    return indice;
  }

  const trova = nome => indice.find(x => norm(x.nome) === norm(nome));

  // Capitoli che citano un nome: con [[Nome]] oppure semplicemente per esteso
  function citatoIn(nome, escludiId) {
    const n = norm(nome);
    if (n.length < 3) return [];
    return indice.filter(x => x.tipo === 'capitolo' && x.id !== escludiId && norm(x.testo).includes(n));
  }

  function htmlCitatoIn(nome, escludiId) {
    const caps = citatoIn(nome, escludiId);
    if (!caps.length) return '';
    return `<div class="dnd-citato">
      <p class="dnd-citato__label"><i class="fa-solid fa-scroll" aria-hidden="true"></i> Compare nella cronaca</p>
      <ul>${caps.map(c => `<li><a href="${c.href}">${c.sessione != null ? `S${c.sessione} · ` : ''}${escapeHtml(c.nome)}</a></li>`).join('')}</ul>
    </div>`;
  }

  // Voci per il menu "Collega a…" degli editor
  function vociIndice() {
    return indice.slice().sort((a, b) => a.tipo.localeCompare(b.tipo) || a.nome.localeCompare(b.nome))
      .map(x => ({ ...x, tipoLabel: TIPI_LINK[x.tipo].label }));
  }

  // [[Nome]] e [[Nome|testo]] → link (prima del markdown, fuori dai blocchi di codice)
  function sostituisciLink(text) {
    return text.replace(/\[\[([^\]|\n]+)(?:\|([^\]\n]+))?\]\]/g, (_, nome, mostrato) => {
      const voce = trova(nome);
      const etichetta = escapeHtml((mostrato || nome).trim());
      if (!voce) return `<span class="dnd-link dnd-link--mancante" title="Nessuna voce con questo nome">${etichetta}</span>`;
      const t = TIPI_LINK[voce.tipo];
      return `<a class="dnd-link dnd-link--${voce.tipo}" href="${voce.href}" title="${t.label}: ${escapeHtml(voce.nome)}"><i class="fa-solid ${t.icon}" aria-hidden="true"></i>${etichetta}</a>`;
    });
  }

  /* Immagini nel testo con posizione: ![didascalia](url "destra")
     posizioni: sinistra, destra, larga (a tutta larghezza), centro.
     Diventano <figure> con didascalia, il testo scorre accanto. */
  const POSIZIONI = ['sinistra', 'destra', 'larga', 'centro'];
  function figure(html) {
    const tpl = document.createElement('template');
    tpl.innerHTML = html;
    tpl.content.querySelectorAll('img').forEach(img => {
      const pos = norm(img.getAttribute('title'));
      if (!POSIZIONI.includes(pos)) return;
      const fig = document.createElement('figure');
      fig.className = `dnd-fig dnd-fig--${pos}`;
      img.removeAttribute('title');
      img.loading = 'lazy';
      const contenitore = img.parentElement;
      // Se l'immagine è l'unica cosa nel paragrafo, la figura prende il posto del paragrafo
      const solo = contenitore.tagName === 'P' && contenitore.textContent.trim() === '' && contenitore.children.length === 1;
      (solo ? contenitore : img).replaceWith(fig);
      fig.appendChild(img);
      if (img.alt) {
        const cap = document.createElement('figcaption');
        cap.textContent = img.alt;
        fig.appendChild(cap);
      }
    });
    return tpl.innerHTML;
  }

  // Testo markdown dei campi liberi → HTML sicuro (stesse librerie dell'Archivio)
  function md(text) {
    if (!text) return '';
    if (typeof marked === 'undefined' || typeof DOMPurify === 'undefined') {
      return `<p>${sostituisciLink(escapeHtml(text)).replace(/\n/g, '<br>')}</p>`;
    }
    return figure(DOMPurify.sanitize(marked.parse(sostituisciLink(text), { breaks: true })));
  }

  // Bucket pubblico dnd-immagini (migrazione 012)
  async function upload(file) {
    const ext  = (file.name.split('.').pop() || 'jpg').toLowerCase();
    const path = `${crypto.randomUUID()}.${ext}`;
    const storage = SemmenAuth.client.storage.from('dnd-immagini');
    const { error } = await storage.upload(path, file, { upsert: false });
    if (error) return { error };
    return { url: storage.getPublicUrl(path).data.publicUrl };
  }

  // id → nome mostrato, per giocatori e Master (funzione pubblica, solo nomi)
  let nomiCache = null;
  async function nomiUtenti() {
    if (nomiCache) return nomiCache;
    const { data, error } = await SemmenAuth.db().rpc('dnd_nomi_utenti');
    if (error) console.error('[D&D] nomi utenti:', error);
    nomiCache = Object.fromEntries((data || []).map(u => [u.id, u.display_name]));
    return nomiCache;
  }
  function resetNomi() { nomiCache = null; }

  // Elenco completo degli utenti, solo per Editor/Admin (selezione giocatori/Master)
  async function directory() {
    const { data, error } = await SemmenAuth.db().rpc('directory_utenti');
    if (error) { console.error('[D&D] directory_utenti:', error); return []; }
    return data || [];
  }

  const isEditor = profile => !!profile && (profile.role === 'admin' || profile.role === 'editor');

  function formatData(iso) {
    if (!iso) return '';
    const d = new Date(iso);
    return isNaN(d) ? iso : d.toLocaleDateString('it-IT', { day: 'numeric', month: 'long', year: 'numeric' });
  }

  /* ── Tiro di dado: d20 + modificatore, risultato in un toast ──── */
  function tira(label, modificatore) {
    const d20 = 1 + Math.floor(Math.random() * 20);
    const tot = d20 + modificatore;
    const tag = d20 === 20 ? ' — CRITICO!' : d20 === 1 ? ' — Fallimento critico' : '';
    showToast(`🎲 ${label}: ${d20} ${fmtMod(modificatore)} = ${tot}${tag}`, d20 === 1 ? 'error' : 'info');
    return { d20, tot };
  }

  /* ── Lightbox per le immagini della cronaca ─────────────────── */
  function apriLightbox(src, didascalia) {
    let box = document.getElementById('dnd-lightbox');
    if (!box) {
      box = document.createElement('div');
      box.id = 'dnd-lightbox';
      box.className = 'dnd-lightbox';
      box.innerHTML = `
        <button type="button" class="dnd-lightbox__close" aria-label="Chiudi">&times;</button>
        <figure><img alt=""><figcaption></figcaption></figure>`;
      document.body.appendChild(box);
      box.addEventListener('click', e => { if (e.target.tagName !== 'IMG') box.classList.remove('is-open'); });
      document.addEventListener('keydown', e => { if (e.key === 'Escape') box.classList.remove('is-open'); });
    }
    box.querySelector('img').src = src;
    box.querySelector('figcaption').textContent = didascalia || '';
    box.classList.add('is-open');
  }

  return {
    CARATTERISTICHE, ABILITA, STATI, mod, fmtMod, bonusCompetenza, md, upload,
    nomiUtenti, resetNomi, directory, isEditor, formatData, tira, apriLightbox,
    caricaIndice, citatoIn, htmlCitatoIn, vociIndice, TIPI_LINK,
  };
})();
