-- Processos de doação sem NL de incorporação que vieram da gestão anterior:
-- marcados para não aparecerem como pendência de envio/cobrança ao SEAFIN.
alter table public.asset_processes add column if not exists nl_gestao_anterior boolean not null default false;
