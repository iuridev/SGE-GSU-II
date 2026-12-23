import { supabase } from './supabase';

// Tema sazonal do layout (tabela tema_sistema, linha única). O tema atual é o
// padrão; o sazonal só vale com ativo = true e hoje entre inicio e fim
// (inclusive), contando a data de Brasília.

export type TemaSazonal = 'natal';

export interface TemaSistemaConfig {
  tema: TemaSazonal;
  ativo: boolean;
  inicio: string | null; // YYYY-MM-DD
  fim: string | null;    // YYYY-MM-DD
  updated_at?: string;
}

export const EVENTO_TEMA_ALTERADO = 'sge-tema-alterado';

export function hojeBrasilia(agora = new Date()): string {
  // en-CA formata como YYYY-MM-DD
  return agora.toLocaleDateString('en-CA', { timeZone: 'America/Sao_Paulo' });
}

export function temaVigente(cfg: TemaSistemaConfig | null, hoje = hojeBrasilia()): TemaSazonal | null {
  if (!cfg || !cfg.ativo || !cfg.inicio || !cfg.fim) return null;
  return hoje >= cfg.inicio && hoje <= cfg.fim ? cfg.tema : null;
}

export async function carregarTemaSistema(): Promise<TemaSistemaConfig | null> {
  const { data, error } = await (supabase as any)
    .from('tema_sistema')
    .select('tema, ativo, inicio, fim, updated_at')
    .eq('id', 1)
    .maybeSingle();
  if (error) {
    console.error('Erro ao carregar tema do sistema:', error);
    return null;
  }
  return (data as TemaSistemaConfig | null) ?? null;
}

export async function salvarTemaSistema(cfg: Omit<TemaSistemaConfig, 'updated_at'>, userId: string | null) {
  const { error } = await (supabase as any)
    .from('tema_sistema')
    .update({ ...cfg, updated_at: new Date().toISOString(), updated_by: userId })
    .eq('id', 1);
  if (error) throw error;
  window.dispatchEvent(new Event(EVENTO_TEMA_ALTERADO));
}
