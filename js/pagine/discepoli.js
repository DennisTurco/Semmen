// Script della pagina discepoli.html (spostato fuori dall'HTML per la Content-Security-Policy)
const container = document.getElementById('discepoli-container');

function renderGradi(gradi) {
  const totale = gradi.reduce((n, g) => n + (g.membri || []).length, 0);

  if (totale === 0) {
    container.innerHTML = `<div class="discepoli-empty">
      Nessun discepolo catalogato.<br>Aggiungili dal <a href="pannello.html">Pannello</a>.
    </div>`;
    return;
  }

  container.innerHTML = gradi.map(g => {
    const membri = (g.membri || []);
    if (membri.length === 0) return '';
    return `
      <div class="grado-section" data-reveal>
        <div class="grado-section__header">
          <span class="grado-section__simbolo">${g.simbolo || ''}</span>
          <span class="grado-section__nome">${g.grado}</span>
        </div>
        <div class="grado-section__membri">
          ${membri.map(m => `
            <div class="membro-chip">
              <span>${m.userId ? `<a class="link-profilo" href="profilo.html?id=${m.userId}">${escapeHtml(m.nome)}</a>` : m.nome}</span>
              ${m.nota ? `<span class="membro-chip__nota">${m.nota}</span>` : ''}
            </div>
          `).join('')}
        </div>
      </div>`;
  }).join('');
}

// Raggruppa le righe piatte della tabella `discepoli` (con grado e
// profilo collegato via join) per grado, in ordine di rango.
// Il nome mostrato è dinamico: se la riga ha un profilo collegato
// (user_id), si usa il suo username/full_name aggiornato; altrimenti
// si usa il nome statico salvato sul discepolo.
function groupBySupabaseRows(rows) {
  const sorted = rows.slice().sort((a, b) => (a.gradi?.ordine ?? 99) - (b.gradi?.ordine ?? 99));
  const groups = [];
  const index = {};
  sorted.forEach(r => {
    const gradoNome = r.gradi ? r.gradi.nome : 'Senza Grado';
    if (!(gradoNome in index)) {
      index[gradoNome] = groups.length;
      groups.push({ grado: gradoNome, simbolo: r.gradi ? r.gradi.simbolo : '', membri: [] });
    }
    const nome = r.profiles ? (r.profiles.username || r.profiles.full_name || r.nome) : r.nome;
    groups[index[gradoNome]].membri.push({ nome, nota: r.nota, userId: r.user_id });
  });
  return groups;
}

async function loadClassifica(profile) {
  const { data, error } = await SemmenAuth.db().rpc('classifica');
  if (error || !data || !data.length) return;

  const medaglie = ['🥇', '🥈', '🥉'];
  document.getElementById('classifica-lista').innerHTML = data.map((c, i) => `
    <li class="classifica__riga${c.user_id === profile.id ? ' classifica__riga--io' : ''}">
      <span class="classifica__pos">${medaglie[i] || i + 1}</span>
      <span class="classifica__nome">
        <a class="link-profilo" href="profilo.html?id=${c.user_id}">${escapeHtml(c.display_name)}</a>${c.user_id === profile.id ? ' <em>(tu)</em>' : ''}
        ${c.grado_nome ? `<small>${escapeHtml((c.grado_simbolo ? c.grado_simbolo + ' ' : '') + c.grado_nome)}</small>` : ''}
      </span>
      <span class="classifica__punti">${c.punti}</span>
    </li>`).join('');
  document.getElementById('classifica').classList.remove('hidden');
}

(async function init() {
  // Elenco visibile solo a Compagno/Editor/Admin.
  const profile = await SemmenAuth.requireRole(['admin', 'editor', 'compagno']);
  if (!profile) return;

  loadClassifica(profile);

  if (SemmenAuth.configured) {
    const { data, error } = await SemmenAuth.db()
      .from('discepoli')
      .select('nome, nota, user_id, gradi(nome, simbolo, ordine), profiles(username, full_name)');

    if (!error && data && data.length > 0) {
      renderGradi(groupBySupabaseRows(data));
      return;
    }
  }
  // Fallback: dati statici di js/config.js
  renderGradi(CONFIG.discepoli || []);
})();
