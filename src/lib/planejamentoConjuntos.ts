// Planejamento anual de conjuntos de alunos (1 conjunto = 1 cadeira + 1 carteira).
// Ver migration 20261205010000_planejamento_conjuntos.sql e a página
// src/pages/PlanejamentoConjuntos.tsx.
//
// Quem responde: a URE (regional_admin) informa o maior turno e as turmas; a
// escola informa os conjuntos prontos para uso. Os itens separados para
// reforma vêm do levantamento da FUNAP (só informativo, fora do saldo).
//
// Necessidade da escola = turmas do maior turno × conjuntos por turma
// (padrão CONJUNTOS_POR_TURMA; a URE pode definir outro por escola conforme a
// capacidade física das salas).
// Saldo = conjuntos prontos − necessidade (> 0 sobra, < 0 déficit).
// Saldo projetado = saldo − enviados + recebidos (remanejamentos autorizados
// ou concluídos; cancelados não contam).

export const CONJUNTOS_POR_TURMA = 39;

export const TURNOS = [
  'MANHA', 'TARDE', 'NOITE', 'INTEGRAL_9H', 'INTEGRAL_7H_MANHA', 'INTEGRAL_7H_TARDE',
] as const;
export type Turno = typeof TURNOS[number];

export const TURNO_LABEL: Record<Turno, string> = {
  MANHA: 'Manhã',
  TARDE: 'Tarde',
  NOITE: 'Noite',
  INTEGRAL_9H: 'Integral 9h',
  INTEGRAL_7H_MANHA: 'Integral 7h (manhã)',
  INTEGRAL_7H_TARDE: 'Integral 7h (tarde)',
};

export type StatusRemanejamento = 'AUTORIZADO' | 'CONCLUIDO' | 'CANCELADO';

export interface EscolaBase {
  id: string;
  name: string;
  latitude: number | null;
  longitude: number | null;
}

export interface RespostaConjuntos {
  id: string;
  ano: number;
  school_id: string;
  /** Informado pela escola. Prontos para uso — NÃO inclui os separados para reforma. null = não informado. */
  conjuntos_prontos: number | null;
  /** Informado pela URE. null = não informado. */
  maior_turno: Turno | null;
  /** Informado pela URE. null = não informado. */
  turmas_maior_turno: number | null;
  /** Definido pela URE (capacidade das salas). null/ausente = padrão CONJUNTOS_POR_TURMA. */
  conjuntos_por_turma?: number | null;
  /** Observação da escola. */
  observacoes: string | null;
  updated_at: string;
  turmas_atualizado_em?: string | null;
  prontos_atualizado_em?: string | null;
}

export interface Remanejamento {
  id: string;
  ano: number;
  origem_school_id: string;
  destino_school_id: string;
  quantidade: number;
  distancia_km: number | null;
  sugerido: boolean;
  status: StatusRemanejamento;
  concluido_em: string | null;
  observacoes: string | null;
  created_at: string;
}

/**
 * SEM_RESPOSTA: a escola ainda não informou os conjuntos prontos.
 * AGUARDANDO_URE: a escola informou, mas a URE ainda não informou turno/turmas.
 */
export type Situacao = 'DEFICIT' | 'SOBRA' | 'EQUILIBRADA' | 'AGUARDANDO_URE' | 'SEM_RESPOSTA';

export interface SaldoEscola {
  escola: EscolaBase;
  resposta: RespostaConjuntos | null;
  /** A escola informou os conjuntos prontos. */
  escolaRespondeu: boolean;
  /** A URE informou turno e turmas. */
  ureRespondeu: boolean;
  /** As duas partes responderam: entra no saldo e nas sugestões. */
  completa: boolean;
  prontos: number;
  /** Conjuntos por turma usados no cálculo (padrão ou definido pela URE). */
  porTurma: number;
  necessidade: number;
  /** prontos − necessidade, antes de qualquer remanejamento. */
  saldo: number;
  enviados: number;
  recebidos: number;
  /** saldo − enviados + recebidos. */
  saldoProjetado: number;
  situacao: Situacao;
}

export interface Sugestao {
  origemId: string;
  destinoId: string;
  quantidade: number;
  distanciaKm: number | null;
}

/** Ano letivo que está sendo planejado: a partir de agosto já é o próximo. */
export function anoPlanejamentoPadrao(hoje: Date = new Date()): number {
  return hoje.getMonth() >= 7 ? hoje.getFullYear() + 1 : hoje.getFullYear();
}

/** Conjuntos por turma da escola: o valor da URE se válido, senão o padrão. */
export function conjuntosPorTurma(valor: number | null | undefined): number {
  const n = Math.floor(Number(valor));
  return Number.isFinite(n) && n > 0 ? n : CONJUNTOS_POR_TURMA;
}

export function necessidadeConjuntos(turmas: number, porTurma?: number | null): number {
  return Math.max(0, Math.floor(turmas || 0)) * conjuntosPorTurma(porTurma);
}

/** Distância em linha reta (km) entre duas coordenadas — fórmula de Haversine. */
export function distanciaKm(
  a: { latitude: number | null; longitude: number | null },
  b: { latitude: number | null; longitude: number | null },
): number | null {
  if (a.latitude == null || a.longitude == null || b.latitude == null || b.longitude == null) return null;
  const R = 6371;
  const rad = (g: number) => (g * Math.PI) / 180;
  const dLat = rad(b.latitude - a.latitude);
  const dLon = rad(b.longitude - a.longitude);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(rad(a.latitude)) * Math.cos(rad(b.latitude)) * Math.sin(dLon / 2) ** 2;
  return 2 * R * Math.asin(Math.min(1, Math.sqrt(h)));
}

export function situacaoDoSaldo(saldo: number, escolaRespondeu: boolean, ureRespondeu = true): Situacao {
  if (!escolaRespondeu) return 'SEM_RESPOSTA';
  if (!ureRespondeu) return 'AGUARDANDO_URE';
  if (saldo < 0) return 'DEFICIT';
  if (saldo > 0) return 'SOBRA';
  return 'EQUILIBRADA';
}

export function calcularSaldos(
  escolas: EscolaBase[],
  respostas: RespostaConjuntos[],
  remanejamentos: Remanejamento[],
): SaldoEscola[] {
  const porEscola = new Map(respostas.map(r => [r.school_id, r]));
  const enviados = new Map<string, number>();
  const recebidos = new Map<string, number>();
  for (const r of remanejamentos) {
    if (r.status === 'CANCELADO') continue;
    enviados.set(r.origem_school_id, (enviados.get(r.origem_school_id) || 0) + r.quantidade);
    recebidos.set(r.destino_school_id, (recebidos.get(r.destino_school_id) || 0) + r.quantidade);
  }
  return escolas.map(escola => {
    const resposta = porEscola.get(escola.id) || null;
    const escolaRespondeu = resposta?.conjuntos_prontos != null;
    const ureRespondeu = resposta?.turmas_maior_turno != null;
    const completa = escolaRespondeu && ureRespondeu;
    const prontos = resposta?.conjuntos_prontos ?? 0;
    const porTurma = conjuntosPorTurma(resposta?.conjuntos_por_turma);
    const necessidade = ureRespondeu ? necessidadeConjuntos(resposta!.turmas_maior_turno!, porTurma) : 0;
    const saldo = completa ? prontos - necessidade : 0;
    const env = enviados.get(escola.id) || 0;
    const rec = recebidos.get(escola.id) || 0;
    const saldoProjetado = saldo - env + rec;
    return {
      escola, resposta, escolaRespondeu, ureRespondeu, completa, prontos, porTurma, necessidade, saldo,
      enviados: env, recebidos: rec, saldoProjetado,
      situacao: situacaoDoSaldo(saldoProjetado, escolaRespondeu, ureRespondeu),
    };
  });
}

export interface ResumoRede {
  totalEscolas: number;
  /** Escolas que informaram os conjuntos prontos. */
  responderam: number;
  /** Escolas com turno/turmas informados pela URE. */
  turmasInformadas: number;
  /** Escolas com as duas partes respondidas (entram no saldo). */
  completas: number;
  prontos: number;
  necessidade: number;
  deficitTotal: number;
  sobraTotal: number;
  escolasDeficit: number;
  escolasSobra: number;
  /** sobra − déficit: negativo = nem remanejando tudo a rede se resolve. */
  saldoRede: number;
}

export function resumoRede(saldos: SaldoEscola[]): ResumoRede {
  const resp = saldos.filter(s => s.completa);
  const deficit = resp.filter(s => s.saldoProjetado < 0);
  const sobra = resp.filter(s => s.saldoProjetado > 0);
  const deficitTotal = deficit.reduce((t, s) => t - s.saldoProjetado, 0);
  const sobraTotal = sobra.reduce((t, s) => t + s.saldoProjetado, 0);
  return {
    totalEscolas: saldos.length,
    responderam: saldos.filter(s => s.escolaRespondeu).length,
    turmasInformadas: saldos.filter(s => s.ureRespondeu).length,
    completas: resp.length,
    prontos: saldos.reduce((t, s) => t + (s.escolaRespondeu ? s.prontos : 0), 0),
    necessidade: saldos.reduce((t, s) => t + s.necessidade, 0),
    deficitTotal,
    sobraTotal,
    escolasDeficit: deficit.length,
    escolasSobra: sobra.length,
    saldoRede: sobraTotal - deficitTotal,
  };
}

/**
 * Sugere remanejamentos das escolas com sobra para as escolas em déficit,
 * priorizando sempre o par mais próximo (guloso pela menor distância).
 *
 * - `reserva`: conjuntos que cada doadora mantém além da própria necessidade
 *   (margem de segurança); só o que passar disso é oferecido.
 * - Escolas sem coordenadas entram por último (distância desconhecida).
 */
export function sugerirRemanejamentos(saldos: SaldoEscola[], reserva = 0): Sugestao[] {
  const margem = Math.max(0, Math.floor(reserva || 0));
  const disponivel = new Map<string, number>();
  const falta = new Map<string, number>();
  for (const s of saldos) {
    if (!s.completa) continue;
    if (s.saldoProjetado - margem > 0) disponivel.set(s.escola.id, s.saldoProjetado - margem);
    else if (s.saldoProjetado < 0) falta.set(s.escola.id, -s.saldoProjetado);
  }
  if (!disponivel.size || !falta.size) return [];

  const porId = new Map(saldos.map(s => [s.escola.id, s.escola]));
  const pares: { o: string; d: string; km: number | null }[] = [];
  for (const o of disponivel.keys()) {
    for (const d of falta.keys()) {
      pares.push({ o, d, km: distanciaKm(porId.get(o)!, porId.get(d)!) });
    }
  }
  pares.sort((a, b) => {
    const ka = a.km ?? Number.POSITIVE_INFINITY;
    const kb = b.km ?? Number.POSITIVE_INFINITY;
    if (ka !== kb) return ka - kb;
    // Desempate estável: atende primeiro quem tem o maior déficit.
    const fd = (falta.get(b.d) || 0) - (falta.get(a.d) || 0);
    if (fd) return fd;
    return a.o.localeCompare(b.o) || a.d.localeCompare(b.d);
  });

  const agregadas = new Map<string, Sugestao>();
  for (const p of pares) {
    const disp = disponivel.get(p.o) || 0;
    const precisa = falta.get(p.d) || 0;
    if (disp <= 0 || precisa <= 0) continue;
    const qtd = Math.min(disp, precisa);
    disponivel.set(p.o, disp - qtd);
    falta.set(p.d, precisa - qtd);
    const chave = `${p.o}|${p.d}`;
    const atual = agregadas.get(chave);
    if (atual) atual.quantidade += qtd;
    else agregadas.set(chave, { origemId: p.o, destinoId: p.d, quantidade: qtd, distanciaKm: p.km });
  }
  return [...agregadas.values()];
}

/** Doadoras ordenadas pela distância até a escola destino (para escolha manual). */
export function doadorasProximas(saldos: SaldoEscola[], destinoId: string, reserva = 0) {
  const destino = saldos.find(s => s.escola.id === destinoId);
  if (!destino) return [];
  const margem = Math.max(0, Math.floor(reserva || 0));
  return saldos
    .filter(s => s.completa && s.escola.id !== destinoId && s.saldoProjetado - margem > 0)
    .map(s => ({ saldo: s, disponivel: s.saldoProjetado - margem, km: distanciaKm(s.escola, destino.escola) }))
    .sort((a, b) => (a.km ?? Number.POSITIVE_INFINITY) - (b.km ?? Number.POSITIVE_INFINITY));
}

export function formatarKm(km: number | null | undefined): string {
  if (km == null) return 's/ coordenadas';
  return `${km.toLocaleString('pt-BR', { maximumFractionDigits: 1, minimumFractionDigits: 1 })} km`;
}

// ---------------------------------------------------------------------------
// Itens separados para reforma — vêm do levantamento da FUNAP (edge function
// reforma-funap: listar_respostas + listar_atendimentos). Só informativo: não
// entram no saldo (não há garantia de que voltem a tempo do ano letivo).

/** Resposta do levantamento FUNAP (campos usados aqui; números vêm como texto do Sheets). */
export interface FunapRespostaLite {
  id: string;
  escola_id: string;
  ciclo?: string;
  cja05_carteiras?: string | number;
  cja05_cadeiras?: string | number;
  cja06_carteiras?: string | number;
  cja06_cadeiras?: string | number;
}

export interface FunapAtendimentoLite {
  resposta_id: string;
  atendimento?: string;
  recebimento_data?: string;
  atend_cja05_carteiras?: string | number;
  atend_cja05_cadeiras?: string | number;
  atend_cja06_carteiras?: string | number;
  atend_cja06_cadeiras?: string | number;
}

export interface ItensReforma {
  carteiras: number;
  cadeiras: number;
  /** Ciclo do levantamento FUNAP usado. */
  ciclo: number;
}

const num = (v: unknown) => {
  const n = Number(v);
  return Number.isFinite(n) && n > 0 ? Math.floor(n) : 0;
};

/**
 * Itens que cada escola mantém separados para reforma: a resposta do ciclo
 * FUNAP mais recente da escola, descontado o que já voltou reformado
 * (atendimentos ATENDIDA com recebimento confirmado pela escola).
 */
export function itensEmReformaPorEscola(
  respostas: FunapRespostaLite[],
  atendimentos: FunapAtendimentoLite[],
): Map<string, ItensReforma> {
  const ultima = new Map<string, FunapRespostaLite>();
  const cicloDe = (r: FunapRespostaLite) => Math.max(1, Math.floor(Number(r.ciclo) || 1));
  for (const r of respostas) {
    if (!r.escola_id) continue;
    const atual = ultima.get(r.escola_id);
    if (!atual || cicloDe(r) > cicloDe(atual)) ultima.set(r.escola_id, r);
  }
  const voltou = new Map<string, { carteiras: number; cadeiras: number }>();
  for (const a of atendimentos) {
    if (a.atendimento !== 'ATENDIDA' || !a.recebimento_data) continue;
    const v = voltou.get(a.resposta_id) || { carteiras: 0, cadeiras: 0 };
    v.carteiras += num(a.atend_cja05_carteiras) + num(a.atend_cja06_carteiras);
    v.cadeiras += num(a.atend_cja05_cadeiras) + num(a.atend_cja06_cadeiras);
    voltou.set(a.resposta_id, v);
  }
  const out = new Map<string, ItensReforma>();
  for (const [escolaId, r] of ultima) {
    const v = voltou.get(r.id) || { carteiras: 0, cadeiras: 0 };
    const carteiras = Math.max(0, num(r.cja05_carteiras) + num(r.cja06_carteiras) - v.carteiras);
    const cadeiras = Math.max(0, num(r.cja05_cadeiras) + num(r.cja06_cadeiras) - v.cadeiras);
    out.set(escolaId, { carteiras, cadeiras, ciclo: cicloDe(r) });
  }
  return out;
}

export function formatarItensReforma(i: ItensReforma | undefined | null): string {
  if (!i || (!i.carteiras && !i.cadeiras)) return '';
  return `${i.carteiras.toLocaleString('pt-BR')} cart. / ${i.cadeiras.toLocaleString('pt-BR')} cad.`;
}
