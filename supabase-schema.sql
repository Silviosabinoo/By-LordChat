-- ByLordChat: execute este arquivo no SQL Editor do seu projeto Supabase.
-- Use somente a chave pública/anon no navegador. Nunca exponha service_role.

create table if not exists public.profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  email text unique,
  display_name text,
  created_at timestamptz not null default now()
);

create or replace function public.handle_new_user()
returns trigger language plpgsql security definer set search_path = public
as $$
begin
  insert into public.profiles (id, email, display_name)
  values (new.id, new.email, coalesce(new.raw_user_meta_data->>'display_name', split_part(new.email,'@',1)))
  on conflict (id) do update set email=excluded.email, display_name=excluded.display_name;
  return new;
end;
$$;

drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created after insert on auth.users
for each row execute procedure public.handle_new_user();

create table if not exists public.rooms (
  id uuid primary key default gen_random_uuid(),
  name text not null check (char_length(name) between 1 and 60),
  created_by uuid not null references auth.users(id) on delete cascade,
  created_at timestamptz not null default now()
);

create table if not exists public.room_members (
  room_id uuid not null references public.rooms(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  role text not null default 'member' check (role in ('admin','member')),
  created_at timestamptz not null default now(),
  primary key (room_id,user_id)
);

create table if not exists public.messages (
  id uuid primary key default gen_random_uuid(),
  room_id uuid not null references public.rooms(id) on delete cascade,
  sender_id uuid not null references auth.users(id) on delete cascade,
  content text not null default '',
  file_path text,
  file_name text,
  file_type text,
  created_at timestamptz not null default now(),
  constraint message_has_content_or_file check (char_length(content)>0 or file_path is not null)
);

create index if not exists room_members_user_idx on public.room_members(user_id);
create index if not exists messages_room_created_idx on public.messages(room_id,created_at);

-- Funções SECURITY DEFINER evitam recursão entre as políticas RLS das tabelas relacionadas.
create or replace function public.is_room_member(p_room_id uuid, p_user_id uuid)
returns boolean language sql stable security definer set search_path = public
as $$ select exists(select 1 from public.room_members where room_id=p_room_id and user_id=p_user_id); $$;

create or replace function public.is_room_creator(p_room_id uuid, p_user_id uuid)
returns boolean language sql stable security definer set search_path = public
as $$ select exists(select 1 from public.rooms where id=p_room_id and created_by=p_user_id); $$;

revoke all on function public.is_room_member(uuid,uuid) from public;
revoke all on function public.is_room_creator(uuid,uuid) from public;
grant execute on function public.is_room_member(uuid,uuid) to authenticated;
grant execute on function public.is_room_creator(uuid,uuid) to authenticated;

alter table public.profiles enable row level security;
alter table public.rooms enable row level security;
alter table public.room_members enable row level security;
alter table public.messages enable row level security;

drop policy if exists "profiles readable by signed-in users" on public.profiles;
create policy "profiles readable by signed-in users" on public.profiles for select to authenticated using (true);
drop policy if exists "users update own profile" on public.profiles;
create policy "users update own profile" on public.profiles for update to authenticated using (id=auth.uid()) with check (id=auth.uid());

drop policy if exists "members can read rooms" on public.rooms;
create policy "members can read rooms" on public.rooms for select to authenticated
using (created_by=auth.uid() or public.is_room_member(id,auth.uid()));
drop policy if exists "signed in users create rooms" on public.rooms;
create policy "signed in users create rooms" on public.rooms for insert to authenticated with check (created_by=auth.uid());
drop policy if exists "room creator can update room" on public.rooms;
create policy "room creator can update room" on public.rooms for update to authenticated using (created_by=auth.uid()) with check (created_by=auth.uid());
drop policy if exists "room creator can delete room" on public.rooms;
create policy "room creator can delete room" on public.rooms for delete to authenticated using (created_by=auth.uid());

drop policy if exists "users see own memberships or rooms they created" on public.room_members;
create policy "users see own memberships or rooms they created" on public.room_members for select to authenticated
using (user_id=auth.uid() or public.is_room_creator(room_id,auth.uid()));
drop policy if exists "room creator adds members" on public.room_members;
create policy "room creator adds members" on public.room_members for insert to authenticated
with check (public.is_room_creator(room_id,auth.uid()));
drop policy if exists "room creator removes members" on public.room_members;
create policy "room creator removes members" on public.room_members for delete to authenticated
using (public.is_room_creator(room_id,auth.uid()));

drop policy if exists "members read messages" on public.messages;
create policy "members read messages" on public.messages for select to authenticated
using (public.is_room_member(room_id,auth.uid()));
drop policy if exists "members send messages" on public.messages;
create policy "members send messages" on public.messages for insert to authenticated
with check (sender_id=auth.uid() and public.is_room_member(room_id,auth.uid()));

insert into storage.buckets (id,name,public,file_size_limit,allowed_mime_types)
values ('chat-files','chat-files',false,26214400,null)
on conflict (id) do update set public=false,file_size_limit=26214400;

drop policy if exists "room members upload files" on storage.objects;
create policy "room members upload files" on storage.objects for insert to authenticated
with check (bucket_id='chat-files' and public.is_room_member((storage.foldername(name))[1]::uuid,auth.uid()));
drop policy if exists "room members read files" on storage.objects;
create policy "room members read files" on storage.objects for select to authenticated
using (bucket_id='chat-files' and public.is_room_member((storage.foldername(name))[1]::uuid,auth.uid()));

do $$
begin
  alter publication supabase_realtime add table public.messages;
exception when duplicate_object then null;
when undefined_object then null;
end $$;
