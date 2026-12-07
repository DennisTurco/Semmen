// Script della pagina login.html (spostato fuori dall'HTML per la Content-Security-Policy)
const form         = document.getElementById('login-form');
const errorEl      = document.getElementById('login-error');
const submitBtn    = document.getElementById('login-submit-btn');
const submitText   = document.getElementById('login-submit-text');
const submitSpinner = document.getElementById('login-submit-spinner');

if (!SemmenAuth.configured) {
  document.getElementById('config-warning').classList.remove('hidden');
  form.querySelectorAll('input, button').forEach(el => el.disabled = true);
}

// Se già loggato, vai dritto all'account
// Se già loggato E il profilo si carica correttamente, salta al redirect
// (o account.html). Se la sessione c'è ma il profilo no, si resta sul
// login invece di rimbalzare: evita un loop infinito con account.html
// quando lo schema "semmen" non è ancora esposto o il profilo manca.
(async () => {
  if (!SemmenAuth.configured) return;
  const session = await SemmenAuth.getSession();
  if (!session) return;
  const profile = await SemmenAuth.getProfile();
  if (!profile) return;

  const params = new URLSearchParams(location.search);
  location.href = params.get('redirect') || 'account.html';
})();

form.addEventListener('submit', async e => {
  e.preventDefault();
  if (!SemmenAuth.configured) return;

  errorEl.textContent = '';
  submitBtn.disabled = true;
  submitText.textContent = 'Accesso in corso...';
  submitSpinner.classList.remove('hidden');

  const email    = document.getElementById('login-email').value.trim();
  const password = document.getElementById('login-password').value;

  const { error } = await SemmenAuth.client.auth.signInWithPassword({ email, password });

  if (error) {
    errorEl.textContent = error.message === 'Invalid login credentials'
      ? 'Email o password errati.'
      : error.message;
    submitBtn.disabled = false;
    submitText.textContent = 'Accedi';
    submitSpinner.classList.add('hidden');
    return;
  }

  const params = new URLSearchParams(location.search);
  location.href = params.get('redirect') || 'account.html';
});
