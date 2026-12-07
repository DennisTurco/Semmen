/**
 * push.js — notifiche sul telefono (Web Push)
 *
 * Ogni dispositivo si iscrive per conto suo (tabella semmen.push_iscrizioni,
 * migrazione 018) e sceglie gli argomenti: nuovi eventi, D&D (capitoli,
 * promemoria sessione, "tocca a te" nell'iniziativa). Le notifiche le manda
 * la Edge Function semmen-notifica; sw.js le mostra.
 *
 * - Pagina Account: SemmenPush.monta(elemento) disegna la sezione.
 * - Le altre pagine: main.js carica questo file solo se il permesso è già
 *   dato, e sincronizza() ricollega il dispositivo all'utente entrato
 *   (serve se sullo stesso browser entra un'altra persona, o se il browser
 *   ha rinnovato l'iscrizione).
 */
const SemmenPush = (function () {
  const CHIAVE_LOCALE = 'semmen_push';
  const chiavePubblica = () => {
    const k = (typeof CONFIG !== 'undefined' && CONFIG.push && CONFIG.push.vapidPublicKey) || '';
    return k && !k.startsWith('__') ? k : '';
  };
  const supportato = () => 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;
  const iPhoneNonInstallato = () => /iPhone|iPad|iPod/.test(navigator.userAgent)
    && !(window.matchMedia('(display-mode: standalone)').matches || navigator.standalone);

  const leggiLocale = () => { try { return JSON.parse(localStorage.getItem(CHIAVE_LOCALE)) || {}; } catch (_) { return {}; } };
  const scriviLocale = v => { try { localStorage.setItem(CHIAVE_LOCALE, JSON.stringify(v)); } catch (_) { /* niente storage */ } };

  function base64InByte(b64) {
    const pad = '='.repeat((4 - (b64.length % 4)) % 4);
    const raw = atob((b64 + pad).replace(/-/g, '+').replace(/_/g, '/'));
    return Uint8Array.from(raw, c => c.charCodeAt(0));
  }

  function nomeDispositivo() {
    const ua = navigator.userAgent;
    const so = /Android/.test(ua) ? 'Android' : /iPhone|iPad|iPod/.test(ua) ? 'iPhone/iPad'
      : /Windows/.test(ua) ? 'Windows' : /Mac OS/.test(ua) ? 'Mac' : /Linux/.test(ua) ? 'Linux' : 'Dispositivo';
    const br = /Edg\//.test(ua) ? 'Edge' : /Firefox\//.test(ua) ? 'Firefox' : /Chrome\//.test(ua) ? 'Chrome'
      : /Safari\//.test(ua) ? 'Safari' : 'browser';
    return `${so} · ${br}`;
  }

  async function iscrizioneAttuale() {
    if (!supportato()) return null;
    const reg = await navigator.serviceWorker.getRegistration();
    return reg ? reg.pushManager.getSubscription() : null;
  }

  async function registraSulServer(sub, pref) {
    const j = sub.toJSON();
    const { error } = await SemmenAuth.db().rpc('push_registra', {
      p_endpoint: j.endpoint, p_p256dh: j.keys.p256dh, p_auth: j.keys.auth,
      p_eventi: pref.eventi !== false, p_dnd: pref.dnd !== false, p_dispositivo: nomeDispositivo(),
    });
    if (error) throw error;
    const sessione = await SemmenAuth.getSession();
    scriviLocale({ endpoint: j.endpoint, user: sessione && sessione.user.id, eventi: pref.eventi !== false, dnd: pref.dnd !== false });
  }

  async function attiva(pref) {
    if (!supportato()) throw new Error('Questo browser non supporta le notifiche.');
    if (!chiavePubblica()) throw new Error('Le notifiche non sono ancora state configurate sul sito.');
    const permesso = await Notification.requestPermission();
    if (permesso !== 'granted') throw new Error('Permesso negato: puoi riattivarlo dalle impostazioni del browser per questo sito.');
    const reg = await navigator.serviceWorker.register('sw.js');
    await navigator.serviceWorker.ready;
    let sub = await reg.pushManager.getSubscription();
    if (!sub) sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: base64InByte(chiavePubblica()) });
    await registraSulServer(sub, pref);
  }

  async function disattiva() {
    const sub = await iscrizioneAttuale();
    if (sub) {
      await SemmenAuth.db().rpc('push_rimuovi', { p_endpoint: sub.endpoint });
      await sub.unsubscribe();
    }
    scriviLocale({});
  }

  // A ogni apertura: se il dispositivo è iscritto ma risulta di un altro
  // utente o con un indirizzo diverso, lo si registra di nuovo
  async function sincronizza() {
    if (!supportato() || Notification.permission !== 'granted' || !SemmenAuth.configured) return;
    const [sub, sessione] = await Promise.all([iscrizioneAttuale(), SemmenAuth.getSession()]);
    if (!sub || !sessione) return;
    const loc = leggiLocale();
    if (loc.endpoint === sub.endpoint && loc.user === sessione.user.id) return;
    try { await registraSulServer(sub, loc); } catch (err) { console.warn('[push] sincronizzazione:', err.message); }
  }

  /* ── Sezione nella pagina Account ─────────────────────────────── */
  async function monta(el) {
    if (!el) return;
    await sincronizza();
    const disegna = async () => {
      if (!supportato()) {
        el.innerHTML = `<p class="form-hint">${iPhoneNonInstallato()
          ? 'Su iPhone e iPad le notifiche arrivano solo dall\'app: installa il sito nella schermata Home (Condividi → Aggiungi a Home) e apri questa pagina da lì.'
          : 'Questo browser non supporta le notifiche.'}</p>`;
        return;
      }
      if (!chiavePubblica()) {
        el.innerHTML = '<p class="form-hint">Le notifiche sul telefono non sono ancora attive sul sito.</p>';
        return;
      }
      const sub = await iscrizioneAttuale();
      const attivo = !!sub && Notification.permission === 'granted';
      const loc = leggiLocale();
      el.innerHTML = `
        <p class="form-hint">${attivo
          ? 'Questo dispositivo riceve le notifiche. Ogni telefono o computer si attiva per conto suo.'
          : Notification.permission === 'denied'
            ? 'Le notifiche sono bloccate per questo sito: riattivale dalle impostazioni del browser, poi torna qui.'
            : 'Ricevi un avviso su questo dispositivo, anche a sito chiuso.'}</p>
        <label class="form-checkbox" style="margin-top:0.75rem;">
          <input type="checkbox" data-push-pref="eventi" ${loc.eventi === false ? '' : 'checked'}>
          <span class="form-checkbox__label">Nuovi eventi della Setta</span>
        </label>
        <label class="form-checkbox" style="margin-top:0.5rem;">
          <input type="checkbox" data-push-pref="dnd" ${loc.dnd === false ? '' : 'checked'}>
          <span class="form-checkbox__label">D&amp;D: nuovi capitoli, promemoria della sessione, il tuo turno in combattimento</span>
        </label>
        <div style="margin-top:1rem;display:flex;gap:0.5rem;flex-wrap:wrap;">
          ${attivo
            ? '<button type="button" class="btn btn--ghost" data-push="prova">Manda una prova</button><button type="button" class="btn btn--outline" data-push="off">Disattiva su questo dispositivo</button>'
            : `<button type="button" class="btn btn--primary" data-push="on" ${Notification.permission === 'denied' ? 'disabled' : ''}>Attiva le notifiche</button>`}
        </div>`;

      const pref = () => Object.fromEntries([...el.querySelectorAll('[data-push-pref]')].map(c => [c.dataset.pushPref, c.checked]));
      el.querySelectorAll('[data-push-pref]').forEach(c => c.addEventListener('change', async () => {
        if (!attivo) return;   // senza iscrizione le scelte valgono al momento dell'attivazione
        try { await registraSulServer(sub, pref()); showToast('Preferenze salvate.'); }
        catch (err) { c.checked = !c.checked; showToast(err.message, 'error'); }
      }));
      el.querySelector('[data-push="on"]')?.addEventListener('click', async e => {
        const btn = e.currentTarget;
        btn.disabled = true;
        try { await attiva(pref()); showToast('Notifiche attive su questo dispositivo.'); }
        catch (err) { showToast(err.message, 'error'); }
        disegna();
      });
      el.querySelector('[data-push="off"]')?.addEventListener('click', async () => {
        try { await disattiva(); showToast('Notifiche disattivate su questo dispositivo.'); }
        catch (err) { showToast(err.message, 'error'); }
        disegna();
      });
      el.querySelector('[data-push="prova"]')?.addEventListener('click', async e => {
        const btn = e.currentTarget;
        btn.disabled = true;
        const { data, error } = await SemmenAuth.client.functions.invoke('semmen-notifica', { body: { prova_push: true } });
        btn.disabled = false;
        if (error) { showToast('Prova non riuscita: la funzione delle notifiche è aggiornata?', 'error'); return; }
        showToast(data && data.push ? 'Inviata: dovrebbe arrivare tra pochi secondi.' : 'Nessun dispositivo raggiunto.', data && data.push ? 'info' : 'error');
      });
    };
    disegna();
  }

  return { supportato, attiva, disattiva, sincronizza, monta };
})();

if (typeof document !== 'undefined' && !document.getElementById('push-notifiche')) {
  // Pagine diverse da Account: solo la sincronizzazione silenziosa
  SemmenPush.sincronizza();
}
