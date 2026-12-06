-- ============================================================
-- Migrazione 015 — Notifiche capitoli, profilo pubblico,
--                  D&D: prossima sessione, tesoro, cronologia
-- ============================================================
-- Da eseguire UNA VOLTA nel SQL Editor, DOPO 014_dnd_mappa_grafo.sql.
-- Si può rieseguire senza danni.
-- ============================================================

-- ============================================================
-- 1) NOTIFICHE EMAIL SUI NUOVI CAPITOLI D&D
-- ============================================================
-- Preferenza separata da quella degli eventi: chi non gioca può
-- tenere le email degli eventi e spegnere quelle della cronaca.
alter table semmen.profiles
  add column if not exists notifiche_dnd boolean not null default true;
grant update (notifiche_dnd) on semmen.profiles to authenticated;

alter table semmen.dnd_capitoli
  add column if not exists notifica_inviata_at timestamptz;

-- ============================================================
-- 2) PROFILO PUBBLICO (profilo.html?id=...)
-- ============================================================
-- Solo dati non sensibili: niente email. Le partecipazioni agli
-- eventi le vedono solo i Compagni+ (come l'elenco partecipanti).
create or replace function semmen.profilo_pubblico(p_id uuid)
returns jsonb
language plpgsql security definer stable set search_path = semmen, public as $$
declare
  p semmen.profiles;
  risultato jsonb;
begin
  select * into p from semmen.profiles where id = p_id;
  if not found then return null; end if;

  select jsonb_build_object(
    'id', p.id,
    'nome', coalesce(p.username, p.full_name, 'Membro'),
    'username', p.username,
    'ruolo', p.role,
    'membro_dal', p.created_at,
    'grado', (select jsonb_build_object('nome', g.nome, 'simbolo', g.simbolo, 'descrizione', g.descrizione)
              from semmen.gradi g where g.id = p.grado_id),
    'invitato_da', (select jsonb_build_object('id', i.id, 'nome', coalesce(i.username, i.full_name, 'Membro'))
                    from semmen.profiles i where i.id = p.invitato_da),
    'invitati', (select count(*) from semmen.profiles i where i.invitato_da = p.id and i.role <> 'utente'),
    'punti', (select c.punti from semmen.calcola_punti() c where c.user_id = p.id),
    'personaggi', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', pg.id, 'nome', pg.nome, 'ritratto', pg.ritratto, 'classe', pg.classe,
        'razza', pg.razza, 'livello', pg.livello, 'stato', pg.stato, 'campagna', c.titolo
      ) order by c.ordine, pg.nome)
      from semmen.dnd_personaggio_utenti pu
      join semmen.dnd_personaggi pg on pg.id = pu.personaggio_id
      join semmen.dnd_campagne c on c.id = pg.campagna_id
      where pu.user_id = p.id), '[]'::jsonb),
    'master_di', coalesce((
      select jsonb_agg(jsonb_build_object('id', c.id, 'titolo', c.titolo) order by c.ordine)
      from semmen.dnd_campagne c where c.master_id = p.id), '[]'::jsonb),
    'eventi', case when semmen.is_compagno_or_above() then coalesce((
      select jsonb_agg(jsonb_build_object('id', e.id, 'titolo', e.titolo, 'data', e.data, 'immagine', e.immagine)
                       order by e.data desc nulls last)
      from semmen.event_partecipazioni ep
      join semmen.eventi e on e.id = ep.evento_id
      where ep.user_id = p.id), '[]'::jsonb) else null end
  ) into risultato;

  return risultato;
end;
$$;

revoke all on function semmen.profilo_pubblico(uuid) from public;
grant execute on function semmen.profilo_pubblico(uuid) to anon, authenticated;

-- ============================================================
-- 3) D&D — PROSSIMA SESSIONE E PRESENZE
-- ============================================================
alter table semmen.dnd_campagne
  add column if not exists prossima_sessione timestamptz,
  add column if not exists sessione_luogo    text,
  add column if not exists sessione_note     text;

-- Una risposta per utente e per data: se la sessione viene spostata
-- le vecchie risposte non contano più (sono legate alla data vecchia).
create table if not exists semmen.dnd_presenze (
  campagna_id uuid not null references semmen.dnd_campagne (id) on delete cascade,
  user_id     uuid not null references semmen.profiles (id) on delete cascade,
  sessione    timestamptz not null,
  risposta    text not null check (risposta in ('si', 'forse', 'no')),
  updated_at  timestamptz not null default now(),
  primary key (campagna_id, user_id, sessione)
);

alter table semmen.dnd_presenze enable row level security;
grant select on semmen.dnd_presenze to anon, authenticated;
grant insert, update, delete on semmen.dnd_presenze to authenticated;

drop policy if exists dnd_presenze_select on semmen.dnd_presenze;
create policy dnd_presenze_select on semmen.dnd_presenze for select using (true);
drop policy if exists dnd_presenze_write_own on semmen.dnd_presenze;
create policy dnd_presenze_write_own on semmen.dnd_presenze
  for all using (user_id = auth.uid() and semmen.is_compagno_or_above())
  with check (user_id = auth.uid() and semmen.is_compagno_or_above());

-- I nomi mostrati in pagina includono ora anche chi risponde alle presenze
create or replace function semmen.dnd_nomi_utenti()
returns table (id uuid, display_name text)
language sql security definer stable set search_path = semmen, public as $$
  select p.id, coalesce(p.username, p.full_name, 'Avventuriero')
  from semmen.profiles p
  where p.id in (select user_id from semmen.dnd_personaggio_utenti)
     or p.id in (select master_id from semmen.dnd_campagne where master_id is not null)
     or p.id in (select user_id from semmen.dnd_presenze);
$$;

-- ============================================================
-- 4) D&D — TESORO E INVENTARIO DELLA COMPAGNIA
-- ============================================================
-- Chi gioca nella campagna (ha almeno un personaggio collegato) può
-- aggiornare il tesoro comune, oltre a Editor/Admin.
create or replace function semmen.dnd_gioca_campagna(p_campagna_id uuid)
returns boolean
language sql security definer stable set search_path = semmen, public as $$
  select exists (
    select 1 from semmen.dnd_personaggio_utenti pu
    join semmen.dnd_personaggi pg on pg.id = pu.personaggio_id
    where pg.campagna_id = p_campagna_id and pu.user_id = auth.uid()
  ) or exists (
    select 1 from semmen.dnd_campagne c where c.id = p_campagna_id and c.master_id = auth.uid()
  );
$$;

revoke all on function semmen.dnd_gioca_campagna(uuid) from public;
grant execute on function semmen.dnd_gioca_campagna(uuid) to anon, authenticated;

create table if not exists semmen.dnd_tesoro (
  campagna_id uuid primary key references semmen.dnd_campagne (id) on delete cascade,
  mr int not null default 0 check (mr >= 0),   -- monete di rame
  ma int not null default 0 check (ma >= 0),   -- argento
  me int not null default 0 check (me >= 0),   -- electrum
  mo int not null default 0 check (mo >= 0),   -- oro
  mp int not null default 0 check (mp >= 0),   -- platino
  note text,
  updated_at timestamptz not null default now()
);

create table if not exists semmen.dnd_inventario (
  id           uuid primary key default gen_random_uuid(),
  campagna_id  uuid not null references semmen.dnd_campagne (id) on delete cascade,
  nome         text not null,
  descrizione  text,                          -- markdown
  immagine     text,
  quantita     int not null default 1 check (quantita >= 0),
  magico       boolean not null default false,
  rarita       text check (rarita is null or rarita in ('comune', 'non comune', 'raro', 'molto raro', 'leggendario', 'artefatto')),
  sintonia     boolean not null default false,
  valore       text,                          -- "50 mo"
  portatore_id uuid references semmen.dnd_personaggi (id) on delete set null,  -- null = bottino comune
  ordine       int not null default 0,
  created_at   timestamptz not null default now(),
  updated_at   timestamptz not null default now()
);

create index if not exists dnd_inventario_campagna_idx on semmen.dnd_inventario (campagna_id);

alter table semmen.dnd_tesoro     enable row level security;
alter table semmen.dnd_inventario enable row level security;
grant select on semmen.dnd_tesoro, semmen.dnd_inventario to anon, authenticated;
grant insert, update, delete on semmen.dnd_tesoro, semmen.dnd_inventario to authenticated;

drop policy if exists dnd_tesoro_select on semmen.dnd_tesoro;
create policy dnd_tesoro_select on semmen.dnd_tesoro for select using (true);
drop policy if exists dnd_tesoro_write on semmen.dnd_tesoro;
create policy dnd_tesoro_write on semmen.dnd_tesoro
  for all using (semmen.is_editor_or_admin() or semmen.dnd_gioca_campagna(campagna_id))
  with check (semmen.is_editor_or_admin() or semmen.dnd_gioca_campagna(campagna_id));

drop policy if exists dnd_inventario_select on semmen.dnd_inventario;
create policy dnd_inventario_select on semmen.dnd_inventario for select using (true);
drop policy if exists dnd_inventario_write on semmen.dnd_inventario;
create policy dnd_inventario_write on semmen.dnd_inventario
  for all using (semmen.is_editor_or_admin() or semmen.dnd_gioca_campagna(campagna_id))
  with check (semmen.is_editor_or_admin() or semmen.dnd_gioca_campagna(campagna_id));

-- ============================================================
-- 5) D&D — CRONOLOGIA (linea del tempo del mondo di gioco)
-- ============================================================
create table if not exists semmen.dnd_cronologia (
  id          uuid primary key default gen_random_uuid(),
  campagna_id uuid not null references semmen.dnd_campagne (id) on delete cascade,
  titolo      text not null,
  data_mondo  text,                     -- data nel mondo di gioco, testo libero: "3° giorno del Raccolto, 1492 DR"
  epoca       text,                     -- raggruppamento facoltativo: "Prima della compagnia", "Atto I"...
  descrizione text,                     -- markdown
  icona       text not null default 'star',
  immagine    text,
  capitolo_id uuid references semmen.dnd_capitoli (id) on delete set null,
  ordine      int not null default 0,   -- l'ordine cronologico lo decide chi scrive
  nascosto    boolean not null default false,
  created_at  timestamptz not null default now()
);

create index if not exists dnd_cronologia_campagna_idx on semmen.dnd_cronologia (campagna_id);

alter table semmen.dnd_cronologia enable row level security;
grant select on semmen.dnd_cronologia to anon, authenticated;
grant insert, update, delete on semmen.dnd_cronologia to authenticated;

drop policy if exists dnd_cronologia_select on semmen.dnd_cronologia;
create policy dnd_cronologia_select on semmen.dnd_cronologia
  for select using (not nascosto or semmen.is_editor_or_admin());
drop policy if exists dnd_cronologia_write on semmen.dnd_cronologia;
create policy dnd_cronologia_write on semmen.dnd_cronologia
  for all using (semmen.is_editor_or_admin()) with check (semmen.is_editor_or_admin());

-- ============================================================
-- 6) Chi gioca una scheda può caricarne il ritratto anche se è
--    ancora un semplice "utente" (prima serviva il grado Compagno)
-- ============================================================
drop policy if exists "dnd_immagini_insert" on storage.objects;
create policy "dnd_immagini_insert" on storage.objects
  for insert with check (
    bucket_id = 'dnd-immagini' and (
      semmen.is_compagno_or_above()
      or exists (select 1 from semmen.dnd_personaggio_utenti where user_id = auth.uid())
    )
  );

-- ============================================================
-- 7) SCHEDA PERSONAGGIO: incantesimi, monete, dadi vita, linguaggi
-- ============================================================
alter table semmen.dnd_personaggi
  add column if not exists trucchetti      text,                        -- markdown
  add column if not exists caratteristica_incantatore text
    check (caratteristica_incantatore is null or caratteristica_incantatore in
      ('forza', 'destrezza', 'costituzione', 'intelligenza', 'saggezza', 'carisma')),
  add column if not exists slot_incantesimi int[] not null default '{}', -- slot massimi per livello 1..9
  add column if not exists dadi_vita       text,                        -- "5d10"
  add column if not exists competenze_linguaggi text,                   -- markdown
  add column if not exists mr int not null default 0 check (mr >= 0),
  add column if not exists ma int not null default 0 check (ma >= 0),
  add column if not exists me int not null default 0 check (me >= 0),
  add column if not exists mo int not null default 0 check (mo >= 0),
  add column if not exists mp int not null default 0 check (mp >= 0);
