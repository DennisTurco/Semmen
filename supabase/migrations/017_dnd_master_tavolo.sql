-- ============================================================
-- Migrazione 017 — D&D: poteri al Master, tesoro sicuro, note
--                  private, storico sessioni, strumenti da tavolo
-- ============================================================
-- Da eseguire UNA VOLTA nel SQL Editor, DOPO 016_scheda_completa.sql.
-- Si può rieseguire senza danni.
--
--  1) Il Master di una campagna (dnd_campagne.master_id) la gestisce
--     come un Editor: cronaca, sessioni, schede, mappa, compendio,
--     cronologia. I contenuti "nascosti" li vede solo lui (più gli
--     Admin; gli Editor solo nelle campagne senza Master).
--  2) Tesoro e contatore "abbattuti" aggiornati sul database in un
--     colpo solo (niente spese perse se due giocatori cliccano insieme),
--     con lo storico di chi ha incassato, speso o spostato oggetti.
--  3) Note private: appunti del Master (per scheda e per campagna) e
--     note private del giocatore sulla propria scheda.
--  4) Storico delle sessioni giocate, promemoria email una volta per
--     sessione, presenze anche per i giocatori con grado "utente".
--  5) Strumenti da tavolo: condizioni sui personaggi, tracker
--     dell'iniziativa e storico dei tiri di dado condiviso (in tempo reale).
-- ============================================================

-- ============================================================
-- 1) MASTER
-- ============================================================
-- Chi può gestire la campagna: Editor/Admin oppure il suo Master
create or replace function semmen.dnd_gestisce(p_campagna_id uuid)
returns boolean
language sql security definer stable set search_path = semmen, public as $$
  select semmen.is_editor_or_admin() or exists (
    select 1 from semmen.dnd_campagne c where c.id = p_campagna_id and c.master_id = auth.uid()
  );
$$;

-- Chi vede i contenuti nascosti: il Master, gli Admin, e gli Editor
-- solo se la campagna non ha un Master con account
create or replace function semmen.dnd_vede_segreti(p_campagna_id uuid)
returns boolean
language sql security definer stable set search_path = semmen, public as $$
  select semmen.is_admin() or exists (
    select 1 from semmen.dnd_campagne c
    where c.id = p_campagna_id
      and (c.master_id = auth.uid() or (c.master_id is null and semmen.is_editor_or_admin()))
  );
$$;

revoke all on function semmen.dnd_gestisce(uuid) from public;
revoke all on function semmen.dnd_vede_segreti(uuid) from public;
grant execute on function semmen.dnd_gestisce(uuid) to anon, authenticated;
grant execute on function semmen.dnd_vede_segreti(uuid) to anon, authenticated;

-- Campagne: le crea e le elimina un Editor; il Master può modificarle
drop policy if exists dnd_campagne_write on semmen.dnd_campagne;
drop policy if exists dnd_campagne_insert on semmen.dnd_campagne;
drop policy if exists dnd_campagne_update on semmen.dnd_campagne;
drop policy if exists dnd_campagne_delete on semmen.dnd_campagne;
create policy dnd_campagne_insert on semmen.dnd_campagne
  for insert with check (semmen.is_editor_or_admin());
create policy dnd_campagne_update on semmen.dnd_campagne
  for update using (semmen.dnd_gestisce(id)) with check (semmen.dnd_gestisce(id));
create policy dnd_campagne_delete on semmen.dnd_campagne
  for delete using (semmen.is_editor_or_admin());

-- Schede
drop policy if exists dnd_personaggi_write on semmen.dnd_personaggi;
create policy dnd_personaggi_write on semmen.dnd_personaggi
  for all using (semmen.dnd_gestisce(campagna_id)) with check (semmen.dnd_gestisce(campagna_id));

create or replace function semmen.dnd_personaggi_proteggi()
returns trigger
language plpgsql set search_path = semmen, public as $$
begin
  -- Un giocatore non può spostare la scheda, riordinarla o renderla PNG;
  -- il Master può farlo solo verso un'altra campagna che gestisce
  if not semmen.dnd_gestisce(old.campagna_id) or not semmen.dnd_gestisce(new.campagna_id) then
    new.campagna_id := old.campagna_id;
    new.ordine      := old.ordine;
    new.png         := old.png;
  end if;
  new.updated_at := now();
  return new;
end;
$$;

drop policy if exists dnd_personaggio_utenti_write on semmen.dnd_personaggio_utenti;
create policy dnd_personaggio_utenti_write on semmen.dnd_personaggio_utenti
  for all using (exists (select 1 from semmen.dnd_personaggi p
                         where p.id = personaggio_id and semmen.dnd_gestisce(p.campagna_id)))
  with check (exists (select 1 from semmen.dnd_personaggi p
                      where p.id = personaggio_id and semmen.dnd_gestisce(p.campagna_id)));

-- Cronaca
drop policy if exists dnd_capitoli_write on semmen.dnd_capitoli;
create policy dnd_capitoli_write on semmen.dnd_capitoli
  for all using (semmen.dnd_gestisce(campagna_id)) with check (semmen.dnd_gestisce(campagna_id));

drop policy if exists dnd_capitolo_immagini_write on semmen.dnd_capitolo_immagini;
create policy dnd_capitolo_immagini_write on semmen.dnd_capitolo_immagini
  for all using (exists (select 1 from semmen.dnd_capitoli k
                         where k.id = capitolo_id and semmen.dnd_gestisce(k.campagna_id)))
  with check (exists (select 1 from semmen.dnd_capitoli k
                      where k.id = capitolo_id and semmen.dnd_gestisce(k.campagna_id)));

-- Mappe, luoghi e percorsi. Dove ci sono contenuti nascosti la scrittura
-- è divisa in insert/update/delete: una policy "for all" varrebbe anche
-- per la lettura, e chi gestisce (un Editor) vedrebbe i segreti del Master.
drop policy if exists dnd_mappe_write on semmen.dnd_mappe;
create policy dnd_mappe_write on semmen.dnd_mappe
  for all using (semmen.dnd_gestisce(campagna_id)) with check (semmen.dnd_gestisce(campagna_id));

drop policy if exists dnd_mappa_punti_select on semmen.dnd_mappa_punti;
create policy dnd_mappa_punti_select on semmen.dnd_mappa_punti
  for select using (not nascosto or exists (select 1 from semmen.dnd_mappe m
                                            where m.id = mappa_id and semmen.dnd_vede_segreti(m.campagna_id)));
drop policy if exists dnd_mappa_punti_write on semmen.dnd_mappa_punti;
drop policy if exists dnd_mappa_punti_insert on semmen.dnd_mappa_punti;
drop policy if exists dnd_mappa_punti_update on semmen.dnd_mappa_punti;
drop policy if exists dnd_mappa_punti_delete on semmen.dnd_mappa_punti;
create policy dnd_mappa_punti_insert on semmen.dnd_mappa_punti for insert with check (exists (select 1 from semmen.dnd_mappe m where m.id = mappa_id and semmen.dnd_gestisce(m.campagna_id)));
create policy dnd_mappa_punti_update on semmen.dnd_mappa_punti for update using (exists (select 1 from semmen.dnd_mappe m where m.id = mappa_id and semmen.dnd_gestisce(m.campagna_id))) with check (exists (select 1 from semmen.dnd_mappe m where m.id = mappa_id and semmen.dnd_gestisce(m.campagna_id)));
create policy dnd_mappa_punti_delete on semmen.dnd_mappa_punti for delete using (exists (select 1 from semmen.dnd_mappe m where m.id = mappa_id and semmen.dnd_gestisce(m.campagna_id)));

drop policy if exists dnd_mappa_percorsi_select on semmen.dnd_mappa_percorsi;
create policy dnd_mappa_percorsi_select on semmen.dnd_mappa_percorsi
  for select using (not nascosto or exists (select 1 from semmen.dnd_mappe m
                                            where m.id = mappa_id and semmen.dnd_vede_segreti(m.campagna_id)));
drop policy if exists dnd_mappa_percorsi_write on semmen.dnd_mappa_percorsi;
drop policy if exists dnd_mappa_percorsi_insert on semmen.dnd_mappa_percorsi;
drop policy if exists dnd_mappa_percorsi_update on semmen.dnd_mappa_percorsi;
drop policy if exists dnd_mappa_percorsi_delete on semmen.dnd_mappa_percorsi;
create policy dnd_mappa_percorsi_insert on semmen.dnd_mappa_percorsi for insert with check (exists (select 1 from semmen.dnd_mappe m where m.id = mappa_id and semmen.dnd_gestisce(m.campagna_id)));
create policy dnd_mappa_percorsi_update on semmen.dnd_mappa_percorsi for update using (exists (select 1 from semmen.dnd_mappe m where m.id = mappa_id and semmen.dnd_gestisce(m.campagna_id))) with check (exists (select 1 from semmen.dnd_mappe m where m.id = mappa_id and semmen.dnd_gestisce(m.campagna_id)));
create policy dnd_mappa_percorsi_delete on semmen.dnd_mappa_percorsi for delete using (exists (select 1 from semmen.dnd_mappe m where m.id = mappa_id and semmen.dnd_gestisce(m.campagna_id)));

-- Compendio (personaggi incontrati e bestiario)
drop policy if exists dnd_compendio_select on semmen.dnd_compendio;
create policy dnd_compendio_select on semmen.dnd_compendio
  for select using (not nascosto or semmen.dnd_vede_segreti(campagna_id));
drop policy if exists dnd_compendio_write on semmen.dnd_compendio;
drop policy if exists dnd_compendio_insert on semmen.dnd_compendio;
drop policy if exists dnd_compendio_update on semmen.dnd_compendio;
drop policy if exists dnd_compendio_delete on semmen.dnd_compendio;
create policy dnd_compendio_insert on semmen.dnd_compendio for insert with check (semmen.dnd_gestisce(campagna_id));
create policy dnd_compendio_update on semmen.dnd_compendio for update using (semmen.dnd_gestisce(campagna_id)) with check (semmen.dnd_gestisce(campagna_id));
create policy dnd_compendio_delete on semmen.dnd_compendio for delete using (semmen.dnd_gestisce(campagna_id));

-- Cronologia
drop policy if exists dnd_cronologia_select on semmen.dnd_cronologia;
create policy dnd_cronologia_select on semmen.dnd_cronologia
  for select using (not nascosto or semmen.dnd_vede_segreti(campagna_id));
drop policy if exists dnd_cronologia_write on semmen.dnd_cronologia;
drop policy if exists dnd_cronologia_insert on semmen.dnd_cronologia;
drop policy if exists dnd_cronologia_update on semmen.dnd_cronologia;
drop policy if exists dnd_cronologia_delete on semmen.dnd_cronologia;
create policy dnd_cronologia_insert on semmen.dnd_cronologia for insert with check (semmen.dnd_gestisce(campagna_id));
create policy dnd_cronologia_update on semmen.dnd_cronologia for update using (semmen.dnd_gestisce(campagna_id)) with check (semmen.dnd_gestisce(campagna_id));
create policy dnd_cronologia_delete on semmen.dnd_cronologia for delete using (semmen.dnd_gestisce(campagna_id));

-- Riordino della cronologia in un colpo solo (prima: un update per riga)
create or replace function semmen.dnd_cronologia_riordina(p_campagna_id uuid, p_ids uuid[])
returns void
language plpgsql security definer set search_path = semmen, public as $$
begin
  if not semmen.dnd_gestisce(p_campagna_id) then raise exception 'Permesso negato'; end if;
  update semmen.dnd_cronologia c
     set ordine = x.pos * 10
    from unnest(p_ids) with ordinality as x(id, pos)
   where c.id = x.id and c.campagna_id = p_campagna_id;
end;
$$;
revoke all on function semmen.dnd_cronologia_riordina(uuid, uuid[]) from public;
grant execute on function semmen.dnd_cronologia_riordina(uuid, uuid[]) to authenticated;

-- Il Master sceglie i giocatori da collegare alle schede: elenco utenti
-- anche per lui (senza email, solo nomi)
create or replace function semmen.directory_utenti()
returns table (id uuid, display_name text)
language plpgsql security definer set search_path = semmen, public as $$
begin
  if semmen.is_editor_or_admin() then
    return query
      select p.id, coalesce(p.username, p.full_name, p.email)
      from semmen.profiles p order by 2;
  elsif exists (select 1 from semmen.dnd_campagne where master_id = auth.uid()) then
    return query
      select p.id, coalesce(p.username, p.full_name, 'Utente senza nome')
      from semmen.profiles p order by 2;
  else
    raise exception 'Permesso negato';
  end if;
end;
$$;

-- Immagini: anche un Master può sostituirle ed eliminarle (pulizia)
drop policy if exists "dnd_immagini_update" on storage.objects;
create policy "dnd_immagini_update" on storage.objects
  for update using (bucket_id = 'dnd-immagini' and (
    semmen.is_editor_or_admin()
    or exists (select 1 from semmen.dnd_campagne where master_id = auth.uid())));
drop policy if exists "dnd_immagini_delete" on storage.objects;
create policy "dnd_immagini_delete" on storage.objects
  for delete using (bucket_id = 'dnd-immagini' and (
    semmen.is_editor_or_admin()
    or exists (select 1 from semmen.dnd_campagne where master_id = auth.uid())));

-- ============================================================
-- 2) TESORO SICURO E STORICO
-- ============================================================
create table if not exists semmen.dnd_tesoro_movimenti (
  id          uuid primary key default gen_random_uuid(),
  campagna_id uuid not null references semmen.dnd_campagne (id) on delete cascade,
  user_id     uuid references semmen.profiles (id) on delete set null,
  moneta      text check (moneta is null or moneta in ('mr', 'ma', 'me', 'mo', 'mp')),
  delta       int,                 -- monete: + incassate, − spese
  descrizione text not null,       -- "Spesi 20 mo", "Spada +1 passa a Vladimir"
  created_at  timestamptz not null default now()
);
create index if not exists dnd_tesoro_movimenti_idx on semmen.dnd_tesoro_movimenti (campagna_id, created_at desc);

alter table semmen.dnd_tesoro_movimenti enable row level security;
grant select on semmen.dnd_tesoro_movimenti to anon, authenticated;
drop policy if exists dnd_tesoro_movimenti_select on semmen.dnd_tesoro_movimenti;
create policy dnd_tesoro_movimenti_select on semmen.dnd_tesoro_movimenti for select using (true);
-- Nessuna scrittura diretta: le righe le scrivono solo le funzioni qui sotto

create or replace function semmen.dnd_puo_tesoro(p_campagna_id uuid)
returns boolean
language sql security definer stable set search_path = semmen, public as $$
  select semmen.dnd_gestisce(p_campagna_id) or semmen.dnd_gioca_campagna(p_campagna_id);
$$;
revoke all on function semmen.dnd_puo_tesoro(uuid) from public;
grant execute on function semmen.dnd_puo_tesoro(uuid) to anon, authenticated;

-- Incassa (delta > 0) o spende (delta < 0) in un'unica istruzione:
-- due spese contemporanee si sommano invece di sovrascriversi
create or replace function semmen.dnd_tesoro_movimento(p_campagna_id uuid, p_moneta text, p_delta int)
returns semmen.dnd_tesoro
language plpgsql security definer set search_path = semmen, public as $$
declare
  riga semmen.dnd_tesoro;
begin
  if not semmen.dnd_puo_tesoro(p_campagna_id) then raise exception 'Permesso negato'; end if;
  if p_moneta is null or p_moneta not in ('mr', 'ma', 'me', 'mo', 'mp') then raise exception 'Moneta non valida'; end if;
  if coalesce(p_delta, 0) = 0 then raise exception 'Quantità non valida'; end if;

  insert into semmen.dnd_tesoro (campagna_id) values (p_campagna_id) on conflict (campagna_id) do nothing;
  execute format(
    'update semmen.dnd_tesoro set %1$I = %1$I + $1, updated_at = now()
      where campagna_id = $2 and %1$I + $1 >= 0 returning *', p_moneta)
    into riga using p_delta, p_campagna_id;
  if riga is null then raise exception 'Non ci sono abbastanza monete'; end if;

  insert into semmen.dnd_tesoro_movimenti (campagna_id, user_id, moneta, delta, descrizione)
  values (p_campagna_id, auth.uid(), p_moneta, p_delta,
          case when p_delta > 0 then format('Incassati %s %s', p_delta, p_moneta)
               else format('Spesi %s %s', -p_delta, p_moneta) end);
  return riga;
end;
$$;
revoke all on function semmen.dnd_tesoro_movimento(uuid, text, int) from public;
grant execute on function semmen.dnd_tesoro_movimento(uuid, text, int) to authenticated;

-- Correzione manuale della borsa (valori assoluti + note), registrata nello storico
create or replace function semmen.dnd_tesoro_correggi(
  p_campagna_id uuid, p_mr int, p_ma int, p_me int, p_mo int, p_mp int, p_note text)
returns semmen.dnd_tesoro
language plpgsql security definer set search_path = semmen, public as $$
declare
  prima semmen.dnd_tesoro;
  riga  semmen.dnd_tesoro;
  diff  text;
begin
  if not semmen.dnd_puo_tesoro(p_campagna_id) then raise exception 'Permesso negato'; end if;
  insert into semmen.dnd_tesoro (campagna_id) values (p_campagna_id) on conflict (campagna_id) do nothing;
  select * into prima from semmen.dnd_tesoro where campagna_id = p_campagna_id for update;
  update semmen.dnd_tesoro
     set mr = greatest(p_mr, 0), ma = greatest(p_ma, 0), me = greatest(p_me, 0),
         mo = greatest(p_mo, 0), mp = greatest(p_mp, 0), note = nullif(trim(p_note), ''), updated_at = now()
   where campagna_id = p_campagna_id
  returning * into riga;
  diff := concat_ws(', ',
    case when riga.mp <> prima.mp then format('mp %s→%s', prima.mp, riga.mp) end,
    case when riga.mo <> prima.mo then format('mo %s→%s', prima.mo, riga.mo) end,
    case when riga.me <> prima.me then format('me %s→%s', prima.me, riga.me) end,
    case when riga.ma <> prima.ma then format('ma %s→%s', prima.ma, riga.ma) end,
    case when riga.mr <> prima.mr then format('mr %s→%s', prima.mr, riga.mr) end);
  if diff <> '' then
    insert into semmen.dnd_tesoro_movimenti (campagna_id, user_id, descrizione)
    values (p_campagna_id, auth.uid(), 'Borsa corretta: ' || diff);
  end if;
  return riga;
end;
$$;
revoke all on function semmen.dnd_tesoro_correggi(uuid, int, int, int, int, int, text) from public;
grant execute on function semmen.dnd_tesoro_correggi(uuid, int, int, int, int, int, text) to authenticated;

-- Da ora la borsa si modifica solo con le due funzioni (che registrano lo storico)
drop policy if exists dnd_tesoro_write on semmen.dnd_tesoro;
revoke insert, update, delete on semmen.dnd_tesoro from authenticated;

-- Inventario: gestito anche dal Master; ogni cambio finisce nello storico
drop policy if exists dnd_inventario_write on semmen.dnd_inventario;
create policy dnd_inventario_write on semmen.dnd_inventario
  for all using (semmen.dnd_puo_tesoro(campagna_id)) with check (semmen.dnd_puo_tesoro(campagna_id));

create or replace function semmen.dnd_inventario_registra()
returns trigger
language plpgsql security definer set search_path = semmen, public as $$
declare
  chi text;
  testo text;
  nome_pg text;
begin
  if tg_op = 'INSERT' then
    select nome into nome_pg from semmen.dnd_personaggi where id = new.portatore_id;
    testo := format('Nuovo oggetto: %s%s%s', new.nome,
                    case when new.quantita <> 1 then format(' ×%s', new.quantita) else '' end,
                    case when nome_pg is not null then ' (a ' || nome_pg || ')' else '' end);
    insert into semmen.dnd_tesoro_movimenti (campagna_id, user_id, descrizione) values (new.campagna_id, auth.uid(), testo);
    return new;
  elsif tg_op = 'DELETE' then
    insert into semmen.dnd_tesoro_movimenti (campagna_id, user_id, descrizione)
    values (old.campagna_id, auth.uid(), format('Oggetto tolto: %s', old.nome));
    return old;
  end if;
  -- UPDATE: solo i cambi che contano (chi lo porta, quantità)
  if new.portatore_id is distinct from old.portatore_id then
    select nome into chi from semmen.dnd_personaggi where id = new.portatore_id;
    insert into semmen.dnd_tesoro_movimenti (campagna_id, user_id, descrizione)
    values (new.campagna_id, auth.uid(), format('%s passa a %s', new.nome, coalesce(chi, 'bottino comune')));
  end if;
  if new.quantita <> old.quantita then
    insert into semmen.dnd_tesoro_movimenti (campagna_id, user_id, descrizione)
    values (new.campagna_id, auth.uid(), format('%s: quantità %s→%s', new.nome, old.quantita, new.quantita));
  end if;
  return new;
end;
$$;

drop trigger if exists dnd_inventario_registra on semmen.dnd_inventario;
create trigger dnd_inventario_registra
  after insert or update or delete on semmen.dnd_inventario
  for each row execute function semmen.dnd_inventario_registra();

-- "+1 abbattuto" (o −1 per correggere) senza perdere i clic contemporanei
create or replace function semmen.dnd_compendio_abbattuto(p_id uuid, p_delta int default 1)
returns int
language plpgsql security definer set search_path = semmen, public as $$
declare
  camp uuid;
  n int;
begin
  select campagna_id into camp from semmen.dnd_compendio where id = p_id;
  if camp is null then raise exception 'Voce inesistente'; end if;
  if not semmen.dnd_puo_tesoro(camp) then raise exception 'Permesso negato'; end if;
  update semmen.dnd_compendio
     set sconfitti = greatest(0, sconfitti + coalesce(p_delta, 1)), updated_at = now()
   where id = p_id
  returning sconfitti into n;
  return n;
end;
$$;
revoke all on function semmen.dnd_compendio_abbattuto(uuid, int) from public;
grant execute on function semmen.dnd_compendio_abbattuto(uuid, int) to authenticated;

-- ============================================================
-- 3) NOTE PRIVATE
-- ============================================================
-- visibilita = 'master'    → appunti del Master (su una scheda, o sulla
--                            campagna se personaggio_id è vuoto)
-- visibilita = 'giocatore' → note private dei giocatori collegati alla scheda
create table if not exists semmen.dnd_note_private (
  id             uuid primary key default gen_random_uuid(),
  campagna_id    uuid not null references semmen.dnd_campagne (id) on delete cascade,
  personaggio_id uuid references semmen.dnd_personaggi (id) on delete cascade,
  visibilita     text not null check (visibilita in ('master', 'giocatore')),
  testo          text,
  updated_at     timestamptz not null default now(),
  check (visibilita = 'master' or personaggio_id is not null)
);
create unique index if not exists dnd_note_private_unica
  on semmen.dnd_note_private (campagna_id, coalesce(personaggio_id, '00000000-0000-0000-0000-000000000000'::uuid), visibilita);

alter table semmen.dnd_note_private enable row level security;
grant select, insert, update, delete on semmen.dnd_note_private to authenticated;
drop policy if exists dnd_note_private_accesso on semmen.dnd_note_private;
create policy dnd_note_private_accesso on semmen.dnd_note_private
  for all using (
    case when visibilita = 'master' then semmen.dnd_vede_segreti(campagna_id)
         else semmen.dnd_gioca(personaggio_id) end)
  with check (
    case when visibilita = 'master' then semmen.dnd_vede_segreti(campagna_id)
         else semmen.dnd_gioca(personaggio_id)
              and campagna_id = (select p.campagna_id from semmen.dnd_personaggi p where p.id = personaggio_id) end);

-- ============================================================
-- 4) SESSIONI: storico, promemoria, presenze
-- ============================================================
create table if not exists semmen.dnd_sessioni (
  campagna_id uuid not null references semmen.dnd_campagne (id) on delete cascade,
  data        timestamptz not null,
  luogo       text,
  note        text,
  primary key (campagna_id, data)
);
alter table semmen.dnd_sessioni enable row level security;
grant select on semmen.dnd_sessioni to anon, authenticated;
drop policy if exists dnd_sessioni_select on semmen.dnd_sessioni;
create policy dnd_sessioni_select on semmen.dnd_sessioni for select using (true);

-- Ogni sessione fissata finisce nello storico; se viene spostata prima
-- di essere giocata, la data vecchia si toglie (non è mai stata giocata)
create or replace function semmen.dnd_sessioni_registra()
returns trigger
language plpgsql security definer set search_path = semmen, public as $$
begin
  if tg_op = 'UPDATE' and old.prossima_sessione is not null
     and old.prossima_sessione is distinct from new.prossima_sessione
     and old.prossima_sessione > now() then
    delete from semmen.dnd_sessioni where campagna_id = old.id and data = old.prossima_sessione;
  end if;
  if new.prossima_sessione is not null then
    insert into semmen.dnd_sessioni (campagna_id, data, luogo, note)
    values (new.id, new.prossima_sessione, new.sessione_luogo, new.sessione_note)
    on conflict (campagna_id, data) do update set luogo = excluded.luogo, note = excluded.note;
  end if;
  return new;
end;
$$;

drop trigger if exists dnd_sessioni_registra on semmen.dnd_campagne;
create trigger dnd_sessioni_registra
  after insert or update of prossima_sessione, sessione_luogo, sessione_note on semmen.dnd_campagne
  for each row execute function semmen.dnd_sessioni_registra();

-- Recupero delle sessioni già fissate prima di questa migrazione
insert into semmen.dnd_sessioni (campagna_id, data, luogo, note)
select id, prossima_sessione, sessione_luogo, sessione_note from semmen.dnd_campagne where prossima_sessione is not null
on conflict do nothing;
insert into semmen.dnd_sessioni (campagna_id, data)
select distinct campagna_id, sessione from semmen.dnd_presenze where sessione < now()
on conflict do nothing;

-- Promemoria email: al massimo uno per data di sessione
alter table semmen.dnd_campagne
  add column if not exists promemoria_inviato_per timestamptz;

-- Presenze: possono rispondere anche i giocatori collegati a una scheda
drop policy if exists dnd_presenze_write_own on semmen.dnd_presenze;
create policy dnd_presenze_write_own on semmen.dnd_presenze
  for all using (user_id = auth.uid() and (semmen.is_compagno_or_above() or semmen.dnd_gioca_campagna(campagna_id)))
  with check (user_id = auth.uid() and (semmen.is_compagno_or_above() or semmen.dnd_gioca_campagna(campagna_id)));

-- ============================================================
-- 5) STRUMENTI DA TAVOLO
-- ============================================================
-- Condizioni (avvelenato, prono...) e livello di indebolimento
alter table semmen.dnd_personaggi
  add column if not exists condizioni text[] not null default '{}',
  add column if not exists indebolimento int not null default 0 check (indebolimento between 0 and 6);

-- Tracker dell'iniziativa: uno per campagna, lo gestisce il Master
create table if not exists semmen.dnd_iniziativa (
  campagna_id uuid primary key references semmen.dnd_campagne (id) on delete cascade,
  attivo      boolean not null default false,
  round       int not null default 1 check (round >= 1),
  turno       int not null default 0 check (turno >= 0),   -- indice nella lista ordinata
  voci        jsonb not null default '[]'::jsonb           -- [{id, nome, valore, tipo: pg|nemico|alleato, personaggio_id?, pf?, pf_max?, note?}]
              check (jsonb_typeof(voci) = 'array'),
  updated_at  timestamptz not null default now()
);
alter table semmen.dnd_iniziativa enable row level security;
grant select on semmen.dnd_iniziativa to anon, authenticated;
grant insert, update, delete on semmen.dnd_iniziativa to authenticated;
drop policy if exists dnd_iniziativa_select on semmen.dnd_iniziativa;
create policy dnd_iniziativa_select on semmen.dnd_iniziativa for select using (true);
drop policy if exists dnd_iniziativa_write on semmen.dnd_iniziativa;
create policy dnd_iniziativa_write on semmen.dnd_iniziativa
  for all using (semmen.dnd_gestisce(campagna_id)) with check (semmen.dnd_gestisce(campagna_id));

-- Storico dei tiri di dado della campagna
create table if not exists semmen.dnd_tiri (
  id             uuid primary key default gen_random_uuid(),
  campagna_id    uuid not null references semmen.dnd_campagne (id) on delete cascade,
  user_id        uuid references semmen.profiles (id) on delete set null default auth.uid(),
  personaggio_id uuid references semmen.dnd_personaggi (id) on delete set null,
  chi            text,          -- nome mostrato (personaggio o giocatore)
  etichetta      text not null, -- "Atletica", "Danni Spada lunga", "d20"
  dettaglio      text,          -- "[14] +5"
  totale         int not null,
  esito          text check (esito is null or esito in ('critico', 'fallimento')),
  segreto        boolean not null default false,  -- tiro nascosto del Master
  created_at     timestamptz not null default now()
);
create index if not exists dnd_tiri_campagna_idx on semmen.dnd_tiri (campagna_id, created_at desc);

alter table semmen.dnd_tiri enable row level security;
grant select, insert, delete on semmen.dnd_tiri to authenticated;
grant select on semmen.dnd_tiri to anon;
drop policy if exists dnd_tiri_select on semmen.dnd_tiri;
create policy dnd_tiri_select on semmen.dnd_tiri
  for select using (not segreto or user_id = auth.uid() or semmen.dnd_vede_segreti(campagna_id));
drop policy if exists dnd_tiri_insert on semmen.dnd_tiri;
create policy dnd_tiri_insert on semmen.dnd_tiri
  for insert with check (user_id = auth.uid() and semmen.dnd_puo_tesoro(campagna_id));
drop policy if exists dnd_tiri_delete on semmen.dnd_tiri;
create policy dnd_tiri_delete on semmen.dnd_tiri
  for delete using (semmen.dnd_gestisce(campagna_id));

-- Aggiornamenti in tempo reale (Supabase Realtime) per iniziativa e tiri
do $$
begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime') then
    begin
      alter publication supabase_realtime add table semmen.dnd_iniziativa;
    exception when duplicate_object then null;
    end;
    begin
      alter publication supabase_realtime add table semmen.dnd_tiri;
    exception when duplicate_object then null;
    end;
  end if;
end;
$$;
