-- Agendamento de atendimento via Teams (SEOM / SEFISC).
--
-- O regional_admin cadastra os horários disponíveis por setor
-- (teams_disponibilidades). O gestor da escola só consegue solicitar um desses
-- horários livres (teams_agendamentos, status PENDENTE). O regional_admin
-- analisa: defere (com link do Teams opcional), indefere (motivo) ou remarca
-- para outro horário (remarcado_de guarda o horário original).
-- Um horário fica ocupado enquanto houver solicitação PENDENTE ou DEFERIDA nele
-- (índice único parcial: duas escolas não pegam o mesmo horário).

create table if not exists public.teams_disponibilidades (
  id uuid primary key default gen_random_uuid(),
  created_at timestamptz not null default now(),
  created_by uuid references public.profiles(id) on delete set null,
  setor text not null check (setor in ('SEOM', 'SEFISC')),
  inicio timestamptz not null,
  fim timestamptz not null,
  ativo boolean not null default true,
  observacao text,
  constraint teams_disp_fim_depois_inicio check (fim > inicio),
  constraint teams_disp_setor_inicio unique (setor, inicio)
);

create index if not exists teams_disp_inicio_idx on public.teams_disponibilidades (inicio);

comment on table public.teams_disponibilidades is 'Horários que a regional abre para atendimento via Teams, por setor (SEOM/SEFISC).';

create table if not exists public.teams_agendamentos (
  id uuid primary key default gen_random_uuid(),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),

  school_id uuid not null references public.schools(id) on delete cascade,
  solicitante_id uuid references public.profiles(id) on delete set null,
  solicitante_nome text,
  contato_nome text not null,
  contato_telefone text not null,

  disponibilidade_id uuid not null references public.teams_disponibilidades(id) on delete restrict,
  -- Copiados do horário (preenchidos pela trigger) para exibir e filtrar.
  setor text not null check (setor in ('SEOM', 'SEFISC')),
  inicio timestamptz not null,
  fim timestamptz not null,

  assunto text not null,

  status text not null default 'PENDENTE'
    check (status in ('PENDENTE', 'DEFERIDO', 'INDEFERIDO', 'CANCELADO')),
  resposta text,
  link_teams text,
  remarcado_de timestamptz,
  analisado_por uuid references public.profiles(id) on delete set null,
  analisado_por_nome text,
  analisado_em timestamptz,
  cancelado_em timestamptz
);

create unique index if not exists teams_agend_horario_ocupado
  on public.teams_agendamentos (disponibilidade_id)
  where status in ('PENDENTE', 'DEFERIDO');
create index if not exists teams_agend_school_idx on public.teams_agendamentos (school_id);
create index if not exists teams_agend_inicio_idx on public.teams_agendamentos (inicio);

comment on table public.teams_agendamentos is 'Solicitações de atendimento via Teams feitas pelas escolas; deferidas/indeferidas/remarcadas pelo regional_admin.';

create or replace function public.teams_is_admin()
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1 from profiles
    where id = auth.uid() and role::text in ('regional_admin', 'manage_admin', 'admin')
  );
$$;

-- Ao gravar: copia setor/início/fim do horário e valida que ele está ativo e no
-- futuro. A escola só cria PENDENTE para si; só o admin muda análise/horário.
create or replace function public.teams_agendamentos_before_write()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  d record;
  admin boolean := public.teams_is_admin();
begin
  new.updated_at := now();

  if tg_op = 'INSERT' or new.disponibilidade_id is distinct from old.disponibilidade_id then
    select * into d from teams_disponibilidades where id = new.disponibilidade_id;
    if not found then
      raise exception 'Horário não encontrado.';
    end if;
    if not d.ativo then
      raise exception 'Este horário não está mais disponível.';
    end if;
    if d.inicio <= now() then
      raise exception 'Este horário já passou. Escolha outro.';
    end if;
    new.setor := d.setor;
    new.inicio := d.inicio;
    new.fim := d.fim;
  end if;

  if not admin then
    if tg_op = 'INSERT' then
      new.status := 'PENDENTE';
      new.resposta := null;
      new.link_teams := null;
      new.remarcado_de := null;
      new.analisado_por := null;
      new.analisado_por_nome := null;
      new.analisado_em := null;
      new.cancelado_em := null;
      new.solicitante_id := auth.uid();
    else
      -- Escola só pode cancelar a própria solicitação (pendente ou deferida).
      if new.status <> 'CANCELADO' or old.status not in ('PENDENTE', 'DEFERIDO')
         or new.disponibilidade_id is distinct from old.disponibilidade_id
         or new.resposta is distinct from old.resposta
         or new.link_teams is distinct from old.link_teams
         or new.school_id is distinct from old.school_id then
        raise exception 'A escola só pode cancelar a própria solicitação.';
      end if;
      new.cancelado_em := now();
    end if;
  end if;

  return new;
end;
$$;

drop trigger if exists trg_teams_agendamentos_before_write on public.teams_agendamentos;
create trigger trg_teams_agendamentos_before_write
  before insert or update on public.teams_agendamentos
  for each row execute function public.teams_agendamentos_before_write();

-- Horários ocupados (só os ids): a escola não enxerga as solicitações das
-- outras escolas, mas precisa saber quais horários já foram tomados.
create or replace function public.teams_horarios_ocupados()
returns setof uuid
language sql
stable
security definer
set search_path = public
as $$
  select disponibilidade_id from teams_agendamentos
  where status in ('PENDENTE', 'DEFERIDO') and inicio > now() - interval '1 day';
$$;

grant execute on function public.teams_horarios_ocupados() to authenticated;
grant execute on function public.teams_is_admin() to authenticated;

-- ---------------------------------------------------------------------------
-- RLS
alter table public.teams_disponibilidades enable row level security;

drop policy if exists "teams_disp: leitura" on public.teams_disponibilidades;
create policy "teams_disp: leitura" on public.teams_disponibilidades
  for select to authenticated using (true);

drop policy if exists "teams_disp: escrita admin" on public.teams_disponibilidades;
create policy "teams_disp: escrita admin" on public.teams_disponibilidades
  for all to authenticated
  using (public.teams_is_admin())
  with check (public.teams_is_admin());

alter table public.teams_agendamentos enable row level security;

drop policy if exists "teams_agend: leitura" on public.teams_agendamentos;
create policy "teams_agend: leitura" on public.teams_agendamentos
  for select to authenticated
  using (exists (
    select 1 from public.profiles p
    where p.id = auth.uid()
      and (p.role::text in ('regional_admin', 'manage_admin', 'admin', 'chefe_departamento')
           or (p.role::text = 'school_manager' and p.school_id = teams_agendamentos.school_id))
  ));

drop policy if exists "teams_agend: escola solicita" on public.teams_agendamentos;
create policy "teams_agend: escola solicita" on public.teams_agendamentos
  for insert to authenticated
  with check (
    public.teams_is_admin()
    or exists (
      select 1 from public.profiles p
      where p.id = auth.uid() and p.role::text = 'school_manager' and p.school_id = teams_agendamentos.school_id
    )
  );

drop policy if exists "teams_agend: atualizacao" on public.teams_agendamentos;
create policy "teams_agend: atualizacao" on public.teams_agendamentos
  for update to authenticated
  using (
    public.teams_is_admin()
    or exists (
      select 1 from public.profiles p
      where p.id = auth.uid() and p.role::text = 'school_manager' and p.school_id = teams_agendamentos.school_id
    )
  )
  with check (
    public.teams_is_admin()
    or exists (
      select 1 from public.profiles p
      where p.id = auth.uid() and p.role::text = 'school_manager' and p.school_id = teams_agendamentos.school_id
    )
  );

drop policy if exists "teams_agend: exclusao admin" on public.teams_agendamentos;
create policy "teams_agend: exclusao admin" on public.teams_agendamentos
  for delete to authenticated using (public.teams_is_admin());

drop trigger if exists trg_block_write_readonly on public.teams_disponibilidades;
create trigger trg_block_write_readonly before insert or delete or update
  on public.teams_disponibilidades for each row
  execute function public.block_write_for_readonly_roles();

drop trigger if exists trg_block_write_readonly on public.teams_agendamentos;
create trigger trg_block_write_readonly before insert or delete or update
  on public.teams_agendamentos for each row
  execute function public.block_write_for_readonly_roles();

grant all on table public.teams_disponibilidades to authenticated;
grant all on table public.teams_disponibilidades to service_role;
grant all on table public.teams_agendamentos to authenticated;
grant all on table public.teams_agendamentos to service_role;
