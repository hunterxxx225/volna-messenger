-- 027: опросы, автоудаление сообщений, жалобы, видео-аватар

-- ---------- опросы ----------
alter table public.messages drop constraint if exists messages_kind_check;
alter table public.messages add constraint messages_kind_check
  check (kind in ('text','photo','video_note','file','voice','video','poll'));

create table if not exists public.polls (
  id bigserial primary key,
  message_id bigint not null unique references public.messages(id) on delete cascade,
  chat_id uuid not null references public.chats(id) on delete cascade,
  question text not null,
  multiple boolean not null default false,
  anonymous boolean not null default false,
  created_by uuid not null references public.profiles(id) on delete cascade,
  created_at timestamptz not null default now()
);

create table if not exists public.poll_options (
  id bigserial primary key,
  poll_id bigint not null references public.polls(id) on delete cascade,
  pos integer not null default 0,
  text text not null
);
create index if not exists poll_options_poll_idx on public.poll_options(poll_id, pos);

create table if not exists public.poll_votes (
  poll_id bigint not null references public.polls(id) on delete cascade,
  option_id bigint not null references public.poll_options(id) on delete cascade,
  user_id uuid not null references public.profiles(id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (poll_id, option_id, user_id)
);

alter table public.polls enable row level security;
alter table public.poll_options enable row level security;
alter table public.poll_votes enable row level security;

drop policy if exists polls_read on public.polls;
drop policy if exists poll_options_read on public.poll_options;
drop policy if exists poll_votes_read on public.poll_votes;

create policy polls_read on public.polls
  for select to authenticated using (public.is_member(chat_id));
create policy poll_options_read on public.poll_options
  for select to authenticated using (
    exists (select 1 from public.polls p where p.id = poll_id and public.is_member(p.chat_id))
  );
create policy poll_votes_read on public.poll_votes
  for select to authenticated using (
    exists (select 1 from public.polls p where p.id = poll_id and public.is_member(p.chat_id))
  );

create or replace function public.create_poll(
  p_chat uuid,
  p_question text,
  p_options text[],
  p_multiple boolean default false,
  p_anonymous boolean default false
)
returns bigint
language plpgsql
security definer
set search_path = public
as $$
declare
  q text := btrim(coalesce(p_question, ''));
  opts text[];
  o text;
  mid bigint;
  pid bigint;
  i integer := 0;
begin
  if not public.is_member(p_chat) then raise exception 'E_NO_ACCESS'; end if;
  if length(q) < 1 or length(q) > 300 then raise exception 'E_QUESTION_LEN'; end if;

  select array_agg(btrim(x)) into opts
    from unnest(p_options) x
   where btrim(x) <> '';
  if opts is null or array_length(opts, 1) < 2 then
    raise exception 'E_NEED_TWO_OPTIONS';
  end if;
  if array_length(opts, 1) > 10 then raise exception 'E_MAX_OPTIONS'; end if;

  insert into public.messages(chat_id, user_id, kind, text)
  values (p_chat, auth.uid(), 'poll', q)
  returning id into mid;

  insert into public.polls(message_id, chat_id, question, multiple, anonymous, created_by)
  values (mid, p_chat, q, coalesce(p_multiple, false), coalesce(p_anonymous, false), auth.uid())
  returning id into pid;

  foreach o in array opts loop
    i := i + 1;
    insert into public.poll_options(poll_id, pos, text) values (pid, i, o);
  end loop;

  return mid;
end;
$$;

create or replace function public.poll_vote(p_message bigint, p_option bigint)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  pl record;
  opt record;
  had boolean;
begin
  select * into pl from public.polls where message_id = p_message;
  if pl is null then raise exception 'E_POLL_NOT_FOUND'; end if;
  if not public.is_member(pl.chat_id) then raise exception 'E_NO_ACCESS'; end if;

  select * into opt from public.poll_options where id = p_option and poll_id = pl.id;
  if opt is null then raise exception 'E_OPTION_NOT_FOUND'; end if;

  select exists(
    select 1 from public.poll_votes where poll_id = pl.id and user_id = auth.uid()
  ) into had;

  if not pl.multiple and had then
    delete from public.poll_votes where poll_id = pl.id and user_id = auth.uid();
  end if;

  if exists(
    select 1 from public.poll_votes
     where poll_id = pl.id and option_id = p_option and user_id = auth.uid()
  ) then
    delete from public.poll_votes
     where poll_id = pl.id and option_id = p_option and user_id = auth.uid();
  else
    insert into public.poll_votes(poll_id, option_id, user_id)
    values (pl.id, p_option, auth.uid());
  end if;
end;
$$;

create or replace function public.poll_data(p_chat uuid, p_ids bigint[])
returns table (
  message_id bigint, poll_id bigint, question text,
  multiple boolean, anonymous boolean,
  option_id bigint, option_text text, votes integer, mine boolean
)
language sql
stable
security definer
set search_path = public
as $$
  select m.id, pl.id, pl.question, pl.multiple, pl.anonymous,
         o.id, o.text,
         (select count(*)::integer from public.poll_votes v where v.option_id = o.id),
         exists(select 1 from public.poll_votes v2
                 where v2.option_id = o.id and v2.user_id = auth.uid())
    from public.messages m
    join public.polls pl on pl.message_id = m.id
    join public.poll_options o on o.poll_id = pl.id
   where m.chat_id = p_chat
     and m.id = any(p_ids)
     and public.is_member(p_chat)
   order by pl.id, o.pos, o.id;
$$;

grant execute on function public.create_poll(uuid, text, text[], boolean, boolean) to authenticated;
grant execute on function public.poll_vote(bigint, bigint) to authenticated;
grant execute on function public.poll_data(uuid, bigint[]) to authenticated;

-- ---------- автоудаление сообщений ----------
alter table public.chats add column if not exists ttl_hours integer not null default 0;
alter table public.messages add column if not exists expires_at timestamptz;
create index if not exists messages_expires_idx on public.messages(expires_at) where expires_at is not null;

create or replace function public.purge_expired_messages()
returns integer
language plpgsql
security definer
set search_path = public
as $$
declare
  n integer;
begin
  update public.messages
     set deleted = true, text = null, media_url = null
   where expires_at is not null
     and expires_at < now()
     and deleted = false;
  get diagnostics n = row_count;
  return n;
end;
$$;

-- ---------- жалобы ----------
create table if not exists public.reports (
  id bigserial primary key,
  message_id bigint references public.messages(id) on delete set null,
  chat_id uuid references public.chats(id) on delete set null,
  reporter_id uuid not null references public.profiles(id) on delete cascade,
  reason text not null default '',
  status text not null default 'new' check (status in ('new','done','rejected')),
  created_at timestamptz not null default now()
);
create index if not exists reports_status_idx on public.reports(status, created_at desc);

alter table public.reports enable row level security;

drop policy if exists reports_insert on public.reports;
create policy reports_insert on public.reports
  for insert to authenticated with check (reporter_id = auth.uid());

grant insert on public.reports to authenticated;

-- ---------- видео-аватар ----------
alter table public.profiles add column if not exists avatar_video text;
