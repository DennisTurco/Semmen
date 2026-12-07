// Script della pagina reimposta-password.html (spostato fuori dall'HTML per la Content-Security-Policy)
const form          = document.getElementById('reset-form');
const errorEl       = document.getElementById('reset-error');
const successEl     = document.getElementById('reset-success');
const linkWarning   = document.getElementById('link-warning');
const submitBtn     = document.getElementById('reset-submit-btn');
const submitText    = document.getElementById('reset-submit-text');
const submitSpinner = document.getElementById('reset-submit-spinner');

let recoveryReady = false;

if (!SemmenAuth.configured) {
  form.querySelectorAll('input, button').forEach(el => el.disabled = true);
} else {
  // Il link di recupero fa autenticare temporaneamente l'utente e
  // scatena l'evento PASSWORD_RECOVERY: solo allora il form è valido.
  SemmenAuth.client.auth.onAuthStateChange((event) => {
    if (event === 'PASSWORD_RECOVERY') {
      recoveryReady = true;
      linkWarning.classList.add('hidden');
    }
  });

  setTimeout(async () => {
    if (!recoveryReady && !(await SemmenAuth.getSession())) {
      linkWarning.classList.remove('hidden');
      form.querySelectorAll('input, button').forEach(el => el.disabled = true);
    }
  }, 1500);
}

form.addEventListener('submit', async e => {
  e.preventDefault();
  if (!SemmenAuth.configured) return;

  errorEl.textContent = '';

  const password = document.getElementById('reset-password').value;
  const confirm   = document.getElementById('reset-password-confirm').value;

  if (password !== confirm) {
    errorEl.textContent = 'Le due password non coincidono.';
    return;
  }

  submitBtn.disabled = true;
  submitText.textContent = 'Salvataggio...';
  submitSpinner.classList.remove('hidden');

  const { error } = await SemmenAuth.client.auth.updateUser({ password });

  if (error) {
    errorEl.textContent = error.message;
    submitBtn.disabled = false;
    submitText.textContent = 'Salva Nuova Password';
    submitSpinner.classList.add('hidden');
    return;
  }

  form.classList.add('hidden');
  successEl.classList.remove('hidden');
});
