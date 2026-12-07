// Script della pagina candidatura.html (spostato fuori dall'HTML per la Content-Security-Policy)
// La candidatura è per chi non è ancora membro: serve essere
// registrati (grado "Utente"), chi è già Compagno/Editor/Admin
// non deve ricandidarsi.
(async function gateCandidatura() {
  if (!SemmenAuth.configured) return; // Supabase non configurato: form visibile come prima

  const gate          = document.getElementById('candidatura-gate');
  const formContainer = document.getElementById('form-container');
  const gateTitle      = document.getElementById('gate-title');
  const gateSubtitle    = document.getElementById('gate-subtitle');
  const gateAction     = document.getElementById('gate-action');

  const profile = await SemmenAuth.getProfile();

  if (!profile) {
    gateTitle.textContent    = 'Registrazione Richiesta';
    gateSubtitle.textContent = 'Per presentare la tua candidatura devi prima registrarti sul sito.';
    gateAction.textContent   = 'Registrati';
    gateAction.href          = 'registrati.html';
  } else if (profile.role !== 'utente') {
    gateTitle.textContent    = 'Sei Già un Membro';
    gateSubtitle.textContent = 'Fai già parte della Setta: non serve presentare una nuova candidatura.';
    gateAction.textContent   = 'Vai al tuo Account';
    gateAction.href          = 'account.html';
  } else {
    // grado "utente": può candidarsi. Nome ed email li prendiamo
    // dal profilo, quindi il form non li chiede.
    const identita = document.getElementById('candidato-identita');
    identita.textContent = `Ti candidi come ${profile.full_name || profile.username} (${profile.email}).`;
    identita.classList.remove('hidden');
    return;
  }

  formContainer.classList.add('hidden');
  gate.classList.remove('hidden');
})();
