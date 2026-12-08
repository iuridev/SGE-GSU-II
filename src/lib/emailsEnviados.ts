// E-mails enviados às escolas (numeração por setor/ano) — tipos e regras puras
// (sem React nem Supabase), para a página EmailsEnviados.tsx e para os testes.
// Os dados ficam na planilha Google (aba Emails_Enviados), lida e gravada pela
// Edge Function emails-enviados-planilha.

export const SETORES_PADRAO = ['SEOM', 'SEFISC'];

export interface EscolaDestino { id: string; nome: string }

export interface EmailEnviado {
  id: string;
  setor: string;
  ano: number;
  numero: number;
  data_envio: string; // YYYY-MM-DD
  assunto: string;
  corpo: string;
  todas_escolas: boolean;
  escolas: EscolaDestino[];
  destinatarios_outros: string;
  observacoes: string;
  criado_por: string;
  criado_em: string;
  atualizado_por: string;
  atualizado_em: string;
}

const DIACRITICS = new RegExp('[\\u0300-\\u036f]', 'g');
export const normalizar = (s: string | null | undefined) =>
  (s || '').normalize('NFD').replace(DIACRITICS, '').toLowerCase().trim();

/** Setor sempre em maiúsculas, sem acento e sem espaços (ex.: "Seom" → "SEOM"). */
export const normalizarSetor = (s: string) =>
  (s || '').normalize('NFD').replace(DIACRITICS, '').toUpperCase().replace(/[^A-Z0-9-]/g, '');

export const numeroFormatado = (numero: number) => String(numero).padStart(2, '0');

/** "E-mail SEOM nº 07/2026" */
export const referencia = (e: Pick<EmailEnviado, 'setor' | 'numero' | 'ano'>) =>
  `E-mail ${e.setor} nº ${numeroFormatado(e.numero)}/${e.ano}`;

/** Próximo número livre do setor no ano (maior + 1; começa em 1). */
export function proximoNumero(emails: Pick<EmailEnviado, 'setor' | 'ano' | 'numero'>[], setor: string, ano: number): number {
  let max = 0;
  for (const e of emails) if (e.setor === setor && e.ano === ano && e.numero > max) max = e.numero;
  return max + 1;
}

export function numeroEmUso(
  emails: Pick<EmailEnviado, 'id' | 'setor' | 'ano' | 'numero'>[],
  setor: string, ano: number, numero: number, ignorarId?: string | null,
): boolean {
  return emails.some(e => e.id !== ignorarId && e.setor === setor && e.ano === ano && e.numero === numero);
}

/** Setores padrão + os que já aparecem nos registros, sem repetição. */
export function setoresDisponiveis(emails: Pick<EmailEnviado, 'setor'>[]): string[] {
  const extras = Array.from(new Set(emails.map(e => e.setor).filter(s => s && !SETORES_PADRAO.includes(s)))).sort();
  return [...SETORES_PADRAO, ...extras];
}

export function resumoDestinatarios(e: Pick<EmailEnviado, 'todas_escolas' | 'escolas' | 'destinatarios_outros'>): string {
  const partes: string[] = [];
  if (e.todas_escolas) partes.push('Todas as escolas');
  else if (e.escolas.length === 1) partes.push(e.escolas[0].nome);
  else if (e.escolas.length > 1) partes.push(`${e.escolas.length} escolas`);
  if (e.destinatarios_outros.trim()) partes.push(e.destinatarios_outros.trim());
  return partes.join(' + ') || '—';
}

/** O e-mail foi para esta escola (diretamente ou por ter ido a todas)? */
export const enviadoParaEscola = (e: Pick<EmailEnviado, 'todas_escolas' | 'escolas'>, escolaId: string) =>
  e.todas_escolas || e.escolas.some(x => x.id === escolaId);

// Tira "nº", "n°", "no." etc. para "seom nº 7" achar "SEOM nº 07/2026".
const RUIDO_NUMERO = /^(n[º°o]?\.?|numero)$/;

/**
 * Busca livre: cada termo precisa aparecer em algum lugar do e-mail
 * (setor, número com ou sem zero à esquerda, nº/ano, assunto, texto,
 * escolas, outros destinatários, observações). Termos só com dígitos
 * comparam com o número exato, para "7" não trazer o nº 17.
 */
export function buscarEmails<T extends EmailEnviado>(emails: T[], busca: string): T[] {
  const termos = normalizar(busca).replace(/[º°]/g, ' ').split(/\s+/).filter(t => t && !RUIDO_NUMERO.test(t));
  if (!termos.length) return emails;
  return emails.filter(e => {
    const texto = normalizar([
      e.setor, e.assunto, e.corpo, e.destinatarios_outros, e.observacoes,
      e.todas_escolas ? 'todas as escolas' : '', ...e.escolas.map(x => x.nome),
    ].join(' '));
    return termos.every(t => {
      const nAno = t.match(/^0*(\d+)\/(\d{2,4})$/);
      if (nAno) {
        const ano = nAno[2].length === 2 ? 2000 + Number(nAno[2]) : Number(nAno[2]);
        return e.numero === Number(nAno[1]) && e.ano === ano;
      }
      if (/^\d+$/.test(t)) return e.numero === Number(t) || e.ano === Number(t) || texto.includes(t);
      return texto.includes(t);
    });
  });
}

/** Mais recente primeiro: ano, depois número (desc), depois setor. */
export function ordenarEmails<T extends EmailEnviado>(emails: T[]): T[] {
  return [...emails].sort((a, b) =>
    b.ano - a.ano || b.data_envio.localeCompare(a.data_envio) || b.numero - a.numero || a.setor.localeCompare(b.setor));
}
