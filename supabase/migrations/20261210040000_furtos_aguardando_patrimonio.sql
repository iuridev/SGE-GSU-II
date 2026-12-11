-- Sinistro de equipamento que ainda não tinha nº de patrimônio quando foi
-- furtado: a baixa no SAM não pode ser feita até o bem receber patrimônio.
-- Marcado, o processo sai da "Fila de Sinistros — Baixa no SAM" e vai para a
-- fila própria "Aguardando nº de patrimônio" (ordenada por aguardando_patrimonio_em).
alter table public.processos_furtos add column if not exists aguardando_patrimonio boolean not null default false;
alter table public.processos_furtos add column if not exists aguardando_patrimonio_em timestamptz;
