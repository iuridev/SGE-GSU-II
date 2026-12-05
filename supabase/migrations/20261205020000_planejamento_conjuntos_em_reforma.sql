-- Conjuntos separados para reforma (ex.: FUNAP) NÃO entram nos "prontos para
-- uso": não há garantia de que voltem a tempo do início do ano letivo.
-- A escola informa o número à parte, só para a regional ter visibilidade;
-- ele não entra no saldo nem nas sugestões de remanejamento.

alter table public.planejamento_conjuntos
  add column if not exists conjuntos_em_reforma integer not null default 0
    check (conjuntos_em_reforma >= 0);

comment on column public.planejamento_conjuntos.conjuntos_em_reforma is
  'Conjuntos separados para reforma (informativo; não conta no saldo).';
comment on column public.planejamento_conjuntos.conjuntos_prontos is
  'Conjuntos completos em condição de uso, SEM contar os separados para reforma.';
