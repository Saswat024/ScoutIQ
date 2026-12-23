-- Substitute the SHA-256 hex digest of a dedicated random token before applying.
-- Never put the token itself here. Only the server needs its plaintext value.
create schema if not exists scoutiq_private;
revoke all on schema scoutiq_private from public, anon, authenticated;
create table if not exists scoutiq_private.link_state (
  singleton boolean primary key default true check (singleton),
  token_hash text not null check (token_hash ~ '^[0-9a-f]{64}$'),
  snapshot jsonb
);
alter table scoutiq_private.link_state enable row level security;
revoke all on scoutiq_private.link_state from public, anon, authenticated;

-- Invoker functions set a transaction-local digest. The private schema is
-- outside the Data API. Only the snapshot column can be read or changed.
grant usage on schema scoutiq_private to anon;
grant select(snapshot), update(snapshot) on scoutiq_private.link_state to anon;
drop policy if exists read_links on scoutiq_private.link_state;
create policy read_links on scoutiq_private.link_state for select to anon
  using (token_hash = (select current_setting('scoutiq.request_digest',true)));
drop policy if exists write_links on scoutiq_private.link_state;
create policy write_links on scoutiq_private.link_state for update to anon
  using (token_hash = (select current_setting('scoutiq.request_digest',true)))
  with check (token_hash = (select current_setting('scoutiq.request_digest',true)));

insert into scoutiq_private.link_state (token_hash) values ('__TOKEN_SHA256__')
on conflict (singleton) do update set token_hash = excluded.token_hash;

create or replace function public.scoutiq_links_read(access_token text)
returns jsonb language plpgsql security invoker set search_path = '' as $$
declare
  data jsonb;
begin
  perform set_config('scoutiq.request_digest',encode(sha256(convert_to($1, 'UTF8')), 'hex'),true);
  select snapshot into data from scoutiq_private.link_state;
  if not found then raise insufficient_privilege; end if;
  return data;
end;
$$;

create or replace function public.scoutiq_links_write(access_token text, snapshot jsonb)
returns boolean language plpgsql security invoker set search_path = '' as $$
begin
  if jsonb_typeof($2) is distinct from 'object'
    or jsonb_typeof($2->'ai') is distinct from 'object'
    or jsonb_typeof($2->'news') is distinct from 'array'
    or jsonb_typeof($2->'news_check') is distinct from 'string'
    or octet_length($2::text) > 2000000
    or ($2->>'news_check')::timestamptz > now() + interval '5 minutes'
  then raise invalid_parameter_value; end if;
  perform set_config('scoutiq.request_digest',encode(sha256(convert_to($1, 'UTF8')), 'hex'),true);
  update scoutiq_private.link_state s set snapshot = $2
   where s.snapshot is null or (s.snapshot->>'news_check')::timestamptz <= ($2->>'news_check')::timestamptz;
  return found;
end;
$$;
revoke all on function public.scoutiq_links_read(text) from public, anon, authenticated;
revoke all on function public.scoutiq_links_write(text,jsonb) from public, anon, authenticated;
grant execute on function public.scoutiq_links_read(text) to anon;
grant execute on function public.scoutiq_links_write(text,jsonb) to anon;
