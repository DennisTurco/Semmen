// Script della pagina password-dimenticata.html (spostato fuori dall'HTML per la Content-Security-Policy)
const form          = document.getElementById('forgot-form');
const errorEl       = document.getElementById('forgot-error');
const successEl     = document.getElementById('forgot-success');
const submitBtn     = document.getElementById('forgot-submit-btn');
const submitText    = document.getElementById('forgot-submit-text');
const submitSpinner = document.getElementById('forgot-submit-spinner');

if (!SemmenAuth.configured) {
  document.getElementById('config-warning').classList.remove('hidden');
  form.querySelectorAll('input, button').forEach(el => el.disabled = true);
}

form.addEventListener('submit', async e => {
  e.preventDefault();
  if (!SemmenAuth.configured) return;

  errorEl.textContent = '';
  submitBtn.disabled = true;
  submitText.textContent = 'Invio in corso...';
  submitSpinner.classList.remove('hidden');

  const email = document.getElementById('forgot-email').value.trim();
  const redirectTo = `${location.origin}${location.pathname.replace(/password-dimenticata\.html$/, 'reimposta-password.html')}`;

  const { error } = await SemmenAuth.client.auth.resetPasswordForEmail(email, { redirectTo });

  if (error) {
    errorEl.textContent = error.message;
    submitBtn.disabled = false;
    submitText.textContent = 'Invia Link di Recupero';
    submitSpinner.classList.add('hidden');
    return;
  }

  form.classList.add('hidden');
  successEl.classList.remove('hidden');
});
