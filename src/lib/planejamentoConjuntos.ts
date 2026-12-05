// Planejamento anual de conjuntos de alunos (1 conjunto = 1 cadeira + 1 carteira).
// Ver migration 20261205010000_planejamento_conjuntos.sql e a página
// src/pages/PlanejamentoConjuntos.tsx.
//
// Necessidade da escola = turmas do maior turno × CONJUNTOS_POR_TURMA.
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
  /** Prontos para uso — NÃO inclui os separados para reforma. */
  conjuntos_prontos: number;
  /** Separados para reforma: só informativo, não entra no saldo. */
  conjuntos_em_reforma: number;
  maior_turno: Turno;
  turmas_maior_turno: number;
  observacoes: string | null;
  updated_at: string;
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

export type Situacao = 'DEFICIT' | 'SOBRA' | 'EQUILIBRADA' | 'SEM_RESPOSTA';

export interface SaldoEscola {
  escola: EscolaBase;
  resposta: RespostaConjuntos | null;
  prontos: number;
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

export function necessidadeConjuntos(turmas: number): number {
  return Math.max(0, Math.floor(turmas || 0)) * CONJUNTOS_POR_TURMA;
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

export function situacaoDoSaldo(saldo: number, respondeu: boolean): Situacao {
  if (!respondeu) return 'SEM_RESPOSTA';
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
    const prontos = resposta?.conjuntos_prontos ?? 0;
    const necessidade = resposta ? necessidadeConjuntos(resposta.turmas_maior_turno) : 0;
    const saldo = prontos - necessidade;
    const env = enviados.get(escola.id) || 0;
    const rec = recebidos.get(escola.id) || 0;
    const saldoProjetado = saldo - env + rec;
    return {
      escola, resposta, prontos, necessidade, saldo,
      enviados: env, recebidos: rec, saldoProjetado,
      situacao: situacaoDoSaldo(saldoProjetado, !!resposta),
    };
  });
}

export interface ResumoRede {
  totalEscolas: number;
  responderam: number;
  prontos: number;
  /** Separados para reforma (fora do saldo). */
  emReforma: number;
  necessidade: number;
  deficitTotal: number;
  sobraTotal: number;
  escolasDeficit: number;
  escolasSobra: number;
  /** sobra − déficit: negativo = nem remanejando tudo a rede se resolve. */
  saldoRede: number;
}

export function resumoRede(saldos: SaldoEscola[]): ResumoRede {
  const resp = saldos.filter(s => s.resposta);
  const deficit = resp.filter(s => s.saldoProjetado < 0);
  const sobra = resp.filter(s => s.saldoProjetado > 0);
  const deficitTotal = deficit.reduce((t, s) => t - s.saldoProjetado, 0);
  const sobraTotal = sobra.reduce((t, s) => t + s.saldoProjetado, 0);
  return {
    totalEscolas: saldos.length,
    responderam: resp.length,
    prontos: resp.reduce((t, s) => t + s.prontos, 0),
    emReforma: resp.reduce((t, s) => t + (s.resposta?.conjuntos_em_reforma || 0), 0),
    necessidade: resp.reduce((t, s) => t + s.necessidade, 0),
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
    if (!s.resposta) continue;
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
    .filter(s => s.resposta && s.escola.id !== destinoId && s.saldoProjetado - margem > 0)
    .map(s => ({ saldo: s, disponivel: s.saldoProjetado - margem, km: distanciaKm(s.escola, destino.escola) }))
    .sort((a, b) => (a.km ?? Number.POSITIVE_INFINITY) - (b.km ?? Number.POSITIVE_INFINITY));
}

export function formatarKm(km: number | null | undefined): string {
  if (km == null) return 's/ coordenadas';
  return `${km.toLocaleString('pt-BR', { maximumFractionDigits: 1, minimumFractionDigits: 1 })} km`;
}
