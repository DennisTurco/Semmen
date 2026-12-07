// Script della pagina registrati.html (spostato fuori dall'HTML per la Content-Security-Policy)
const form          = document.getElementById('signup-form');
const errorEl       = document.getElementById('signup-error');
const successEl     = document.getElementById('signup-success');
const submitBtn     = document.getElementById('signup-submit-btn');
const submitText    = document.getElementById('signup-submit-text');
const submitSpinner = document.getElementById('signup-submit-spinner');

if (!SemmenAuth.configured) {
  document.getElementById('config-warning').classList.remove('hidden');
  form.querySelectorAll('input, button').forEach(el => el.disabled = true);
}

/* ── Link di invito ─────────────────────────────────────────
   Lo username di chi invita viaggia nei metadati della
   registrazione: è il trigger handle_new_user a collegarlo al
   profilo, ignorandolo se non corrisponde a nessun utente. */
let invitante = new URLSearchParams(location.search).get('invito');
if (invitante && !/^[a-zA-Z0-9_.]{3,24}$/.test(invitante)) invitante = null;

if (invitante && SemmenAuth.configured) {
  // username_disponibile = false vuol dire che lo username esiste
  SemmenAuth.db().rpc('username_disponibile', { check_username: invitante }).then(({ data, error }) => {
    if (error || data !== false) { invitante = null; return; }
    const banner = document.getElementById('invito-banner');
    banner.textContent = `Sei stato invitato da ${invitante}. Benvenuto alle porte dell'Ordine.`;
    banner.classList.remove('hidden');
  });
}

/* ── Controllo disponibilità username in tempo reale ─────── */
const usernameInput = document.getElementById('signup-username');
const usernameHint  = document.getElementById('username-hint');
const usernameHintDefault = usernameHint.textContent;
let usernameCheckToken = 0;
let usernameDisponibile = null;

usernameInput.addEventListener('input', () => {
  const value = usernameInput.value.trim();
  usernameDisponibile = null;

  if (!SemmenAuth.configured || !value) {
    usernameHint.textContent = usernameHintDefault;
    usernameHint.style.color = '';
    return;
  }
  if (!/^[a-zA-Z0-9_.]{3,24}$/.test(value)) {
    usernameHint.textContent = usernameHintDefault;
    usernameHint.style.color = '';
    return;
  }

  const myToken = ++usernameCheckToken;
  usernameHint.textContent = 'Controllo disponibilità...';
  usernameHint.style.color = '';

  clearTimeout(usernameInput._debounce);
  usernameInput._debounce = setTimeout(async () => {
    const { data, error } = await SemmenAuth.db().rpc('username_disponibile', { check_username: value });
    if (myToken !== usernameCheckToken) return; // l'utente ha già digitato altro

    if (error) {
      usernameHint.textContent = usernameHintDefault;
      usernameHint.style.color = '';
      return;
    }
    usernameDisponibile = data;
    usernameHint.textContent = data ? '✓ Username disponibile' : '✗ Username già in uso';
    usernameHint.style.color = data ? 'var(--gold)' : 'var(--crimson-bright)';
  }, 450);
});

form.addEventListener('submit', async e => {
  e.preventDefault();
  if (!SemmenAuth.configured) return;

  errorEl.textContent = '';

  if (usernameDisponibile === false) {
    errorEl.textContent = 'Scegli un username disponibile.';
    return;
  }

  submitBtn.disabled = true;
  submitText.textContent = 'Registrazione in corso...';
  submitSpinner.classList.remove('hidden');

  const nome     = document.getElementById('signup-nome').value.trim();
  const username = document.getElementById('signup-username').value.trim();
  const email    = document.getElementById('signup-email').value.trim();
  const password = document.getElementById('signup-password').value;

  const { error } = await SemmenAuth.client.auth.signUp({
    email, password,
    options: {
      data: { full_name: nome, username, ...(invitante ? { invitato_da: invitante } : {}) },
      emailRedirectTo: `${location.origin}${location.pathname.replace(/registrati\.html$/, 'login.html')}`,
    },
  });

  if (error) {
    errorEl.textContent = error.message;
    submitBtn.disabled = false;
    submitText.textContent = 'Registrati';
    submitSpinner.classList.add('hidden');
    return;
  }

  form.classList.add('hidden');
  successEl.classList.remove('hidden');
});
