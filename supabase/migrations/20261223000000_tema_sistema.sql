-- Tema visual sazonal do sistema.
--
-- O tema atual é o padrão. O regional_admin pode agendar um tema sazonal
-- (por enquanto só 'natal') para um período: entre inicio e fim (datas,
-- inclusive, fuso de Brasília) todo o layout usa o tema. Linha única (id = 1).

create table if not exists public.tema_sistema (
  id smallint primary key default 1 check (id = 1),
  tema text not null default 'natal' check (tema in ('natal')),
  ativo boolean not null default false,
  inicio date,
  fim date,
  updated_at timestamptz not null default now(),
  updated_by uuid references public.profiles(id) on delete set null,
  constraint tema_sistema_periodo check (inicio is null or fim is null or fim >= inicio)
);

comment on table public.tema_sistema is 'Tema sazonal do layout (linha única). Vigente quando ativo e hoje está entre inicio e fim.';

insert into public.tema_sistema (id) values (1) on conflict (id) do nothing;

alter table public.tema_sistema enable row level security;

-- Leitura liberada (inclusive tela de login, sem sessão): só contém o período.
drop policy if exists "tema_sistema: leitura" on public.tema_sistema;
create policy "tema_sistema: leitura" on public.tema_sistema
  for select to anon, authenticated using (true);

drop policy if exists "tema_sistema: escrita admin" on public.tema_sistema;
create policy "tema_sistema: escrita admin" on public.tema_sistema
  for update to authenticated
  using (public.teams_is_admin())
  with check (public.teams_is_admin());

grant select on public.tema_sistema to anon, authenticated;
grant update on public.tema_sistema to authenticated;
