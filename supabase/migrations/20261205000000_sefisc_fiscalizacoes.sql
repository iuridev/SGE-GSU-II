-- SEFISC: relatórios mensais de fiscalização de contratos (começa pelo
-- contrato de LIMPEZA). Todo mês o chefe da SEFISC importa a planilha
-- exportada do sistema de fiscalização (link do Drive ou upload .xlsx).
--
--   sefisc_importacoes   → um registro por serviço × mês (de onde veio, quem
--                          importou, quando). Reimportar o mesmo mês SUBSTITUI.
--   sefisc_fiscalizacoes → uma linha por escola × serviço × mês: nota,
--                          % de liberação, valores e glosa. É a base da
--                          evolução histórica de cada escola.
--
-- A gravação passa pela RPC sefisc_importar_mes (atômica: apaga o mês e
-- regrava). Ela é SECURITY INVOKER, então a RLS abaixo continua valendo.

create table if not exists public.sefisc_importacoes (
  id uuid primary key default gen_random_uuid(),
  servico text not null default 'LIMPEZA',
  ano integer not null check (ano between 2000 and 2100),
  mes integer not null check (mes between 1 and 12),
  fonte_url text,
  arquivo_nome text,
  total_escolas integer not null default 0,
  imported_by uuid references public.profiles(id) on delete set null,
  imported_at timestamptz not null default now(),
  constraint sefisc_importacoes_unq unique (servico, ano, mes)
);

create table if not exists public.sefisc_fiscalizacoes (
  id uuid primary key default gen_random_uuid(),
  importacao_id uuid not null references public.sefisc_importacoes(id) on delete cascade,
  servico text not null default 'LIMPEZA',
  ano integer not null,
  mes integer not null,
  contrato text,
  processo text,
  codigo_escola text not null,
  escola_nome text not null,
  escola_id uuid references public.schools(id) on delete set null,
  diretoria text,
  status text,
  preenchimento text,
  nota numeric(6,2),
  percentual_liberacao numeric(6,2),
  valor_cronograma numeric(14,2),
  valor_pagar numeric(14,2),
  diferenca numeric(14,2),
  created_at timestamptz not null default now(),
  constraint sefisc_fiscalizacoes_unq unique (servico, ano, mes, codigo_escola)
);

create index if not exists sefisc_fiscalizacoes_periodo_idx on public.sefisc_fiscalizacoes (servico, ano, mes);
create index if not exists sefisc_fiscalizacoes_escola_idx on public.sefisc_fiscalizacoes (codigo_escola);

comment on table public.sefisc_importacoes is 'SEFISC: uma importação mensal de relatório de fiscalização por serviço (ex.: LIMPEZA).';
comment on table public.sefisc_fiscalizacoes is 'SEFISC: resultado mensal da fiscalização por escola (nota, % liberação, valores, glosa).';

-- RLS: painel interno da chefia da SEFISC — mesmo recorte do Cronograma.
alter table public.sefisc_importacoes enable row level security;
alter table public.sefisc_fiscalizacoes enable row level security;

do $$
declare t text;
begin
  foreach t in array array['sefisc_importacoes', 'sefisc_fiscalizacoes'] loop
    execute format('drop policy if exists "%1$s: leitura admin" on public.%1$I', t);
    execute format($p$create policy "%1$s: leitura admin" on public.%1$I
      for select to authenticated
      using (exists (
        select 1 from public.profiles p
        where p.id = auth.uid()
          and p.role::text in ('regional_admin', 'manage_admin', 'admin', 'chefe_departamento')
      ))$p$, t);

    execute format('drop policy if exists "%1$s: escrita admin" on public.%1$I', t);
    execute format($p$create policy "%1$s: escrita admin" on public.%1$I
      for all to authenticated
      using (exists (
        select 1 from public.profiles p
        where p.id = auth.uid() and p.role::text in ('regional_admin', 'manage_admin', 'admin')
      ))
      with check (exists (
        select 1 from public.profiles p
        where p.id = auth.uid() and p.role::text in ('regional_admin', 'manage_admin', 'admin')
      ))$p$, t);

    execute format('drop trigger if exists trg_block_write_readonly on public.%I', t);
    execute format('create trigger trg_block_write_readonly before insert or delete or update
      on public.%I for each row execute function public.block_write_for_readonly_roles()', t);

    execute format('grant all on table public.%I to authenticated', t);
    execute format('grant all on table public.%I to service_role', t);
  end loop;
end $$;

-- Importação atômica de um mês. p_linhas é um array JSON de objetos com as
-- mesmas chaves das colunas de sefisc_fiscalizacoes. Reimportar o mesmo
-- serviço/mês apaga as linhas anteriores (cascade) e regrava.
create or replace function public.sefisc_importar_mes(
  p_servico text,
  p_ano integer,
  p_mes integer,
  p_fonte_url text,
  p_arquivo_nome text,
  p_linhas jsonb
) returns uuid
language plpgsql
security invoker
set search_path = public
as $$
declare
  v_id uuid;
begin
  if jsonb_typeof(p_linhas) <> 'array' or jsonb_array_length(p_linhas) = 0 then
    raise exception 'Nenhuma linha para importar.';
  end if;

  delete from public.sefisc_importacoes
   where servico = p_servico and ano = p_ano and mes = p_mes;

  insert into public.sefisc_importacoes (servico, ano, mes, fonte_url, arquivo_nome, total_escolas, imported_by)
  values (p_servico, p_ano, p_mes, nullif(p_fonte_url, ''), nullif(p_arquivo_nome, ''),
          jsonb_array_length(p_linhas), auth.uid())
  returning id into v_id;

  insert into public.sefisc_fiscalizacoes (
    importacao_id, servico, ano, mes, contrato, processo, codigo_escola, escola_nome,
    escola_id, diretoria, status, preenchimento, nota, percentual_liberacao,
    valor_cronograma, valor_pagar, diferenca
  )
  select v_id, p_servico, p_ano, p_mes,
         l->>'contrato', l->>'processo', l->>'codigo_escola', l->>'escola_nome',
         nullif(l->>'escola_id', '')::uuid, l->>'diretoria', l->>'status', l->>'preenchimento',
         nullif(l->>'nota', '')::numeric, nullif(l->>'percentual_liberacao', '')::numeric,
         nullif(l->>'valor_cronograma', '')::numeric, nullif(l->>'valor_pagar', '')::numeric,
         nullif(l->>'diferenca', '')::numeric
    from jsonb_array_elements(p_linhas) l;

  return v_id;
end;
$$;

grant execute on function public.sefisc_importar_mes(text, integer, integer, text, text, jsonb) to authenticated;
