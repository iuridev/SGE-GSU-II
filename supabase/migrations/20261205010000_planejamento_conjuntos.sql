-- Planejamento anual de conjuntos de alunos (1 conjunto = 1 cadeira + 1 carteira).
--
-- Cada escola informa, para o ano letivo planejado:
--   - quantos conjuntos tem PRONTOS PARA USO;
--   - qual é o seu maior turno e quantas turmas ele tem.
-- A necessidade é turmas_maior_turno × 39 (constante no front:
-- src/lib/planejamentoConjuntos.ts). Saldo = prontos − necessidade.
--
-- O regional_admin vê quem está em déficit e quem está sobrando, recebe uma
-- sugestão de remanejamento pela menor distância entre escolas e autoriza as
-- transferências (tabela planejamento_conjuntos_remanejamentos), que passam a
-- compor o saldo projetado de cada escola.

create table if not exists public.planejamento_conjuntos (
  id uuid primary key default gen_random_uuid(),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  updated_by uuid references public.profiles(id) on delete set null,

  ano integer not null check (ano between 2020 and 2100),
  school_id uuid not null references public.schools(id) on delete cascade,

  conjuntos_prontos integer not null check (conjuntos_prontos >= 0),
  maior_turno text not null check (maior_turno in (
    'MANHA', 'TARDE', 'NOITE', 'INTEGRAL_9H', 'INTEGRAL_7H_MANHA', 'INTEGRAL_7H_TARDE'
  )),
  turmas_maior_turno integer not null check (turmas_maior_turno >= 0),
  observacoes text,

  constraint planejamento_conjuntos_escola_ano unique (ano, school_id)
);

create index if not exists planejamento_conjuntos_ano_idx on public.planejamento_conjuntos (ano);

comment on table public.planejamento_conjuntos is 'Resposta anual de cada escola: conjuntos de alunos prontos para uso e turmas do maior turno (necessidade = turmas × 39).';

create table if not exists public.planejamento_conjuntos_remanejamentos (
  id uuid primary key default gen_random_uuid(),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  autorizado_por uuid references public.profiles(id) on delete set null,

  ano integer not null check (ano between 2020 and 2100),
  origem_school_id uuid not null references public.schools(id) on delete cascade,
  destino_school_id uuid not null references public.schools(id) on delete cascade,
  quantidade integer not null check (quantidade > 0),
  distancia_km numeric(8, 2),
  -- true quando o remanejamento veio da sugestão automática.
  sugerido boolean not null default false,

  status text not null default 'AUTORIZADO' check (status in ('AUTORIZADO', 'CONCLUIDO', 'CANCELADO')),
  concluido_em timestamptz,
  observacoes text,

  constraint planejamento_conjuntos_remanej_escolas_distintas check (origem_school_id <> destino_school_id)
);

create index if not exists planejamento_conjuntos_remanej_ano_idx on public.planejamento_conjuntos_remanejamentos (ano);
create index if not exists planejamento_conjuntos_remanej_origem_idx on public.planejamento_conjuntos_remanejamentos (origem_school_id);
create index if not exists planejamento_conjuntos_remanej_destino_idx on public.planejamento_conjuntos_remanejamentos (destino_school_id);

comment on table public.planejamento_conjuntos_remanejamentos is 'Remanejamentos de conjuntos de alunos autorizados pela regional entre escolas.';

create or replace function public.planejamento_conjuntos_touch()
returns trigger
language plpgsql
as $$
begin
  new.updated_at := now();
  return new;
end;
$$;

drop trigger if exists trg_planejamento_conjuntos_touch on public.planejamento_conjuntos;
create trigger trg_planejamento_conjuntos_touch
  before update on public.planejamento_conjuntos
  for each row execute function public.planejamento_conjuntos_touch();

drop trigger if exists trg_planejamento_conjuntos_remanej_touch on public.planejamento_conjuntos_remanejamentos;
create trigger trg_planejamento_conjuntos_remanej_touch
  before update on public.planejamento_conjuntos_remanejamentos
  for each row execute function public.planejamento_conjuntos_touch();

-- ---------------------------------------------------------------------------
-- RLS
-- Respostas: a escola lê/escreve só a sua; administração regional lê e
-- escreve todas; supervisor, dirigente e chefe_departamento só leem.
alter table public.planejamento_conjuntos enable row level security;

drop policy if exists "planejamento_conjuntos: leitura" on public.planejamento_conjuntos;
create policy "planejamento_conjuntos: leitura" on public.planejamento_conjuntos
  for select to authenticated
  using (exists (
    select 1 from public.profiles p
    where p.id = auth.uid()
      and (p.role::text in ('regional_admin', 'manage_admin', 'admin', 'chefe_departamento', 'supervisor', 'dirigente')
           or (p.role::text = 'school_manager' and p.school_id = planejamento_conjuntos.school_id))
  ));

drop policy if exists "planejamento_conjuntos: escrita" on public.planejamento_conjuntos;
create policy "planejamento_conjuntos: escrita" on public.planejamento_conjuntos
  for all to authenticated
  using (exists (
    select 1 from public.profiles p
    where p.id = auth.uid()
      and (p.role::text in ('regional_admin', 'manage_admin', 'admin')
           or (p.role::text = 'school_manager' and p.school_id = planejamento_conjuntos.school_id))
  ))
  with check (exists (
    select 1 from public.profiles p
    where p.id = auth.uid()
      and (p.role::text in ('regional_admin', 'manage_admin', 'admin')
           or (p.role::text = 'school_manager' and p.school_id = planejamento_conjuntos.school_id))
  ));

-- Remanejamentos: só a administração regional autoriza/altera; a escola
-- enxerga os que a envolvem (como origem ou destino).
alter table public.planejamento_conjuntos_remanejamentos enable row level security;

drop policy if exists "planejamento_conjuntos_remanej: leitura" on public.planejamento_conjuntos_remanejamentos;
create policy "planejamento_conjuntos_remanej: leitura" on public.planejamento_conjuntos_remanejamentos
  for select to authenticated
  using (exists (
    select 1 from public.profiles p
    where p.id = auth.uid()
      and (p.role::text in ('regional_admin', 'manage_admin', 'admin', 'chefe_departamento', 'supervisor', 'dirigente')
           or (p.role::text = 'school_manager'
               and p.school_id in (planejamento_conjuntos_remanejamentos.origem_school_id,
                                   planejamento_conjuntos_remanejamentos.destino_school_id)))
  ));

drop policy if exists "planejamento_conjuntos_remanej: escrita admin" on public.planejamento_conjuntos_remanejamentos;
create policy "planejamento_conjuntos_remanej: escrita admin" on public.planejamento_conjuntos_remanejamentos
  for all to authenticated
  using (exists (
    select 1 from public.profiles p
    where p.id = auth.uid() and p.role::text in ('regional_admin', 'manage_admin', 'admin')
  ))
  with check (exists (
    select 1 from public.profiles p
    where p.id = auth.uid() and p.role::text in ('regional_admin', 'manage_admin', 'admin')
  ));

drop trigger if exists trg_block_write_readonly on public.planejamento_conjuntos;
create trigger trg_block_write_readonly before insert or delete or update
  on public.planejamento_conjuntos for each row
  execute function public.block_write_for_readonly_roles();

drop trigger if exists trg_block_write_readonly on public.planejamento_conjuntos_remanejamentos;
create trigger trg_block_write_readonly before insert or delete or update
  on public.planejamento_conjuntos_remanejamentos for each row
  execute function public.block_write_for_readonly_roles();

grant all on table public.planejamento_conjuntos to authenticated;
grant all on table public.planejamento_conjuntos to service_role;
grant all on table public.planejamento_conjuntos_remanejamentos to authenticated;
grant all on table public.planejamento_conjuntos_remanejamentos to service_role;
