// Acesso aos dados da SEFISC — ficam na planilha Google (abas SEFISC_*),
// lida e gravada pela Edge Function sefisc-planilha.
import { supabase } from './supabase';
import type { Importacao, LinhaFiscalizacao, Servico } from './sefisc';

export async function chamarPlanilha<T = Record<string, unknown>>(body: Record<string, unknown>): Promise<T> {
  const { data, error } = await supabase.functions.invoke('sefisc-planilha', { body });
  if (error) {
    const ctx = await (error as { context?: Response }).context?.json?.().catch(() => null);
    throw new Error(ctx?.error ?? error.message);
  }
  if (data?.error) throw new Error(data.error);
  return data as T;
}

const numOuNulo = (v: unknown) => (v === null || v === undefined || v === '' ? null : Number(v));

export interface DadosServico {
  importacoes: Importacao[];
  linhas: LinhaFiscalizacao[];
  planilhaUrl: string;
}

/** Importações ativas e linhas de um contrato, com números normalizados. */
export async function listarServico(servico: Servico): Promise<DadosServico> {
  const r = await chamarPlanilha<DadosServico>({ action: 'listar', servico });
  return {
    planilhaUrl: r.planilhaUrl,
    importacoes: r.importacoes.map((i) => ({ ...i, ano: Number(i.ano), mes: Number(i.mes), total_escolas: Number(i.total_escolas) })),
    linhas: r.linhas.map((l) => ({
      ...l,
      ano: Number(l.ano),
      mes: Number(l.mes),
      nota: numOuNulo(l.nota),
      percentual_liberacao: numOuNulo(l.percentual_liberacao),
      valor_cronograma: numOuNulo(l.valor_cronograma),
      valor_pagar: numOuNulo(l.valor_pagar),
      diferenca: numOuNulo(l.diferenca),
    })),
  };
}
