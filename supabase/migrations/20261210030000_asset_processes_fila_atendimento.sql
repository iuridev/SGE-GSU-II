-- Fila de atendimento do Patrimônio:
--  * em_atendimento_em: marca o processo que a Regional está atendendo agora
--    (fica no topo da fila do seu tipo, com selo "Em atendimento").
--  * fila_retorno_em: quando a escola responde a uma devolução (status sai de
--    'CORREÇÃO'), o processo volta logo atrás do que está em atendimento, em vez
--    de voltar à posição por antiguidade. Zerado ao concluir ou devolver de novo.
alter table public.asset_processes add column if not exists em_atendimento_em timestamptz;
alter table public.asset_processes add column if not exists fila_retorno_em timestamptz;
