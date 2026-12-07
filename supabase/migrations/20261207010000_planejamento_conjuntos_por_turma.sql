-- Capacidade física das salas varia: o padrão continua 39 conjuntos por turma
-- (CONJUNTOS_POR_TURMA no front), mas a URE pode informar outro número por
-- escola. Nulo = usa o padrão. Só a URE altera (a escola não).

alter table public.planejamento_conjuntos
  add column if not exists conjuntos_por_turma integer
    check (conjuntos_por_turma is null or conjuntos_por_turma between 1 and 200);

comment on column public.planejamento_conjuntos.conjuntos_por_turma is
  'Conjuntos por turma definidos pela URE para a escola (capacidade física das salas). Nulo = padrão 39.';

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
      new.conjuntos_por_turma := null;
      new.turmas_atualizado_em := null;
      new.turmas_atualizado_por := null;
    else
      new.maior_turno := old.maior_turno;
      new.turmas_maior_turno := old.turmas_maior_turno;
      new.conjuntos_por_turma := old.conjuntos_por_turma;
      new.turmas_atualizado_em := old.turmas_atualizado_em;
      new.turmas_atualizado_por := old.turmas_atualizado_por;
    end if;
  end if;

  if tg_op = 'INSERT' then
    if new.maior_turno is not null or new.turmas_maior_turno is not null or new.conjuntos_por_turma is not null then
      new.turmas_atualizado_em := now();
      new.turmas_atualizado_por := auth.uid();
    end if;
    if new.conjuntos_prontos is not null then
      new.prontos_atualizado_em := now();
    end if;
  else
    if new.maior_turno is distinct from old.maior_turno
       or new.turmas_maior_turno is distinct from old.turmas_maior_turno
       or new.conjuntos_por_turma is distinct from old.conjuntos_por_turma then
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
