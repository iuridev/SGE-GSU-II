-- Planejamento de conjuntos: cada parte responde o que é seu.
--   - regional_admin informa o MAIOR TURNO e a QUANTIDADE DE TURMAS dele;
--   - a escola informa os CONJUNTOS PRONTOS PARA USO e a observação.
-- Os conjuntos separados para reforma passam a vir do levantamento da FUNAP
-- (planilha da página Reforma FUNAP); a coluna conjuntos_em_reforma fica sem
-- uso (legado).
--
-- Como qualquer um dos lados pode criar a linha primeiro, as colunas de cada
-- parte passam a aceitar nulo (= ainda não informado).

alter table public.planejamento_conjuntos alter column conjuntos_prontos drop not null;
alter table public.planejamento_conjuntos alter column maior_turno drop not null;
alter table public.planejamento_conjuntos alter column turmas_maior_turno drop not null;

alter table public.planejamento_conjuntos
  add column if not exists turmas_atualizado_em timestamptz,
  add column if not exists turmas_atualizado_por uuid references public.profiles(id) on delete set null,
  add column if not exists prontos_atualizado_em timestamptz;

-- Linhas já existentes foram preenchidas pela escola com tudo junto.
update public.planejamento_conjuntos
   set turmas_atualizado_em = coalesce(turmas_atualizado_em, updated_at),
       prontos_atualizado_em = coalesce(prontos_atualizado_em, updated_at)
 where turmas_atualizado_em is null or prontos_atualizado_em is null;

comment on column public.planejamento_conjuntos.conjuntos_em_reforma is
  'LEGADO — sem uso. Os itens em reforma vêm do levantamento da FUNAP.';
comment on column public.planejamento_conjuntos.maior_turno is
  'Informado pela URE (regional_admin). Nulo = ainda não informado.';
comment on column public.planejamento_conjuntos.turmas_maior_turno is
  'Informado pela URE (regional_admin). Nulo = ainda não informado.';
comment on column public.planejamento_conjuntos.conjuntos_prontos is
  'Informado pela escola: conjuntos completos em condição de uso, SEM os separados para reforma. Nulo = ainda não informado.';

-- A escola não altera turno/turmas; a URE é quem define. Também carimba
-- quando cada parte foi atualizada.
create or replace function public.planejamento_conjuntos_partes()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_role text;
begin
  select p.role::text into v_role from public.profiles p where p.id = auth.uid();

  if v_role = 'school_manager' then
    if tg_op = 'INSERT' then
      new.maior_turno := null;
      new.turmas_maior_turno := null;
      new.turmas_atualizado_em := null;
      new.turmas_atualizado_por := null;
    else
      new.maior_turno := old.maior_turno;
      new.turmas_maior_turno := old.turmas_maior_turno;
      new.turmas_atualizado_em := old.turmas_atualizado_em;
      new.turmas_atualizado_por := old.turmas_atualizado_por;
    end if;
  end if;

  if tg_op = 'INSERT' then
    if new.maior_turno is not null or new.turmas_maior_turno is not null then
      new.turmas_atualizado_em := now();
      new.turmas_atualizado_por := auth.uid();
    end if;
    if new.conjuntos_prontos is not null then
      new.prontos_atualizado_em := now();
    end if;
  else
    if new.maior_turno is distinct from old.maior_turno
       or new.turmas_maior_turno is distinct from old.turmas_maior_turno then
      new.turmas_atualizado_em := now();
      new.turmas_atualizado_por := auth.uid();
    end if;
    if new.conjuntos_prontos is distinct from old.conjuntos_prontos
       or new.observacoes is distinct from old.observacoes then
      new.prontos_atualizado_em := now();
    end if;
  end if;

  return new;
end;
$$;

drop trigger if exists trg_planejamento_conjuntos_partes on public.planejamento_conjuntos;
create trigger trg_planejamento_conjuntos_partes
  before insert or update on public.planejamento_conjuntos
  for each row execute function public.planejamento_conjuntos_partes();
