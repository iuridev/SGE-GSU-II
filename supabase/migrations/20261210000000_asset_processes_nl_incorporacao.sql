-- Doação de Material Permanente: depois da incorporação no SAM Patrimônio o
-- processo segue via SEI ao SEAFIN, que gera a NL de incorporação.
-- seafin_enviado_em marca o envio; nl_incorporacao/nl_incorporacao_data são
-- preenchidos quando o SEAFIN devolve a NL. Enviado e sem NL = pendente de
-- cobrança ao SEAFIN.
alter table public.asset_processes add column if not exists seafin_enviado_em date;
alter table public.asset_processes add column if not exists nl_incorporacao text;
alter table public.asset_processes add column if not exists nl_incorporacao_data date;
