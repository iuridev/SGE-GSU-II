// Relatório consolidado em PDF da SEFISC: todos os meses importados de um
// contrato até o mês escolhido. Indicadores acumulados, gráficos de evolução
// (nota, glosa, conformidade, faixas de liberação, alertas), rankings de
// escolas no período, situação do mês escolhido e mapa de calor das notas.
// Os gráficos são desenhados direto no jsPDF (sem canvas/imagem).
import jsPDF from 'jspdf';
import autoTable from 'jspdf-autotable';
import { addTimbradoAllPages, TIMBRADO_FOOTER_H, TIMBRADO_HEADER_H } from './pdfTimbrado';
import {
  FAIXAS_LIBERACAO, LIMIARES, brl, calcularAlertas, consolidarAte, nomePeriodo, nomePeriodoCurto, num,
  periodoKey, rotuloServico,
  type Consolidado, type LinhaFiscalizacao, type Servico,
} from './sefisc';

type RGB = [number, number, number];
const COR_CABECALHO: RGB = [30, 58, 95];
const COR_SERIE: RGB = [37, 99, 235];
const COR_CRITICO: RGB = [220, 38, 38];
const COR_ATENCAO: RGB = [217, 119, 6];
const COR_OK: RGB = [5, 150, 105];
const COR_EIXO: RGB = [100, 116, 139];
const COR_GRADE: RGB = [226, 232, 240];
const TINTA: RGB = [30, 41, 59];

/** Máximo de meses nos gráficos (os indicadores acumulados usam todos). */
const MAX_MESES_GRAFICO = 24;
/** Máximo de meses no mapa de calor (cabe na largura da página). */
const MAX_MESES_MAPA = 12;

function hexParaRgb(hex: string): RGB {
  const n = parseInt(hex.slice(1), 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

const corNota = (n: number | null): RGB | null => {
  if (n === null) return null;
  if (n >= 95) return [209, 250, 229];
  if (n >= 90) return [236, 253, 245];
  if (n >= LIMIARES.notaAtencao) return [254, 243, 199];
  if (n >= LIMIARES.notaCritica) return [255, 237, 213];
  return [254, 226, 226];
};

/** Arredonda o topo do eixo para um valor "redondo" (1, 2, 2,5, 5 × 10ⁿ). */
function topoEixo(max: number): number {
  if (max <= 0) return 1;
  const p = 10 ** Math.floor(Math.log10(max));
  for (const m of [1, 2, 2.5, 5, 10]) if (m * p >= max) return m * p;
  return 10 * p;
}

const brlCurto = (n: number) =>
  n >= 1_000_000 ? `R$ ${num(n / 1_000_000, 1)} mi` : n >= 1000 ? `R$ ${num(n / 1000, 1)} mil` : brl(n);

export function textoResumoConsolidado(servico: Servico, c: Consolidado): string[] {
  const p: string[] = [];
  const periodo = `${nomePeriodo(c.inicio.ano, c.inicio.mes)} a ${nomePeriodo(c.fim.ano, c.fim.mes)}`;
  const primeiro = c.pontos[0];
  const ultimo = c.pontos[c.pontos.length - 1];
  let s = `Entre ${periodo} foram consolidados ${c.pontos.length} ${c.pontos.length === 1 ? 'mês' : 'meses'} de fiscalização do contrato de ` +
    `${rotuloServico(servico).toLowerCase()}, abrangendo ${c.escolasDistintas} unidades escolares. A nota média no período foi de ${num(c.notaMediaPeriodo)}`;
  if (c.pontos.length > 1 && primeiro.resumo.notaMedia !== null && ultimo.resumo.notaMedia !== null) {
    const d = Math.round((ultimo.resumo.notaMedia - primeiro.resumo.notaMedia) * 100) / 100;
    s += d === 0
      ? ', estável entre o primeiro e o último mês'
      : `, com ${d > 0 ? 'alta' : 'queda'} de ${num(Math.abs(d))} pts entre o primeiro (${num(primeiro.resumo.notaMedia)}) e o último mês (${num(ultimo.resumo.notaMedia)})`;
  }
  p.push(s + '.');

  p.push(
    `O cronograma acumulado soma ${brl(c.totalCronograma)}, dos quais ${brl(c.totalPagar)} foram liberados para pagamento. ` +
    `A glosa acumulada é de ${brl(c.totalGlosa)} (${num(c.pctGlosa)}% do cronograma) e atingiu ${c.escolasComGlosaNoPeriodo} escolas ao menos uma vez; ` +
    `${c.escolasReincidentes} escolas tiveram glosa em ${LIMIARES.mesesReincidencia} ou mais meses seguidos.`,
  );

  if (c.pontos.length > 1 && c.melhorMes && c.piorMes) {
    p.push(
      `O melhor desempenho médio ocorreu em ${nomePeriodo(c.melhorMes.ano, c.melhorMes.mes)} (nota ${num(c.melhorMes.resumo.notaMedia)}) ` +
      `e o pior em ${nomePeriodo(c.piorMes.ano, c.piorMes.mes)} (nota ${num(c.piorMes.resumo.notaMedia)}). ` +
      `Em média, ${num(c.pctConformidadeMedia, 1)}% das escolas tiveram 100% de liberação por mês.`,
    );
  }
  const crit = ultimo.alertasCriticos;
  const tot = crit + ultimo.alertasAtencao;
  p.push(
    tot
      ? `No mês de referência (${nomePeriodo(ultimo.ano, ultimo.mes)}), ${tot} escolas requerem acompanhamento${crit ? `, ${crit} em situação crítica` : ''}.`
      : `No mês de referência (${nomePeriodo(ultimo.ano, ultimo.mes)}), nenhuma escola exigiu acompanhamento especial.`,
  );
  return p;
}

export interface DadosRelatorioConsolidado {
  servico: Servico;
  ano: number;
  mes: number;
  todas: LinhaFiscalizacao[];
}

export function gerarRelatorioConsolidadoPdf(d: DadosRelatorioConsolidado): void {
  const c = consolidarAte(d.todas, d.ano, d.mes);
  if (!c) throw new Error('Não há registros até o mês escolhido.');

  const doc = new jsPDF('portrait');
  const pageW = doc.internal.pageSize.getWidth();
  const pageH = doc.internal.pageSize.getHeight();
  const margin = 14;
  const larguraUtil = pageW - margin * 2;
  const topo = TIMBRADO_HEADER_H + 8;
  const limite = pageH - TIMBRADO_FOOTER_H - 8;
  const margemTabela = { left: margin, right: margin, top: TIMBRADO_HEADER_H + 6, bottom: TIMBRADO_FOOTER_H + 6 };
  let y = topo;
  let secao = 0;

  const garantirEspaco = (h: number) => {
    if (y + h > limite) { doc.addPage(); y = topo; }
  };
  const tituloSecao = (txt: string, reserva = 24) => {
    garantirEspaco(8 + reserva);
    secao++;
    doc.setFillColor(...COR_CABECALHO);
    doc.rect(margin, y - 3.6, 1.6, 5, 'F');
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(10.5);
    doc.setTextColor(...TINTA);
    doc.text(`${secao}. ${txt}`, margin + 4, y);
    doc.setTextColor(0, 0, 0);
    y += 5;
  };
  const posTabela = () => { y = (doc as any).lastAutoTable.finalY + 8; };
  const estiloTabela = {
    theme: 'grid' as const,
    margin: margemTabela,
    styles: { fontSize: 7.5, cellPadding: 1.6, lineColor: COR_GRADE, lineWidth: 0.2 },
    headStyles: { fillColor: COR_CABECALHO, textColor: 255, fontStyle: 'bold' as const, fontSize: 7.5 },
    alternateRowStyles: { fillColor: [248, 250, 252] as RGB },
  };
  const paragrafo = (txt: string, tam = 9) => {
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(tam);
    doc.setTextColor(0, 0, 0);
    const linhas = doc.splitTextToSize(txt, larguraUtil);
    garantirEspaco(linhas.length * 4.2 + 2);
    doc.text(linhas, margin, y, { align: 'justify', maxWidth: larguraUtil });
    y += linhas.length * 4.2 + 2;
  };

  const pontosGraf = c.pontos.slice(-MAX_MESES_GRAFICO);
  const rotulos = pontosGraf.map((p) => p.rotulo);

  // ── Moldura comum dos gráficos: eixo Y com grade + rótulos do eixo X ──────
  const ALT_GRAF = 52;
  const molduraGrafico = (yMin: number, yMax: number, fmtY: (v: number) => string, nota?: string) => {
    const x0 = margin + 16;
    const w = larguraUtil - 18;
    const y0 = y + 3;
    const h = ALT_GRAF - 10;
    const passos = 4;
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(6.5);
    for (let i = 0; i <= passos; i++) {
      const v = yMin + ((yMax - yMin) * i) / passos;
      const yy = y0 + h - (h * i) / passos;
      doc.setDrawColor(...COR_GRADE);
      doc.setLineWidth(0.2);
      doc.line(x0, yy, x0 + w, yy);
      doc.setTextColor(...COR_EIXO);
      doc.text(fmtY(v), x0 - 1.5, yy + 1, { align: 'right' });
    }
    const n = rotulos.length;
    const slot = w / n;
    const cada = n > 12 ? Math.ceil(n / 12) : 1;
    rotulos.forEach((r, i) => {
      if (i % cada !== 0 && i !== n - 1) return;
      doc.text(r, x0 + slot * i + slot / 2, y0 + h + 4, { align: 'center' });
    });
    if (nota) {
      doc.setFontSize(6.3);
      doc.text(nota, x0, y0 + h + 8);
    }
    doc.setTextColor(0, 0, 0);
    const py = (v: number) => y0 + h - (h * (Math.min(Math.max(v, yMin), yMax) - yMin)) / (yMax - yMin);
    const px = (i: number) => x0 + slot * i + slot / 2;
    return { x0, w, y0, h, slot, py, px, fim: () => { y = y0 + ALT_GRAF + 1; } };
  };

  const legenda = (itens: { cor: RGB; txt: string; linha?: boolean }[]) => {
    let x = margin;
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(7);
    for (const it of itens) {
      doc.setFillColor(...it.cor);
      doc.setDrawColor(...it.cor);
      if (it.linha) { doc.setLineWidth(0.8); doc.line(x, y - 1, x + 5, y - 1); } else doc.rect(x, y - 2.6, 3, 3, 'F');
      doc.setTextColor(51, 65, 85);
      doc.text(it.txt, x + (it.linha ? 6.5 : 4.5), y);
      x += doc.getTextWidth(it.txt) + (it.linha ? 11 : 9);
    }
    doc.setTextColor(0, 0, 0);
    y += 4;
  };

  const graficoLinha = (
    valores: (number | null)[], yMin: number, yMax: number, fmtY: (v: number) => string,
    fmtPonto: (v: number) => string, cor: RGB, referencias: { v: number; cor: RGB; txt: string }[] = [],
  ) => {
    garantirEspaco(ALT_GRAF + 6);
    const g = molduraGrafico(yMin, yMax, fmtY);
    for (const r of referencias) {
      const yy = g.py(r.v);
      doc.setDrawColor(...r.cor);
      doc.setLineWidth(0.3);
      doc.setLineDashPattern([1.2, 1], 0);
      doc.line(g.x0, yy, g.x0 + g.w, yy);
      doc.setLineDashPattern([], 0);
      doc.setFontSize(6);
      doc.setTextColor(...r.cor);
      doc.text(r.txt, g.x0 + g.w, yy - 0.8, { align: 'right' });
    }
    doc.setDrawColor(...cor);
    doc.setLineWidth(0.7);
    let ant: { x: number; y: number } | null = null;
    valores.forEach((v, i) => {
      if (v === null) { ant = null; return; }
      const p = { x: g.px(i), y: g.py(v) };
      if (ant) doc.line(ant.x, ant.y, p.x, p.y);
      ant = p;
    });
    const mostrarRotulos = valores.length <= 14;
    doc.setFontSize(6.3);
    valores.forEach((v, i) => {
      if (v === null) return;
      doc.setFillColor(255, 255, 255);
      doc.setDrawColor(...cor);
      doc.setLineWidth(0.5);
      doc.circle(g.px(i), g.py(v), 0.9, 'FD');
      if (mostrarRotulos) {
        doc.setTextColor(...TINTA);
        doc.text(fmtPonto(v), g.px(i), g.py(v) - 2, { align: 'center' });
      }
    });
    doc.setTextColor(0, 0, 0);
    g.fim();
  };

  const graficoBarras = (valores: number[], fmtY: (v: number) => string, fmtBarra: (v: number) => string, cor: RGB) => {
    garantirEspaco(ALT_GRAF + 6);
    const topoY = topoEixo(Math.max(...valores, 0));
    const g = molduraGrafico(0, topoY, fmtY);
    const larg = Math.min(g.slot * 0.62, 14);
    doc.setFillColor(...cor);
    doc.setFontSize(6.1);
    const mostrarRotulos = valores.length <= 12;
    valores.forEach((v, i) => {
      const yy = g.py(v);
      if (v > 0) doc.rect(g.px(i) - larg / 2, yy, larg, g.y0 + g.h - yy, 'F');
      if (mostrarRotulos) {
        doc.setTextColor(...TINTA);
        doc.text(fmtBarra(v), g.px(i), yy - 1.2, { align: 'center' });
      }
    });
    doc.setTextColor(0, 0, 0);
    g.fim();
  };

  const graficoEmpilhado = (series: { cor: RGB; valores: number[] }[], fmtY: (v: number) => string, yMax?: number, rotuloTotal = false) => {
    garantirEspaco(ALT_GRAF + 6);
    const totais = rotulos.map((_, i) => series.reduce((s, se) => s + se.valores[i], 0));
    const topoY = yMax ?? topoEixo(Math.max(...totais, 1));
    const g = molduraGrafico(0, topoY, fmtY);
    const larg = Math.min(g.slot * 0.62, 14);
    rotulos.forEach((_, i) => {
      let base = 0;
      for (const se of series) {
        const v = se.valores[i];
        if (v <= 0) continue;
        const yTopo = g.py(base + v);
        const yBase = g.py(base);
        doc.setFillColor(...se.cor);
        doc.rect(g.px(i) - larg / 2, yTopo, larg, yBase - yTopo, 'F');
        base += v;
      }
      if (rotuloTotal && rotulos.length <= 14) {
        doc.setFontSize(6.3);
        doc.setTextColor(...TINTA);
        doc.text(String(totais[i]), g.px(i), g.py(totais[i]) - 1.2, { align: 'center' });
      }
    });
    doc.setTextColor(0, 0, 0);
    g.fim();
  };

  const subtitulo = (txt: string) => {
    garantirEspaco(ALT_GRAF + 12);
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(8.5);
    doc.setTextColor(51, 65, 85);
    doc.text(txt, margin, y);
    doc.setTextColor(0, 0, 0);
    y += 4.5;
  };

  const contrato = d.todas.find((l) => l.contrato)?.contrato ?? '—';
  const processo = d.todas.find((l) => l.processo)?.processo ?? '—';
  const periodoTxt = c.pontos.length === 1
    ? nomePeriodo(c.fim.ano, c.fim.mes)
    : `${nomePeriodo(c.inicio.ano, c.inicio.mes)} a ${nomePeriodo(c.fim.ano, c.fim.mes)}`;

  // ── Cabeçalho ────────────────────────────────────────────────────────────
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(13);
  doc.text(`RELATÓRIO CONSOLIDADO DE FISCALIZAÇÃO — ${rotuloServico(d.servico).toUpperCase()}`, pageW / 2, y, { align: 'center' });
  y += 6;
  doc.setFontSize(11);
  doc.text(`Registros de ${periodoTxt}`, pageW / 2, y, { align: 'center' });
  y += 5.5;
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8.5);
  doc.setTextColor(90, 90, 90);
  doc.text(
    `Contrato ${contrato} · Processo ${processo} · ${c.pontos.length} ${c.pontos.length === 1 ? 'mês' : 'meses'} · ${c.escolasDistintas} unidades escolares`,
    pageW / 2, y, { align: 'center' },
  );
  doc.setTextColor(0, 0, 0);
  y += 7;

  // ── Cartões de destaque (2 linhas × 3) ───────────────────────────────────
  const ultimo = c.pontos[c.pontos.length - 1];
  const destaques = [
    { titulo: 'Nota média no período', valor: num(c.notaMediaPeriodo), sub: `último mês: ${num(ultimo.resumo.notaMedia)}` },
    { titulo: 'Glosa acumulada', valor: brl(c.totalGlosa), sub: `${num(c.pctGlosa)}% do cronograma` },
    { titulo: 'Valor liberado', valor: brl(c.totalPagar), sub: `de ${brl(c.totalCronograma)} previstos` },
    { titulo: '100% de liberação (média)', valor: `${num(c.pctConformidadeMedia, 1)}%`, sub: `último mês: ${num(ultimo.resumo.pctConformidade, 1)}%` },
    { titulo: 'Escolas com glosa', valor: String(c.escolasComGlosaNoPeriodo), sub: `de ${c.escolasDistintas} · ${c.escolasReincidentes} reincidentes` },
    { titulo: 'Alertas no último mês', valor: String(ultimo.alertasCriticos + ultimo.alertasAtencao), sub: `${ultimo.alertasCriticos} críticos · ${ultimo.alertasAtencao} atenção` },
  ];
  const gap = 3;
  const porLinha = 3;
  const boxW = (larguraUtil - gap * (porLinha - 1)) / porLinha;
  const boxH = 19;
  destaques.forEach((k, i) => {
    const x = margin + (i % porLinha) * (boxW + gap);
    const yy = y + Math.floor(i / porLinha) * (boxH + gap);
    doc.setDrawColor(203, 213, 225);
    doc.setFillColor(248, 250, 252);
    doc.roundedRect(x, yy, boxW, boxH, 1.5, 1.5, 'FD');
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(6.8);
    doc.setTextColor(...COR_EIXO);
    doc.text(k.titulo.toUpperCase(), x + 3, yy + 5);
    doc.setFontSize(k.valor.length > 14 ? 12 : 14.5);
    doc.setTextColor(...TINTA);
    doc.text(k.valor, x + 3, yy + 12);
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(6.8);
    doc.setTextColor(...COR_EIXO);
    doc.text(k.sub, x + 3, yy + 16.5, { maxWidth: boxW - 5 });
  });
  doc.setTextColor(0, 0, 0);
  y += boxH * 2 + gap + 9;

  // ── Resumo ───────────────────────────────────────────────────────────────
  tituloSecao('Resumo do período', 20);
  for (const p of textoResumoConsolidado(d.servico, c)) paragrafo(p);
  y += 4;

  // ── Gráficos ─────────────────────────────────────────────────────────────
  tituloSecao('Evolução dos indicadores', ALT_GRAF + 12);
  if (c.pontos.length > MAX_MESES_GRAFICO) {
    paragrafo(`Os gráficos mostram os últimos ${MAX_MESES_GRAFICO} meses; os indicadores acumulados consideram todo o período.`, 7.5);
  }

  const notas = pontosGraf.map((p) => p.resumo.notaMedia);
  const notasValidas = notas.filter((n): n is number => n !== null);
  const minNota = Math.max(0, Math.floor((Math.min(...notasValidas, LIMIARES.notaCritica) - 5) / 5) * 5);
  subtitulo('Nota média mensal');
  graficoLinha(notas, minNota, 100, (v) => num(v, 0), (v) => num(v, 1), COR_SERIE, [
    { v: LIMIARES.notaAtencao, cor: COR_ATENCAO, txt: `atenção < ${LIMIARES.notaAtencao}` },
    { v: LIMIARES.notaCritica, cor: COR_CRITICO, txt: `crítica < ${LIMIARES.notaCritica}` },
  ]);

  subtitulo('Glosa mensal (R$)');
  graficoBarras(pontosGraf.map((p) => p.resumo.totalGlosa), brlCurto, brlCurto, COR_CRITICO);

  subtitulo('% de escolas com 100% de liberação do pagamento');
  graficoLinha(pontosGraf.map((p) => p.resumo.pctConformidade), 0, 100, (v) => `${num(v, 0)}%`, (v) => `${num(v, 0)}%`, COR_OK);

  subtitulo('Distribuição das escolas por faixa de liberação (% das escolas)');
  graficoEmpilhado(
    FAIXAS_LIBERACAO.map((f) => ({
      cor: hexParaRgb(f.cor),
      valores: pontosGraf.map((p) => (p.resumo.escolas ? (p.resumo.porFaixaLiberacao[f.key] / p.resumo.escolas) * 100 : 0)),
    })),
    (v) => `${num(v, 0)}%`,
    100,
  );
  legenda(FAIXAS_LIBERACAO.map((f) => ({ cor: hexParaRgb(f.cor), txt: f.label })));
  y += 3;

  subtitulo('Escolas que exigem acompanhamento por mês');
  graficoEmpilhado(
    [
      { cor: COR_CRITICO, valores: pontosGraf.map((p) => p.alertasCriticos) },
      { cor: COR_ATENCAO, valores: pontosGraf.map((p) => p.alertasAtencao) },
    ],
    (v) => num(v, 0),
    undefined,
    true,
  );
  legenda([{ cor: COR_CRITICO, txt: 'Crítico' }, { cor: COR_ATENCAO, txt: 'Atenção' }]);
  y += 5;

  // ── Tabela mês a mês ─────────────────────────────────────────────────────
  tituloSecao('Indicadores mês a mês');
  autoTable(doc, {
    ...estiloTabela,
    startY: y,
    head: [['Mês', 'Escolas', 'Nota média', 'Nota mín.', '100% lib.', 'C/ glosa', 'Glosa (R$)', '% glosa', 'Alertas']],
    body: c.pontos.map((p) => [
      nomePeriodoCurto(p.ano, p.mes), String(p.resumo.escolas), num(p.resumo.notaMedia), num(p.resumo.notaMin),
      `${num(p.resumo.pctConformidade, 1)}%`, String(p.resumo.escolasComGlosa), brl(p.resumo.totalGlosa),
      `${num(p.resumo.pctGlosa)}%`, `${p.alertasCriticos + p.alertasAtencao} (${p.alertasCriticos} crít.)`,
    ]),
    foot: [[
      'PERÍODO', String(c.escolasDistintas), num(c.notaMediaPeriodo), '', `${num(c.pctConformidadeMedia, 1)}%`,
      String(c.escolasComGlosaNoPeriodo), brl(c.totalGlosa), `${num(c.pctGlosa)}%`, '',
    ]],
    footStyles: { fillColor: [226, 232, 240], textColor: TINTA, fontStyle: 'bold', fontSize: 7.5 },
    columnStyles: Object.fromEntries([1, 2, 3, 4, 5, 6, 7, 8].map((i) => [i, { halign: 'right' as const }])),
  });
  posTabela();

  // ── Rankings de escolas ──────────────────────────────────────────────────
  const maiorGlosa = c.escolas.filter((e) => e.glosaTotal > 0.005).sort((a, b) => b.glosaTotal - a.glosaTotal).slice(0, 15);
  tituloSecao(`Escolas com maior glosa acumulada${maiorGlosa.length ? ` (top ${maiorGlosa.length})` : ''}`);
  if (!maiorGlosa.length) {
    paragrafo('Nenhuma escola teve glosa no período.');
    y += 4;
  } else {
    autoTable(doc, {
      ...estiloTabela,
      startY: y,
      head: [['#', 'Escola', 'CIE', 'Meses', 'C/ glosa', 'Maior seq.', 'Nota média', 'Glosa acumulada', '% do crono.']],
      body: maiorGlosa.map((e, i) => [
        String(i + 1), e.nome, e.codigo, String(e.meses), String(e.mesesComGlosa), String(e.maiorSequenciaGlosa),
        num(e.notaMedia), brl(e.glosaTotal), e.cronogramaTotal > 0 ? `${num((e.glosaTotal / e.cronogramaTotal) * 100, 1)}%` : '—',
      ]),
      styles: { ...estiloTabela.styles, fontSize: 7 },
      columnStyles: {
        0: { cellWidth: 7, halign: 'right' }, 1: { cellWidth: 56 }, 3: { halign: 'right' }, 4: { halign: 'right' },
        5: { halign: 'right' }, 6: { halign: 'right' }, 7: { halign: 'right' }, 8: { halign: 'right' },
      },
      didParseCell: (h) => {
        if (h.section === 'body' && h.column.index === 5 && maiorGlosa[h.row.index].maiorSequenciaGlosa >= LIMIARES.mesesReincidencia) {
          h.cell.styles.textColor = COR_CRITICO;
          h.cell.styles.fontStyle = 'bold';
        }
      },
    });
    posTabela();
  }

  const piores = c.escolas.filter((e) => e.notaMedia !== null).sort((a, b) => a.notaMedia! - b.notaMedia!).slice(0, 10);
  const comTendencia = c.escolas.filter((e) => e.tendencia !== null);
  const quedas = [...comTendencia].filter((e) => e.tendencia! < 0).sort((a, b) => a.tendencia! - b.tendencia!).slice(0, 8);
  const altas = [...comTendencia].filter((e) => e.tendencia! > 0).sort((a, b) => b.tendencia! - a.tendencia!).slice(0, 8);

  tituloSecao('Menores notas médias no período');
  autoTable(doc, {
    ...estiloTabela,
    startY: y,
    head: [['Escola', 'CIE', 'Meses', 'Nota média', 'Nota mín.', 'Tendência', 'Meses c/ glosa']],
    body: piores.map((e) => [
      e.nome, e.codigo, String(e.meses), num(e.notaMedia), num(e.notaMin),
      e.tendencia === null ? '—' : `${e.tendencia > 0 ? '+' : ''}${num(e.tendencia, 1)}`, String(e.mesesComGlosa),
    ]),
    columnStyles: { 0: { cellWidth: 70 }, 2: { halign: 'right' }, 3: { halign: 'right' }, 4: { halign: 'right' }, 5: { halign: 'right' }, 6: { halign: 'right' } },
    didParseCell: (h) => {
      if (h.section !== 'body') return;
      const e = piores[h.row.index];
      if (h.column.index === 3 && e.notaMedia! < LIMIARES.notaAtencao) h.cell.styles.textColor = COR_CRITICO;
      if (h.column.index === 5 && e.tendencia !== null && e.tendencia !== 0) h.cell.styles.textColor = e.tendencia > 0 ? COR_OK : COR_CRITICO;
    },
  });
  posTabela();

  if (c.pontos.length > 1 && (quedas.length || altas.length)) {
    tituloSecao('Variação de nota entre o primeiro e o último mês de cada escola');
    const linhas = Math.max(quedas.length, altas.length);
    autoTable(doc, {
      ...estiloTabela,
      startY: y,
      head: [['Maiores quedas', 'Var.', 'Maiores evoluções', 'Var.']],
      body: Array.from({ length: linhas }, (_, i) => [
        quedas[i]?.nome ?? '', quedas[i] ? num(quedas[i].tendencia, 1) : '',
        altas[i]?.nome ?? '', altas[i] ? `+${num(altas[i].tendencia, 1)}` : '',
      ]),
      styles: { ...estiloTabela.styles, fontSize: 7 },
      columnStyles: {
        0: { cellWidth: 72 }, 1: { halign: 'right', textColor: COR_CRITICO, fontStyle: 'bold' },
        2: { cellWidth: 72 }, 3: { halign: 'right', textColor: COR_OK, fontStyle: 'bold' },
      },
    });
    posTabela();
  }

  // ── Situação no mês escolhido ────────────────────────────────────────────
  const alertas = calcularAlertas(d.todas.filter((l) => periodoKey(l.ano, l.mes) <= periodoKey(d.ano, d.mes)), d.ano, d.mes);
  tituloSecao(`Escolas que exigem acompanhamento em ${nomePeriodo(d.ano, d.mes)} (${alertas.length})`);
  if (!alertas.length) {
    paragrafo('Nenhuma escola com alerta no mês.');
    y += 4;
  } else {
    autoTable(doc, {
      ...estiloTabela,
      startY: y,
      head: [['', 'Escola', 'CIE', 'Nota', 'Lib.', 'Glosa', 'Motivos']],
      body: alertas.map((a) => [
        a.severidade === 'critico' ? 'CRÍTICO' : 'ATENÇÃO', a.linha.escola_nome, a.linha.codigo_escola, num(a.linha.nota),
        `${num(a.linha.percentual_liberacao, 0)}%`, brl(a.linha.diferenca ?? 0), a.motivos.join('; '),
      ]),
      styles: { ...estiloTabela.styles, fontSize: 6.8 },
      columnStyles: {
        0: { cellWidth: 15, fontStyle: 'bold', fontSize: 6.2 }, 1: { cellWidth: 50 }, 2: { cellWidth: 13 },
        3: { halign: 'right', cellWidth: 11 }, 4: { halign: 'right', cellWidth: 10 }, 5: { halign: 'right', cellWidth: 20 },
      },
      didParseCell: (h) => {
        if (h.section === 'body' && h.column.index === 0) {
          h.cell.styles.textColor = alertas[h.row.index].severidade === 'critico' ? COR_CRITICO : COR_ATENCAO;
        }
      },
    });
    posTabela();
  }

  // ── Anexo: mapa de calor das notas ───────────────────────────────────────
  const pontosMapa = c.pontos.slice(-MAX_MESES_MAPA);
  const chavesMapa = pontosMapa.map((p) => periodoKey(p.ano, p.mes));
  const escolasMapa = [...c.escolas].sort((a, b) => a.nome.localeCompare(b.nome, 'pt-BR'));
  doc.addPage();
  y = topo;
  tituloSecao(`Anexo — Nota por escola e mês${c.pontos.length > MAX_MESES_MAPA ? ` (últimos ${MAX_MESES_MAPA} meses)` : ''}`);
  autoTable(doc, {
    ...estiloTabela,
    startY: y,
    head: [['Escola', ...pontosMapa.map((p) => p.rotulo), 'Média']],
    body: escolasMapa.map((e) => [
      e.nome,
      ...chavesMapa.map((k) => (e.notas.has(k) ? num(e.notas.get(k) ?? null, 1) : '')),
      num(e.notaMedia, 1),
    ]),
    styles: { ...estiloTabela.styles, fontSize: 6.3, cellPadding: 1.1, halign: 'center' },
    headStyles: { ...estiloTabela.headStyles, fontSize: 6.5, halign: 'center' },
    alternateRowStyles: {},
    columnStyles: { 0: { halign: 'left', cellWidth: 62 }, [chavesMapa.length + 1]: { fontStyle: 'bold' } },
    didParseCell: (h) => {
      if (h.section !== 'body' || h.column.index === 0) return;
      const e = escolasMapa[h.row.index];
      const v = h.column.index <= chavesMapa.length ? e.notas.get(chavesMapa[h.column.index - 1]) ?? null : e.notaMedia;
      const cor = corNota(v);
      if (cor) h.cell.styles.fillColor = cor;
    },
  });
  y = (doc as any).lastAutoTable.finalY + 5;

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(7);
  doc.setTextColor(100, 100, 100);
  const nota = doc.splitTextToSize(
    `Cores do mapa: verde = nota >= 90; amarelo = ${LIMIARES.notaAtencao} a 89,9; laranja = ${LIMIARES.notaCritica} a ${LIMIARES.notaAtencao - 0.1}; vermelho = abaixo de ${LIMIARES.notaCritica}; em branco = escola sem fiscalização no mês. ` +
      `Glosa = valor do cronograma - valor a pagar. "Maior seq." = maior sequência de meses seguidos com glosa. Tendência = nota do último mês - nota do primeiro mês da escola no período. ` +
      `Critérios de alerta: nota < ${LIMIARES.notaAtencao} (crítica < ${LIMIARES.notaCritica}); liberação < 100% (crítica <= ${LIMIARES.liberacaoCritica}%); ` +
      `reincidência = ${LIMIARES.mesesReincidencia}+ meses seguidos com glosa (crítica ${LIMIARES.mesesReincidenciaCritica}+); queda >= ${LIMIARES.quedaNota} pts na nota. ` +
      'Fonte: relatórios mensais do sistema de fiscalização importados pela SEFISC.',
    larguraUtil,
  );
  garantirEspaco(nota.length * 3.2);
  doc.text(nota, margin, y);

  addTimbradoAllPages(doc);
  const total: number = (doc.internal as any).getNumberOfPages();
  for (let i = 1; i <= total; i++) {
    doc.setPage(i);
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(6.8);
    doc.setTextColor(110, 110, 110);
    doc.text(`Emitido em ${new Date().toLocaleString('pt-BR', { dateStyle: 'short', timeStyle: 'short' })}`, margin, pageH - 3);
    doc.text(`Página ${i} de ${total}`, pageW - margin, pageH - 3, { align: 'right' });
  }

  doc.save(`Relatorio_Consolidado_SEFISC_${rotuloServico(d.servico)}_ate_${d.ano}-${String(d.mes).padStart(2, '0')}.pdf`);
}
