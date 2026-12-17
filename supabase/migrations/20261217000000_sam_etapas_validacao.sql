-- Validação, pela URE (regional_admin), da situação de uma etapa do SAM
-- Patrimônio informada pela escola no formulário semanal. Ex.: a escola diz
-- que a etapa está INCOMPLETA mas a URE conferiu que está COMPLETA.
-- A validação prevalece sobre a resposta da escola a partir de `validado_em`
-- (vale para a resposta vigente naquele momento e para todas as seguintes),
-- até ser removida. Uma validação por escola × etapa.
create table if not exists public.sam_etapas_validacao (
  id uuid primary key default gen_random_uuid(),
  school_id uuid not null references public.schools(id) on delete cascade,
  etapa text not null,       -- rótulo da etapa como vem do formulário
  etapa_chave text not null, -- rótulo normalizado (sem acento, maiúsculo, espaços simples)
  status text not null check (status in ('C', 'I', 'NA')),
  observacao text,
  validado_por uuid references public.profiles(id) on delete set null,
  validado_por_nome text,
  validado_em timestamptz not null default now(),
  unique (school_id, etapa_chave)
);

create index if not exists sam_etapas_validacao_school_idx on public.sam_etapas_validacao (school_id);

alter table public.sam_etapas_validacao enable row level security;

drop policy if exists "sam_etapas_validacao: leitura" on public.sam_etapas_validacao;
create policy "sam_etapas_validacao: leitura" on public.sam_etapas_validacao
  for select to authenticated using (true);

drop policy if exists "sam_etapas_validacao: escrita regional" on public.sam_etapas_validacao;
create policy "sam_etapas_validacao: escrita regional" on public.sam_etapas_validacao
  for all to authenticated
  using (exists (
    select 1 from public.profiles p
    where p.id = auth.uid() and p.role::text = 'regional_admin'
  ))
  with check (exists (
    select 1 from public.profiles p
    where p.id = auth.uid() and p.role::text = 'regional_admin'
  ));
