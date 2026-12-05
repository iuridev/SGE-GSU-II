// SEFISC — relatórios mensais de fiscalização de contratos (começando pela
// LIMPEZA). Tipos, leitura da planilha exportada pelo sistema de
// fiscalização e cálculo das métricas/alertas. Tudo aqui é função pura —
// a página só busca/grava no Supabase e desenha.
//
// A planilha mensal tem uma linha por escola com:
//   Contrato | Processo | Código Escola | Escola | Código Diretoria | Diretoria |
//   Ano | Mês | Status | Preenchimento | Nota | Percentual Liberação |
//   Valor Cronograma | Valor a Pagar | Diferença
// "Diferença" = Valor Cronograma − Valor a Pagar, ou seja, a GLOSA do mês.

export type Servico = 'LIMPEZA' | 'MERENDA';

// `cor` = cor categórica do contrato nos gráficos do Cruzamento (ordem fixa,
// validada para daltonismo; não usar as cores de status).
export const SERVICOS: { key: Servico; label: string; cor: string }[] = [
  { key: 'LIMPEZA', label: 'Limpeza', cor: '#257de0' },
  { key: 'MERENDA', label: 'Merenda', cor: '#f47230' },
];

export interface LinhaFiscalizacao {
  contrato: string;
  processo: string;
  codigo_escola: string;
  escola_nome: string;
  escola_id?: string | null;
  diretoria: string;
  ano: number;
  mes: number;
  status: string;
  preenchimento: string;
  nota: number | null;
  percentual_liberacao: number | null;
  valor_cronograma: number | null;
  valor_pagar: number | null;
  diferenca: number | null;
}

export interface Importacao {
  id: string;
  servico: Servico;
  ano: number;
  mes: number;
  fonte_url: string | null;
  arquivo_nome: string | null;
  total_escolas: number;
  imported_at: string;
}

// ---------------------------------------------------------------------------
// Parâmetros de alerta — calibrar aqui, a página e o PDF usam os mesmos.
// ---------------------------------------------------------------------------
export const LIMIARES = {
  /** Nota abaixo disso = crítica. */
  notaCritica: 70,
  /** Nota abaixo disso = atenção. */
  notaAtencao: 80,
  /** Liberação ≤ isso = crítica (perdeu 20% ou mais). */
  liberacaoCritica: 80,
  /** Queda de nota (pontos) em relação ao mês anterior que gera alerta. */
  quedaNota: 10,
  /** Meses seguidos com glosa para considerar reincidência. */
  mesesReincidencia: 2,
  /** Meses seguidos com glosa que tornam a reincidência crítica. */
  mesesReincidenciaCritica: 3,
};

export const MESES = ['Janeiro', 'Fevereiro', 'Março', 'Abril', 'Maio', 'Junho', 'Julho', 'Agosto', 'Setembro', 'Outubro', 'Novembro', 'Dezembro'];
export const MESES_CURTOS = ['jan', 'fev', 'mar', 'abr', 'mai', 'jun', 'jul', 'ago', 'set', 'out', 'nov', 'dez'];

/** Chave ordenável de período: 2026-11 → 202611. */
export const periodoKey = (ano: number, mes: number) => ano * 100 + mes;
export const nomePeriodo = (ano: number, mes: number) => `${MESES[mes - 1]}/${ano}`;
export const nomePeriodoCurto = (ano: number, mes: number) => `${MESES_CURTOS[mes - 1]}/${String(ano).slice(2)}`;
export function periodoAnterior(ano: number, mes: number) {
  return mes === 1 ? { ano: ano - 1, mes: 12 } : { ano, mes: mes - 1 };
}

// ---------------------------------------------------------------------------
// Leitura da planilha
// ---------------------------------------------------------------------------
const normalizar = (s: unknown) =>
  String(s ?? '')
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();

type Campo = keyof Omit<LinhaFiscalizacao, 'escola_id'>;

// Cabeçalho normalizado → campo. Aceita pequenas variações de grafia.
const CABECALHOS: Record<string, Campo> = {
  'contrato': 'contrato',
  'relatorio contrato': 'contrato',
  'processo': 'processo',
  'codigo escola': 'codigo_escola',
  'cod escola': 'codigo_escola',
  'cie': 'codigo_escola',
  'escola': 'escola_nome',
  'diretoria': 'diretoria',
  'ano': 'ano',
  'mes': 'mes',
  'status': 'status',
  'preenchimento': 'preenchimento',
  'nota': 'nota',
  'percentual liberacao': 'percentual_liberacao',
  'liberacao': 'percentual_liberacao',
  'valor cronograma': 'valor_cronograma',
  'valor a pagar': 'valor_pagar',
  'diferenca': 'diferenca',
  'glosa': 'diferenca',
};

const OBRIGATORIOS: Campo[] = ['codigo_escola', 'escola_nome', 'nota', 'percentual_liberacao'];

/** Converte "1.234,56", "1234.56", 1234.56 → 1234.56. */
export function paraNumero(v: unknown): number | null {
  if (v === null || v === undefined || v === '') return null;
  if (typeof v === 'number') return Number.isFinite(v) ? v : null;
  let s = String(v).trim().replace(/[R$%\s]/g, '');
  if (!s) return null;
  if (s.includes(',') && s.includes('.')) s = s.replace(/\./g, '').replace(',', '.');
  else if (s.includes(',')) s = s.replace(',', '.');
  const n = Number(s);
  return Number.isFinite(n) ? n : null;
}

/** Código da escola sem zeros à esquerda, para casar com schools.cie_code. */
export const normalizarCodigo = (v: unknown) => String(v ?? '').trim().replace(/\.0+$/, '').replace(/^0+(?=\d)/, '');

export interface ResultadoLeitura {
  linhas: LinhaFiscalizacao[];
  erros: string[];
  /** Período predominante nas linhas (o que a planilha diz ser). */
  periodo: { ano: number; mes: number } | null;
  periodosEncontrados: string[];
}

/** Lê a planilha já convertida em matriz (XLSX.utils.sheet_to_json header:1). */
export function lerPlanilha(matriz: unknown[][]): ResultadoLeitura {
  const erros: string[] = [];
  const idxCab = matriz.findIndex((r) => Array.isArray(r) && r.some((c) => CABECALHOS[normalizar(c)] === 'codigo_escola'));
  if (idxCab < 0) {
    return { linhas: [], erros: ['Cabeçalho não encontrado: a planilha precisa da coluna "Código Escola".'], periodo: null, periodosEncontrados: [] };
  }
  const cab = matriz[idxCab].map((c) => CABECALHOS[normalizar(c)]);
  const faltando = OBRIGATORIOS.filter((c) => !cab.includes(c));
  if (faltando.length) erros.push(`Colunas obrigatórias ausentes: ${faltando.join(', ')}.`);

  const linhas: LinhaFiscalizacao[] = [];
  const vistos = new Set<string>();
  matriz.slice(idxCab + 1).forEach((row, i) => {
    if (!Array.isArray(row) || row.every((c) => c === null || c === undefined || String(c).trim() === '')) return;
    const get = (campo: Campo) => {
      const j = cab.indexOf(campo);
      return j >= 0 ? row[j] : undefined;
    };
    const codigo = normalizarCodigo(get('codigo_escola'));
    const nome = String(get('escola_nome') ?? '').trim();
    if (!codigo || !nome) {
      erros.push(`Linha ${idxCab + i + 2}: sem código ou nome da escola — ignorada.`);
      return;
    }
    if (vistos.has(codigo)) {
      erros.push(`Linha ${idxCab + i + 2}: escola ${codigo} repetida — mantida só a primeira.`);
      return;
    }
    vistos.add(codigo);
    const cronograma = paraNumero(get('valor_cronograma'));
    const pagar = paraNumero(get('valor_pagar'));
    let diferenca = paraNumero(get('diferenca'));
    if (diferenca === null && cronograma !== null && pagar !== null) diferenca = Math.round((cronograma - pagar) * 100) / 100;
    linhas.push({
      contrato: String(get('contrato') ?? '').trim(),
      processo: String(get('processo') ?? '').trim(),
      codigo_escola: codigo,
      escola_nome: nome,
      diretoria: String(get('diretoria') ?? '').trim(),
      ano: paraNumero(get('ano')) ?? 0,
      mes: paraNumero(get('mes')) ?? 0,
      status: String(get('status') ?? '').trim(),
      preenchimento: String(get('preenchimento') ?? '').trim(),
      nota: paraNumero(get('nota')),
      percentual_liberacao: paraNumero(get('percentual_liberacao')),
      valor_cronograma: cronograma,
      valor_pagar: pagar,
      diferenca,
    });
  });

  const contagem = new Map<string, number>();
  for (const l of linhas) {
    if (l.ano > 0 && l.mes >= 1 && l.mes <= 12) {
      const k = `${l.ano}-${l.mes}`;
      contagem.set(k, (contagem.get(k) ?? 0) + 1);
    }
  }
  const ordenados = [...contagem.entries()].sort((a, b) => b[1] - a[1]);
  const periodo = ordenados.length
    ? { ano: Number(ordenados[0][0].split('-')[0]), mes: Number(ordenados[0][0].split('-')[1]) }
    : null;
  return {
    linhas,
    erros,
    periodo,
    periodosEncontrados: ordenados.map(([k]) => {
      const [a, m] = k.split('-').map(Number);
      return nomePeriodo(a, m);
    }),
  };
}

// ---------------------------------------------------------------------------
// Métricas do mês
// ---------------------------------------------------------------------------
export const FAIXAS_LIBERACAO = [
  { key: '100', label: '100% liberado', min: 100, cor: '#059669' },
  { key: '90', label: '90% a 99,9%', min: 90, cor: '#d97706' },
  { key: '80', label: '80% a 89,9%', min: 80, cor: '#ea580c' },
  { key: 'menor', label: 'Abaixo de 80%', min: -Infinity, cor: '#dc2626' },
] as const;
export type FaixaLiberacao = (typeof FAIXAS_LIBERACAO)[number]['key'];

export function faixaLiberacao(p: number | null): FaixaLiberacao {
  const v = p ?? 0;
  return (FAIXAS_LIBERACAO.find((f) => v >= f.min) ?? FAIXAS_LIBERACAO[3]).key;
}

export const FAIXAS_NOTA = [
  { key: 'excelente', label: '≥ 95', min: 95, cor: '#059669' },
  { key: 'boa', label: '90 – 94,9', min: 90, cor: '#10b981' },
  { key: 'regular', label: '80 – 89,9', min: 80, cor: '#d97706' },
  { key: 'baixa', label: '70 – 79,9', min: 70, cor: '#ea580c' },
  { key: 'critica', label: '< 70', min: -Infinity, cor: '#dc2626' },
] as const;

export const finalizada = (l: Pick<LinhaFiscalizacao, 'status'>) => normalizar(l.status) === 'finalizado';
const soma = (xs: (number | null)[]) => xs.reduce<number>((s, x) => s + (x ?? 0), 0);
const arred = (n: number, c = 2) => Math.round(n * 10 ** c) / 10 ** c;

export interface ResumoMes {
  escolas: number;
  finalizadas: number;
  pendentes: number;
  notaMedia: number | null;
  notaMediana: number | null;
  notaMin: number | null;
  totalCronograma: number;
  totalPagar: number;
  totalGlosa: number;
  /** % do cronograma glosado. */
  pctGlosa: number;
  escolasComGlosa: number;
  escolas100: number;
  /** % de escolas com 100% de liberação. */
  pctConformidade: number;
  porFaixaLiberacao: Record<FaixaLiberacao, number>;
  porFaixaNota: Record<string, number>;
}

export function resumirMes(linhas: LinhaFiscalizacao[]): ResumoMes {
  const notas = linhas.map((l) => l.nota).filter((n): n is number => n !== null).sort((a, b) => a - b);
  const meio = Math.floor(notas.length / 2);
  const mediana = notas.length ? (notas.length % 2 ? notas[meio] : (notas[meio - 1] + notas[meio]) / 2) : null;
  const totalCronograma = soma(linhas.map((l) => l.valor_cronograma));
  const totalPagar = soma(linhas.map((l) => l.valor_pagar));
  const totalGlosa = soma(linhas.map((l) => l.diferenca));
  const porFaixaLiberacao = { '100': 0, '90': 0, '80': 0, menor: 0 } as Record<FaixaLiberacao, number>;
  const porFaixaNota: Record<string, number> = Object.fromEntries(FAIXAS_NOTA.map((f) => [f.key, 0]));
  for (const l of linhas) {
    porFaixaLiberacao[faixaLiberacao(l.percentual_liberacao)]++;
    if (l.nota !== null) porFaixaNota[(FAIXAS_NOTA.find((f) => l.nota! >= f.min) ?? FAIXAS_NOTA[4]).key]++;
  }
  const finalizadas = linhas.filter(finalizada).length;
  return {
    escolas: linhas.length,
    finalizadas,
    pendentes: linhas.length - finalizadas,
    notaMedia: notas.length ? arred(soma(notas) / notas.length) : null,
    notaMediana: mediana === null ? null : arred(mediana),
    notaMin: notas.length ? notas[0] : null,
    totalCronograma: arred(totalCronograma),
    totalPagar: arred(totalPagar),
    totalGlosa: arred(totalGlosa),
    pctGlosa: totalCronograma > 0 ? arred((totalGlosa / totalCronograma) * 100) : 0,
    escolasComGlosa: linhas.filter((l) => (l.diferenca ?? 0) > 0.005).length,
    escolas100: porFaixaLiberacao['100'],
    pctConformidade: linhas.length ? arred((porFaixaLiberacao['100'] / linhas.length) * 100, 1) : 0,
    porFaixaLiberacao,
    porFaixaNota,
  };
}

// ---------------------------------------------------------------------------
// Histórico / evolução
// ---------------------------------------------------------------------------
export interface PontoSerie {
  ano: number;
  mes: number;
  rotulo: string;
  resumo: ResumoMes;
}

/** Agrupa todas as linhas por período (ordem cronológica). */
export function agruparPorPeriodo(linhas: LinhaFiscalizacao[]): Map<number, LinhaFiscalizacao[]> {
  const mapa = new Map<number, LinhaFiscalizacao[]>();
  for (const l of linhas) {
    const k = periodoKey(l.ano, l.mes);
    if (!mapa.has(k)) mapa.set(k, []);
    mapa.get(k)!.push(l);
  }
  return new Map([...mapa.entries()].sort((a, b) => a[0] - b[0]));
}

export function serieMensal(linhas: LinhaFiscalizacao[]): PontoSerie[] {
  return [...agruparPorPeriodo(linhas).entries()].map(([k, ls]) => {
    const ano = Math.floor(k / 100);
    const mes = k % 100;
    return { ano, mes, rotulo: nomePeriodoCurto(ano, mes), resumo: resumirMes(ls) };
  });
}

/** Histórico de uma escola, em ordem cronológica. */
export function historicoEscola(linhas: LinhaFiscalizacao[], codigo: string) {
  return linhas
    .filter((l) => l.codigo_escola === codigo)
    .sort((a, b) => periodoKey(a.ano, a.mes) - periodoKey(b.ano, b.mes));
}

const temGlosa = (l: LinhaFiscalizacao) => (l.diferenca ?? 0) > 0.005 || (l.percentual_liberacao ?? 100) < 100;

/**
 * Meses consecutivos com glosa terminando no período informado (inclusive).
 * Um mês sem dado da escola quebra a sequência.
 */
export function mesesSeguidosComGlosa(hist: LinhaFiscalizacao[], ano: number, mes: number): number {
  const porPeriodo = new Map(hist.map((l) => [periodoKey(l.ano, l.mes), l]));
  let n = 0;
  let p = { ano, mes };
  for (;;) {
    const l = porPeriodo.get(periodoKey(p.ano, p.mes));
    if (!l || !temGlosa(l)) break;
    n++;
    p = periodoAnterior(p.ano, p.mes);
  }
  return n;
}

// ---------------------------------------------------------------------------
// Alertas — "o que precisa da atenção do chefe"
// ---------------------------------------------------------------------------
export type Severidade = 'critico' | 'atencao';

export interface Alerta {
  linha: LinhaFiscalizacao;
  severidade: Severidade;
  motivos: string[];
  /** Variação da nota vs. mês anterior (pontos); null se não havia mês anterior. */
  variacaoNota: number | null;
  mesesComGlosa: number;
  /** Para ordenar: maior = mais grave. */
  peso: number;
}

const fmtNota = (n: number) => n.toLocaleString('pt-BR', { minimumFractionDigits: 1, maximumFractionDigits: 2 });

export function calcularAlertas(todas: LinhaFiscalizacao[], ano: number, mes: number): Alerta[] {
  const doMes = todas.filter((l) => l.ano === ano && l.mes === mes);
  const ant = periodoAnterior(ano, mes);
  const anteriorPorEscola = new Map(
    todas.filter((l) => l.ano === ant.ano && l.mes === ant.mes).map((l) => [l.codigo_escola, l]),
  );
  const histPorEscola = new Map<string, LinhaFiscalizacao[]>();
  for (const l of todas) {
    if (!histPorEscola.has(l.codigo_escola)) histPorEscola.set(l.codigo_escola, []);
    histPorEscola.get(l.codigo_escola)!.push(l);
  }

  const alertas: Alerta[] = [];
  for (const l of doMes) {
    const motivos: string[] = [];
    let critico = false;
    let peso = 0;
    const nota = l.nota;
    const lib = l.percentual_liberacao ?? 100;
    const anterior = anteriorPorEscola.get(l.codigo_escola);
    const variacao = anterior?.nota != null && nota != null ? arred(nota - anterior.nota) : null;
    const seguidos = mesesSeguidosComGlosa(histPorEscola.get(l.codigo_escola) ?? [], ano, mes);

    if (nota !== null && nota < LIMIARES.notaCritica) {
      motivos.push(`Nota crítica (${fmtNota(nota)})`);
      critico = true;
      peso += 40;
    } else if (nota !== null && nota < LIMIARES.notaAtencao) {
      motivos.push(`Nota baixa (${fmtNota(nota)})`);
      peso += 20;
    }
    if (lib <= LIMIARES.liberacaoCritica) {
      motivos.push(`Liberação de ${num(lib, 1)}% — glosa de ${num(arred(100 - lib, 2), 1)}%`);
      critico = true;
      peso += 30;
    } else if (lib < 100) {
      motivos.push(`Glosa de ${num(arred(100 - lib, 2), 1)}%`);
      peso += 10;
    }
    if (seguidos >= LIMIARES.mesesReincidenciaCritica) {
      motivos.push(`Reincidente: ${seguidos} meses seguidos com glosa`);
      critico = true;
      peso += 25;
    } else if (seguidos >= LIMIARES.mesesReincidencia) {
      motivos.push(`Reincidente: ${seguidos} meses seguidos com glosa`);
      peso += 15;
    }
    if (variacao !== null && variacao <= -LIMIARES.quedaNota) {
      motivos.push(`Queda de ${fmtNota(Math.abs(variacao))} pts na nota`);
      peso += 15;
    }
    if (l.status && !finalizada(l)) {
      motivos.push(`Fiscalização não finalizada (${l.status})`);
      peso += 5;
    }
    if (motivos.length === 0) continue;
    peso += (100 - (nota ?? 100)) / 10;
    alertas.push({ linha: l, severidade: critico ? 'critico' : 'atencao', motivos, variacaoNota: variacao, mesesComGlosa: seguidos, peso });
  }
  return alertas.sort((a, b) => b.peso - a.peso);
}

/** Escolas com maior melhora de nota vs. mês anterior (para destacar o positivo). */
export function maioresMelhoras(todas: LinhaFiscalizacao[], ano: number, mes: number, limite = 5) {
  const ant = periodoAnterior(ano, mes);
  const anterior = new Map(todas.filter((l) => l.ano === ant.ano && l.mes === ant.mes).map((l) => [l.codigo_escola, l]));
  return todas
    .filter((l) => l.ano === ano && l.mes === mes)
    .map((l) => {
      const a = anterior.get(l.codigo_escola);
      return { linha: l, variacao: a?.nota != null && l.nota != null ? arred(l.nota - a.nota) : null };
    })
    .filter((x): x is { linha: LinhaFiscalizacao; variacao: number } => x.variacao !== null && x.variacao > 0)
    .sort((a, b) => b.variacao - a.variacao)
    .slice(0, limite);
}

// ---------------------------------------------------------------------------
// Texto do resumo executivo (usado na tela e no PDF)
// ---------------------------------------------------------------------------
export const brl = (n: number) => n.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
export const num = (n: number | null, casas = 2) =>
  n === null ? '—' : n.toLocaleString('pt-BR', { minimumFractionDigits: casas, maximumFractionDigits: casas });

export const rotuloServico = (s: Servico) => SERVICOS.find((x) => x.key === s)?.label ?? s;

export function textoResumoExecutivo(
  servico: Servico,
  ano: number,
  mes: number,
  atual: ResumoMes,
  anterior: ResumoMes | null,
  alertas: Alerta[],
): string[] {
  const p: string[] = [];
  const criticos = alertas.filter((a) => a.severidade === 'critico').length;
  let s = `Em ${nomePeriodo(ano, mes)} foram fiscalizadas ${atual.escolas} unidades escolares no contrato de ${rotuloServico(servico).toLowerCase()}, ` +
    `com nota média de ${num(atual.notaMedia)}`;
  if (anterior?.notaMedia != null && atual.notaMedia != null) {
    const d = arred(atual.notaMedia - anterior.notaMedia);
    s += d === 0 ? ' (estável em relação ao mês anterior)' : ` (${d > 0 ? '+' : ''}${num(d)} pts em relação ao mês anterior)`;
  }
  s += `. ${atual.escolas100} escolas (${num(atual.pctConformidade, 1)}%) tiveram 100% de liberação do pagamento.`;
  p.push(s);

  let g = `O valor previsto em cronograma foi de ${brl(atual.totalCronograma)}, com ${brl(atual.totalPagar)} liberados para pagamento ` +
    `e glosa total de ${brl(atual.totalGlosa)} (${num(atual.pctGlosa)}% do cronograma), aplicada em ${atual.escolasComGlosa} escolas`;
  if (anterior) {
    const dg = arred(atual.totalGlosa - anterior.totalGlosa);
    g += dg === 0 ? '' : `; ${dg > 0 ? 'aumento' : 'redução'} de ${brl(Math.abs(dg))} frente ao mês anterior`;
  }
  p.push(g + '.');

  if (alertas.length) {
    p.push(
      `${alertas.length} escolas requerem acompanhamento${criticos ? `, sendo ${criticos} em situação crítica` : ''} ` +
      `(nota abaixo de ${LIMIARES.notaAtencao}, glosa, reincidência ou queda relevante de desempenho).`,
    );
  } else {
    p.push('Nenhuma escola apresentou situação que exija acompanhamento especial no período.');
  }
  if (atual.pendentes > 0) p.push(`${atual.pendentes} fiscalizações não estavam finalizadas no momento da importação.`);
  return p;
}

// ---------------------------------------------------------------------------
// Cruzamento entre contratos (mesma escola em Limpeza, Merenda…)
// ---------------------------------------------------------------------------
export interface ResultadoContrato {
  linha: LinhaFiscalizacao;
  alerta: Alerta | null;
}

export interface EscolaCruzada {
  codigo: string;
  nome: string;
  porServico: Partial<Record<Servico, ResultadoContrato>>;
  /** Contratos com dado da escola no mês. */
  contratos: number;
  /** Contratos em que a escola está em alerta. */
  contratosComAlerta: number;
  contratosCriticos: number;
  notaMedia: number | null;
  notaMinima: number | null;
  glosaTotal: number;
  /** Para ordenar: maior = pior. */
  peso: number;
}

/**
 * Junta, por escola (código CIE), o resultado de cada contrato no mês.
 * `porServico` = todas as linhas de cada contrato (histórico completo, para
 * os alertas de reincidência e queda funcionarem).
 */
export function cruzarContratos(
  porServico: Partial<Record<Servico, LinhaFiscalizacao[]>>,
  ano: number,
  mes: number,
): EscolaCruzada[] {
  const mapa = new Map<string, EscolaCruzada>();
  for (const [servico, todas] of Object.entries(porServico) as [Servico, LinhaFiscalizacao[]][]) {
    const alertas = new Map(calcularAlertas(todas, ano, mes).map((a) => [a.linha.codigo_escola, a]));
    for (const l of todas) {
      if (l.ano !== ano || l.mes !== mes) continue;
      if (!mapa.has(l.codigo_escola)) {
        mapa.set(l.codigo_escola, {
          codigo: l.codigo_escola, nome: l.escola_nome, porServico: {}, contratos: 0, contratosComAlerta: 0,
          contratosCriticos: 0, notaMedia: null, notaMinima: null, glosaTotal: 0, peso: 0,
        });
      }
      const e = mapa.get(l.codigo_escola)!;
      const alerta = alertas.get(l.codigo_escola) ?? null;
      e.porServico[servico] = { linha: l, alerta };
      e.contratos++;
      if (alerta) e.contratosComAlerta++;
      if (alerta?.severidade === 'critico') e.contratosCriticos++;
      e.glosaTotal = arred(e.glosaTotal + (l.diferenca ?? 0));
      e.peso += alerta?.peso ?? 0;
    }
  }
  for (const e of mapa.values()) {
    const notas = Object.values(e.porServico).map((r) => r!.linha.nota).filter((n): n is number => n !== null);
    e.notaMedia = notas.length ? arred(notas.reduce((s, n) => s + n, 0) / notas.length) : null;
    e.notaMinima = notas.length ? Math.min(...notas) : null;
    // Problema em mais de um contrato pesa mais que a soma simples.
    if (e.contratosComAlerta > 1) e.peso *= 1.5;
  }
  return [...mapa.values()].sort((a, b) => b.peso - a.peso || (a.notaMedia ?? 999) - (b.notaMedia ?? 999));
}

// ---------------------------------------------------------------------------
// Consolidado do período (todos os meses importados até o mês escolhido)
// ---------------------------------------------------------------------------
export interface PontoConsolidado extends PontoSerie {
  alertasCriticos: number;
  alertasAtencao: number;
}

export interface EscolaPeriodo {
  codigo: string;
  nome: string;
  meses: number;
  notaMedia: number | null;
  notaMin: number | null;
  /** Nota do último mês − nota do primeiro mês da escola no período. */
  tendencia: number | null;
  mesesComGlosa: number;
  /** Maior sequência de meses seguidos com glosa no período. */
  maiorSequenciaGlosa: number;
  glosaTotal: number;
  cronogramaTotal: number;
  /** Notas por período (periodoKey → nota), para o mapa de calor. */
  notas: Map<number, number | null>;
}

export interface Consolidado {
  inicio: { ano: number; mes: number };
  fim: { ano: number; mes: number };
  pontos: PontoConsolidado[];
  escolas: EscolaPeriodo[];
  totalCronograma: number;
  totalPagar: number;
  totalGlosa: number;
  pctGlosa: number;
  /** Média das notas médias mensais. */
  notaMediaPeriodo: number | null;
  /** Média do % de escolas com 100% de liberação. */
  pctConformidadeMedia: number;
  escolasDistintas: number;
  escolasComGlosaNoPeriodo: number;
  /** Escolas com glosa em 2+ meses seguidos em algum momento do período. */
  escolasReincidentes: number;
  melhorMes: PontoConsolidado | null;
  piorMes: PontoConsolidado | null;
}

/** Junta todos os meses até (ano, mes) inclusive. `null` se não há dados. */
export function consolidarAte(todas: LinhaFiscalizacao[], ano: number, mes: number): Consolidado | null {
  const limite = periodoKey(ano, mes);
  const linhas = todas.filter((l) => periodoKey(l.ano, l.mes) <= limite);
  if (!linhas.length) return null;

  const pontos: PontoConsolidado[] = serieMensal(linhas).map((p) => {
    const al = calcularAlertas(linhas, p.ano, p.mes);
    const criticos = al.filter((a) => a.severidade === 'critico').length;
    return { ...p, alertasCriticos: criticos, alertasAtencao: al.length - criticos };
  });

  const porEscola = new Map<string, LinhaFiscalizacao[]>();
  for (const l of linhas) {
    if (!porEscola.has(l.codigo_escola)) porEscola.set(l.codigo_escola, []);
    porEscola.get(l.codigo_escola)!.push(l);
  }
  const escolas: EscolaPeriodo[] = [...porEscola.entries()].map(([codigo, ls]) => {
    const hist = ls.sort((a, b) => periodoKey(a.ano, a.mes) - periodoKey(b.ano, b.mes));
    const notas = hist.map((l) => l.nota).filter((n): n is number => n !== null);
    const comNota = hist.filter((l) => l.nota !== null);
    let maiorSeq = 0;
    for (const l of hist) maiorSeq = Math.max(maiorSeq, mesesSeguidosComGlosa(hist, l.ano, l.mes));
    return {
      codigo,
      nome: hist[hist.length - 1].escola_nome,
      meses: hist.length,
      notaMedia: notas.length ? arred(soma(notas) / notas.length) : null,
      notaMin: notas.length ? Math.min(...notas) : null,
      tendencia: comNota.length >= 2 ? arred(comNota[comNota.length - 1].nota! - comNota[0].nota!) : null,
      mesesComGlosa: hist.filter(temGlosa).length,
      maiorSequenciaGlosa: maiorSeq,
      glosaTotal: arred(soma(hist.map((l) => l.diferenca))),
      cronogramaTotal: arred(soma(hist.map((l) => l.valor_cronograma))),
      notas: new Map(hist.map((l) => [periodoKey(l.ano, l.mes), l.nota])),
    };
  });

  const totalCronograma = arred(soma(linhas.map((l) => l.valor_cronograma)));
  const totalPagar = arred(soma(linhas.map((l) => l.valor_pagar)));
  const totalGlosa = arred(soma(linhas.map((l) => l.diferenca)));
  const medias = pontos.map((p) => p.resumo.notaMedia).filter((n): n is number => n !== null);
  const comNota = pontos.filter((p) => p.resumo.notaMedia !== null);
  const ordenadosNota = [...comNota].sort((a, b) => b.resumo.notaMedia! - a.resumo.notaMedia!);

  return {
    inicio: { ano: pontos[0].ano, mes: pontos[0].mes },
    fim: { ano: pontos[pontos.length - 1].ano, mes: pontos[pontos.length - 1].mes },
    pontos,
    escolas,
    totalCronograma,
    totalPagar,
    totalGlosa,
    pctGlosa: totalCronograma > 0 ? arred((totalGlosa / totalCronograma) * 100) : 0,
    notaMediaPeriodo: medias.length ? arred(soma(medias) / medias.length) : null,
    pctConformidadeMedia: arred(soma(pontos.map((p) => p.resumo.pctConformidade)) / pontos.length, 1),
    escolasDistintas: escolas.length,
    escolasComGlosaNoPeriodo: escolas.filter((e) => e.mesesComGlosa > 0).length,
    escolasReincidentes: escolas.filter((e) => e.maiorSequenciaGlosa >= LIMIARES.mesesReincidencia).length,
    melhorMes: ordenadosNota[0] ?? null,
    piorMes: ordenadosNota[ordenadosNota.length - 1] ?? null,
  };
}
