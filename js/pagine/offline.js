// Pagina offline: il pulsante ricarica (niente onclick nell'HTML per la Content-Security-Policy)
document.getElementById('offline-riprova').addEventListener('click', () => location.reload());
