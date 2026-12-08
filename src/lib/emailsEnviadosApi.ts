// Acesso aos e-mails enviados às escolas — ficam na planilha Google (aba
// Emails_Enviados), lida e gravada pela Edge Function emails-enviados-planilha.
import { supabase } from './supabase';
import type { EmailEnviado, EscolaDestino } from './emailsEnviados';

async function chamar<T = Record<string, unknown>>(body: Record<string, unknown>): Promise<T> {
  const { data, error } = await supabase.functions.invoke('emails-enviados-planilha', { body });
  if (error) {
    const ctx = await (error as { context?: Response }).context?.json?.().catch(() => null);
    throw new Error(ctx?.error ?? error.message);
  }
  if (data?.error) throw new Error(data.error);
  return data as T;
}

export interface DadosEmail {
  setor: string;
  ano: number;
  numero: number | null; // null = o servidor atribui o próximo
  data_envio: string;
  assunto: string;
  corpo: string;
  todas_escolas: boolean;
  escolas: EscolaDestino[];
  destinatarios_outros: string;
  observacoes: string;
}

export const listarEmails = () =>
  chamar<{ emails: EmailEnviado[]; planilhaUrl: string }>({ action: 'listar' });

export const criarEmail = (dados: DadosEmail) =>
  chamar<{ id: string; numero: number; referencia: string }>({ action: 'criar', ...dados });

export const editarEmail = (id: string, dados: DadosEmail) =>
  chamar<{ referencia: string }>({ action: 'editar', id, ...dados });

export const excluirEmail = (id: string) => chamar({ action: 'excluir', id });
