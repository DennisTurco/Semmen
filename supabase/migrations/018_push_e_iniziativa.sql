-- ============================================================
-- Migrazione 018 — Notifiche sul telefono (Web Push) e
--                  iniziativa tirata dalla scheda
-- ============================================================
-- Da eseguire UNA VOLTA nel SQL Editor, DOPO 017_dnd_master_tavolo.sql.
-- Si può rieseguire senza danni.
--
--  1) push_iscrizioni: un dispositivo (telefono, PC) per riga, con gli
--     argomenti che vuole ricevere. Le notifiche le manda la Edge
--     Function semmen-notifica, che legge questa tabella con la chiave
--     di servizio. Ogni utente vede e cancella solo i propri dispositivi.
--  2) dnd_iniziativa_tiro: un giocatore tira l'iniziativa dalla propria
--     scheda e il valore entra nel tracker del Tavolo (solo prima che il
--     Master faccia partire il combattimento).
-- ============================================================

-- ============================================================
-- 1) NOTIFICHE PUSH
-- ============================================================
create table if not exists semmen.push_iscrizioni (
  endpoint   text primary key,           -- indirizzo del servizio push del browser
  user_id    uuid not null references semmen.profiles (id) on delete cascade default auth.uid(),
  p256dh     text not null,              -- chiavi del browser per cifrare il messaggio
  auth       text not null,
  eventi     boolean not null default true,   -- nuovi eventi della Setta
  dnd        boolean not null default true,   -- capitoli, promemoria sessione, "tocca a te"
  dispositivo text,                      -- descrizione leggibile ("Android · Chrome")
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists push_iscrizioni_user_idx on semmen.push_iscrizioni (user_id);

alter table semmen.push_iscrizioni enable row level security;
grant select, delete on semmen.push_iscrizioni to authenticated;

drop policy if exists push_iscrizioni_select on semmen.push_iscrizioni;
create policy push_iscrizioni_select on semmen.push_iscrizioni
  for select using (user_id = auth.uid());

drop policy if exists push_iscrizioni_delete on semmen.push_iscrizioni;
create policy push_iscrizioni_delete on semmen.push_iscrizioni
  for delete using (user_id = auth.uid());

-- Registra (o aggiorna) il dispositivo di chi chiama. Se sullo stesso
-- browser prima era entrato un altro utente, il dispositivo passa a chi
-- è entrato adesso: chi ha in mano il browser è chi riceve le notifiche.
create or replace function semmen.push_registra(
  p_endpoint text, p_p256dh text, p_auth text,
  p_eventi boolean default true, p_dnd boolean default true, p_dispositivo text default null
)
returns void
language plpgsql security definer set search_path = semmen, public as $$
begin
  if auth.uid() is null then
    raise exception 'Accesso richiesto' using errcode = '42501';
  end if;
  if p_endpoint !~ '^https://' or length(p_endpoint) > 1000
     or coalesce(length(p_p256dh), 0) not between 1 and 200
     or coalesce(length(p_auth), 0) not between 1 and 100 then
    raise exception 'Iscrizione non valida' using errcode = '22023';
  end if;
  insert into semmen.push_iscrizioni (endpoint, user_id, p256dh, auth, eventi, dnd, dispositivo)
  values (p_endpoint, auth.uid(), p_p256dh, p_auth, coalesce(p_eventi, true), coalesce(p_dnd, true), left(p_dispositivo, 80))
  on conflict (endpoint) do update set
    user_id = excluded.user_id, p256dh = excluded.p256dh, auth = excluded.auth,
    eventi = excluded.eventi, dnd = excluded.dnd, dispositivo = excluded.dispositivo,
    updated_at = now();
end;
$$;

-- Toglie un dispositivo. Basta conoscerne l'endpoint, che sta solo nel
-- browser stesso: serve anche quando sul browser è entrato un altro utente.
create or replace function semmen.push_rimuovi(p_endpoint text)
returns void
language sql security definer set search_path = semmen, public as $$
  delete from semmen.push_iscrizioni where endpoint = p_endpoint and auth.uid() is not null;
$$;

revoke all on function semmen.push_registra(text, text, text, boolean, boolean, text) from public;
revoke all on function semmen.push_rimuovi(text) from public;
grant execute on function semmen.push_registra(text, text, text, boolean, boolean, text) to authenticated;
grant execute on function semmen.push_rimuovi(text) to authenticated;

-- ============================================================
-- 2) INIZIATIVA DALLA SCHEDA
-- ============================================================
-- Chi gioca il personaggio (o chi gestisce la campagna) scrive il proprio
-- tiro nel tracker: aggiorna la voce del personaggio o la aggiunge.
-- A combattimento iniziato l'ordine lo tiene il Master: si rifiuta, così
-- un'aggiunta non sposta il turno di chi sta giocando.
create or replace function semmen.dnd_iniziativa_tiro(p_personaggio_id uuid, p_valore int)
returns jsonb
language plpgsql security definer set search_path = semmen, public as $$
declare
  v_pg   semmen.dnd_personaggi;
  v_ini  semmen.dnd_iniziativa;
  v_voci jsonb;
begin
  select * into v_pg from semmen.dnd_personaggi where id = p_personaggio_id;
  if not found then
    raise exception 'Personaggio inesistente' using errcode = 'P0002';
  end if;
  if not (semmen.dnd_gioca(p_personaggio_id) or semmen.dnd_gestisce(v_pg.campagna_id)) then
    raise exception 'Non giochi questo personaggio' using errcode = '42501';
  end if;
  if p_valore is null or p_valore not between -10 and 60 then
    raise exception 'Valore di iniziativa non valido' using errcode = '22023';
  end if;

  select * into v_ini from semmen.dnd_iniziativa where campagna_id = v_pg.campagna_id for update;
  if found and v_ini.attivo then
    raise exception 'Il combattimento è già iniziato: chiedi al Master' using errcode = '55000';
  end if;

  v_voci := coalesce(v_ini.voci, '[]'::jsonb);
  if exists (select 1 from jsonb_array_elements(v_voci) v where v->>'personaggio_id' = p_personaggio_id::text) then
    select jsonb_agg(case when v->>'personaggio_id' = p_personaggio_id::text
                          then jsonb_set(v, '{valore}', to_jsonb(p_valore)) else v end order by n)
      into v_voci
      from jsonb_array_elements(v_voci) with ordinality as t(v, n);
  else
    v_voci := v_voci || jsonb_build_array(jsonb_build_object(
      'id', gen_random_uuid(), 'nome', v_pg.nome, 'tipo', 'pg',
      'personaggio_id', p_personaggio_id, 'valore', p_valore));
  end if;

  insert into semmen.dnd_iniziativa (campagna_id, voci, updated_at)
  values (v_pg.campagna_id, v_voci, now())
  on conflict (campagna_id) do update set voci = excluded.voci, updated_at = now();
  return v_voci;
end;
$$;

revoke all on function semmen.dnd_iniziativa_tiro(uuid, int) from public;
grant execute on function semmen.dnd_iniziativa_tiro(uuid, int) to authenticated;
