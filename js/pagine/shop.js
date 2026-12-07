// Script della pagina shop.html (spostato fuori dall'HTML per la Content-Security-Policy)
// Testi hero dallo shop config
if (CONFIG.shop) {
  if (CONFIG.shop.title)       document.getElementById('shop-title').textContent        = CONFIG.shop.title;
  if (CONFIG.shop.subtitle)    document.getElementById('shop-subtitle').textContent     = CONFIG.shop.subtitle;
  if (CONFIG.shop.description) document.getElementById('shop-description').innerHTML    = CONFIG.shop.description;
  if (CONFIG.shop.badge)       document.getElementById('shop-badge').textContent        = CONFIG.shop.badge;
  if (CONFIG.shop.sectionLabel) document.getElementById('shop-section-label').textContent = CONFIG.shop.sectionLabel;
  if (CONFIG.shop.sectionTitle) document.getElementById('shop-section-title').textContent = CONFIG.shop.sectionTitle;
  if (CONFIG.shop.sectionSubtitle) document.getElementById('shop-section-subtitle').textContent = CONFIG.shop.sectionSubtitle;
}

// Prodotti: dalla tabella Supabase `prodotti` (gestita dal Pannello).
// L'elenco statico serve solo se Supabase non è configurato o la
// tabella non è ancora stata creata (migrazione 009).
const grid = document.getElementById('shop-grid');
const PRODOTTI_RISERVA = [
  { icon: '', image: 'img/shop/pene-tappo.jpeg', name: 'Tappo Pene', description: 'È un tappo pene. Si può montare sulle bottiglie delle bibite. Permette la fuoriuscita del liquido dalla punta. Articolo stampato con filamenti Semmici allo stato Tofu', price: '4€', available: true },
  { icon: '👕', name: 'T-Shirt del Semmen', description: 'Indossa il sigillo della Setta con orgoglio. Cotone sacro al 100% imbevuto di Semmen allo stato Tofu.', price: 'TBD', available: false },
  { icon: '🖨️', name: 'Indulgenza', description: 'Indulgenza ufficiale del Sacro Ordine del Semmen prodotta da fratello Giorgio.', price: 'TBD', available: false },
  { icon: '📿', name: 'Amuleto del Semmen', description: 'Non è un semplice portachiavi, è una reliquia protettiva per i fedeli. Allontana gli eretici. Stampata in 3d sicuramente non dalla stampante del fratello Fra. Vengono usati filamenti Semmici allo stato Tofu', price: 'TBD', available: false },
];
let products = [];

// catalogo_shop() dice quali prodotti esistono e in che ordine (anche
// quelli riservati); la select sulla tabella restituisce solo quelli
// che chi guarda può vedere (RLS). Un riservato non visibile diventa
// un riquadro censurato.
async function loadProducts() {
  if (SemmenAuth.configured) {
    const [{ data: catalogo, error }, { data: visibili }] = await Promise.all([
      SemmenAuth.db().rpc('catalogo_shop'),
      SemmenAuth.db().from('prodotti').select('*'),
    ]);
    if (!error && catalogo) {
      return catalogo.map(c => {
        const p = (visibili || []).find(x => x.id === c.id);
        if (!p) return { censored: true };
        return {
          icon: p.icona, image: p.immagine, name: p.nome, reserved: p.riservato,
          description: p.descrizione || '', price: p.prezzo, available: p.disponibile,
        };
      });
    }
    console.error('[Shop] catalogo:', error);
  }
  return PRODOTTI_RISERVA;
}

function censoredCard(isLogged) {
  return `
    <div class="feature-card feature-card--censurato" data-reveal style="cursor:default;">
      <span class="feature-card__icon"><i class="fa-solid fa-lock" aria-hidden="true"></i></span>
      <h3 class="feature-card__title">Reliquia Riservata</h3>
      <p class="censura" aria-hidden="true"><span></span><span></span><span></span></p>
      <p class="feature-card__desc">
        Questo oggetto è custodito per i soli membri dell'Ordine.
        Visibile dal grado di Compagno in su.
      </p>
      ${isLogged
        ? `<a href="candidatura.html" class="btn btn--outline" style="width:100%;margin-top:1rem;justify-content:center;">Candidati alla Setta</a>`
        : `<a href="login.html?redirect=shop.html" class="btn btn--outline" style="width:100%;margin-top:1rem;justify-content:center;">Accedi</a>`}
    </div>`;
}

async function renderProducts() {
  const isLogged = SemmenAuth.configured && !!(await SemmenAuth.getProfile());
  grid.innerHTML = products.map((p, i) => p.censored ? censoredCard(isLogged) : `
    <div class="feature-card" data-reveal style="cursor:default;">
      ${p.reserved ? `<span class="feature-card__riservato"><i class="fa-solid fa-lock" aria-hidden="true"></i> Riservato alla Setta</span>` : ''}
      ${p.image ? `<img class="feature-card__image" src="${escapeHtml(p.image)}" alt="${escapeHtml(p.name)}">` : `<span class="feature-card__icon">${escapeHtml(p.icon || '🛍️')}</span>`}
      <h3 class="feature-card__title">${escapeHtml(p.name)}</h3>
      <p class="feature-card__desc">${escapeHtml(p.description)}</p>
      ${p.price ? `<p style="margin-top:0.75rem;font-family:var(--font-mono);font-size:0.8rem;color:var(--gold);letter-spacing:0.1em;">${escapeHtml(p.price)}</p>` : ''}
      <button
        type="button"
        class="btn btn--primary order-btn"
        style="width:100%;margin-top:1rem;"
        data-product-index="${i}"
        ${p.available === false ? 'disabled' : ''}
      >${p.available === false ? 'Non disponibile' : 'Richiedi acquisto'}</button>
    </div>
  `).join('') || `<p style="text-align:center;color:var(--text-muted);grid-column:1/-1;">Il catalogo è vuoto, per ora.</p>`;

  grid.querySelectorAll('.order-btn').forEach(btn => {
    btn.addEventListener('click', () => openOrderModal(products[Number(btn.dataset.productIndex)]));
  });
}

loadProducts().then(list => { products = list; renderProducts(); });

if (SemmenAuth.configured) {
  SemmenAuth.getProfile().then(profile => {
    if (profile && (profile.role === 'admin' || profile.role === 'editor')) {
      document.getElementById('shop-gestisci').classList.remove('hidden');
    }
  });
}

/* ── Modal richiesta acquisto ─────────────────────────────── */
const orderModal      = document.getElementById('order-modal');
const orderForm       = document.getElementById('order-form');
const orderProductName = document.getElementById('order-product-name');
const orderSubmitBtn  = document.getElementById('order-submit-btn');
const orderSubmitText = document.getElementById('order-submit-text');
const orderSubmitSpinner = document.getElementById('order-submit-spinner');
const orderError      = document.getElementById('order-error');
const orderSuccess    = document.getElementById('order-success');

let selectedProduct = null;

function openOrderModal(product) {
  selectedProduct = product;
  orderProductName.textContent = `${product.name}${product.price ? ' — ' + product.price : ''}`;
  orderForm.reset();
  orderForm.classList.remove('hidden');
  orderSuccess.classList.add('hidden');
  orderError.textContent = '';
  orderSubmitBtn.disabled = false;
  orderSubmitText.textContent = 'Conferma Richiesta';
  orderSubmitSpinner.classList.add('hidden');
  orderModal.classList.remove('hidden');
}

function closeOrderModal() {
  orderModal.classList.add('hidden');
  selectedProduct = null;
}

document.getElementById('order-modal-close').addEventListener('click', closeOrderModal);
orderModal.addEventListener('click', e => {
  if (e.target === orderModal) closeOrderModal();
});

orderForm.addEventListener('submit', async e => {
  e.preventDefault();
  if (!selectedProduct) return;

  const fd = new FormData(orderForm);
  const data = Object.fromEntries(fd.entries());

  orderSubmitBtn.disabled = true;
  orderSubmitText.textContent = 'Trasmissione in corso...';
  orderSubmitSpinner.classList.remove('hidden');
  orderError.textContent = '';

  const templateParams = {
    to_email:    CONFIG.email.recipient,
    subject:     `${CONFIG.email.shopSubjectPrefix} ${selectedProduct.name}`,
    message:
      `Nuova richiesta di acquisto\n\n` +
      `Prodotto: ${selectedProduct.name}\n` +
      `Prezzo: ${selectedProduct.price || 'N/D'}\n\n` +
      `Nome: ${data.nome}\n` +
      `Email: ${data.email}\n` +
      `Telefono: ${data.telefono || 'N/D'}\n` +
      `Quantità: ${data.quantita || 1}\n` +
      `Note: ${data.note || 'N/D'}\n\n` +
      `Data richiesta: ${new Date().toLocaleString('it-IT')}`,
    // Campi del modello generico (supabase/functions/semmen-notifica/modello-emailjs.html)
    etichetta:   'Nuova richiesta di acquisto',
    titolo:      selectedProduct.name,
    sottotitolo: new Date().toLocaleString('it-IT'),
    prodotto:    selectedProduct.name,
    prezzo:      selectedProduct.price || 'N/D',
    nome:        data.nome,
    email:       data.email,
    telefono:    data.telefono || 'N/D',
    quantita:    data.quantita || 1,
    note:        data.note || 'N/D',
    data_richiesta: new Date().toLocaleString('it-IT'),
  };

  const isUnset = id => !id || id.startsWith('__');
  const shopTemplateId = isUnset(CONFIG.email.shopTemplateId)
    ? CONFIG.email.templateId
    : CONFIG.email.shopTemplateId;

  if (!CONFIG.email.publicKey || CONFIG.email.publicKey.startsWith('__')) {
    // Modalità demo: nessuna configurazione EmailJS presente
    await new Promise(resolve => setTimeout(resolve, 1200));
    orderForm.classList.add('hidden');
    orderSuccess.classList.remove('hidden');
    return;
  }

  try {
    emailjs.init(CONFIG.email.publicKey);
    await emailjs.send(CONFIG.email.serviceId, shopTemplateId, templateParams);

    orderForm.classList.add('hidden');
    orderSuccess.classList.remove('hidden');
  } catch (err) {
    console.error('[Shop] EmailJS error:', err);
    orderSubmitBtn.disabled = false;
    orderSubmitText.textContent = 'Conferma Richiesta';
    orderSubmitSpinner.classList.add('hidden');
    orderError.textContent = `Errore di trasmissione: ${err.text || err.message || 'Sconosciuto'}. Riprova più tardi.`;
  }
});
