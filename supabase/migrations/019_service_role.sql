-- ============================================================
-- Migrazione 019 — Permessi per le Edge Function (service_role)
-- ============================================================
-- Da eseguire UNA VOLTA nel SQL Editor. Si può rieseguire senza danni.
--
-- La Edge Function semmen-notifica legge il database con la chiave di
-- servizio (ruolo service_role). Lo schema "semmen" dava i permessi solo
-- ad anon e authenticated, quindi la funzione non leggeva nemmeno il
-- profilo di chi la chiama e rispondeva "Permesso negato".
-- service_role ignora le policy RLS (è il ruolo dei server fidati), ma
-- servono comunque i permessi su schema, tabelle e funzioni.
-- ============================================================

grant usage on schema semmen to service_role;
grant all on all tables    in schema semmen to service_role;
grant all on all sequences in schema semmen to service_role;
grant execute on all functions in schema semmen to service_role;

-- Anche per le tabelle e funzioni create in futuro
alter default privileges in schema semmen grant all on tables    to service_role;
alter default privileges in schema semmen grant all on sequences to service_role;
alter default privileges in schema semmen grant execute on functions to service_role;
