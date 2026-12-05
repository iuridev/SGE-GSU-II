// Relatório mensal em PDF da SEFISC (por contrato: limpeza, merenda…) para a chefia:
// resumo executivo, indicadores com comparação ao mês anterior, evolução dos
// últimos meses, distribuição por faixa de liberação, escolas que exigem
// atenção e a tabela completa do mês.
import jsPDF from 'jspdf';
import autoTable from 'jspdf-autotable';
import { addTimbradoAllPages, TIMBRADO_FOOTER_H, TIMBRADO_HEADER_H } from './pdfTimbrado';
import {
  rotuloServico, type Servico,
  FAIXAS_LIBERACAO, LIMIARES, brl, maioresMelhoras, nomePeriodo, num, textoResumoExecutivo,
  type Alerta, type LinhaFiscalizacao, type PontoSerie, type ResumoMes,
} from './sefisc';

const COR_CABECALHO: [number, number, number] = [30, 58, 95];
const COR_CRITICO: [number, number, number] = [220, 38, 38];
const COR_ATENCAO: [number, number, number] = [217, 119, 6];
const COR_OK: [number, number, number] = [5, 150, 105];

function hexParaRgb(hex: string): [number, number, number] {
  const n = parseInt(hex.slice(1), 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

export interface DadosRelatorioSefisc {
  servico: Servico;
  ano: number;
  mes: number;
  linhas: LinhaFiscalizacao[];
  todas: LinhaFiscalizacao[];
  resumo: ResumoMes;
  resumoAnterior: ResumoMes | null;
  alertas: Alerta[];
  serie: PontoSerie[];
}

export function gerarRelatorioSefiscPdf(d: DadosRelatorioSefisc): void {
  const { ano, mes, resumo: r, resumoAnterior: ra } = d;
  const doc = new jsPDF('portrait');
  const pageW = doc.internal.pageSize.getWidth();
  const pageH = doc.internal.pageSize.getHeight();
  const margin = 14;
  const larguraUtil = pageW - margin * 2;
  const topo = TIMBRADO_HEADER_H + 8;
  const limite = pageH - TIMBRADO_FOOTER_H - 8;
  const margemTabela = { left: margin, right: margin, top: TIMBRADO_HEADER_H + 6, bottom: TIMBRADO_FOOTER_H + 6 };
  let y = topo;

  const garantirEspaco = (h: number) => {
    if (y + h > limite) { doc.addPage(); y = topo; }
  };
  const tituloSecao = (txt: string, reserva = 24) => {
    garantirEspaco(8 + reserva);
    doc.setFillColor(...COR_CABECALHO);
    doc.rect(margin, y - 3.6, 1.6, 5, 'F');
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(10.5);
    doc.setTextColor(30, 41, 59);
    doc.text(txt, margin + 4, y);
    doc.setTextColor(0, 0, 0);
    y += 4;
  };
  const posTabela = () => { y = (doc as any).lastAutoTable.finalY + 8; };
  const estiloTabela = {
    theme: 'grid' as const,
    margin: margemTabela,
    styles: { fontSize: 7.5, cellPadding: 1.6, lineColor: [226, 232, 240] as [number, number, number], lineWidth: 0.2 },
    headStyles: { fillColor: COR_CABECALHO, textColor: 255, fontStyle: 'bold' as const, fontSize: 7.5 },
    alternateRowStyles: { fillColor: [248, 250, 252] as [number, number, number] },
  };

  const contrato = d.linhas.find((l) => l.contrato)?.contrato ?? '—';
  const processo = d.linhas.find((l) => l.processo)?.processo ?? '—';

  // ── Cabeçalho ──────────────────────────────────────────────────────────
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(13);
  doc.text(`RELATÓRIO MENSAL DE FISCALIZAÇÃO — SERVIÇO DE ${rotuloServico(d.servico).toUpperCase()}`, pageW / 2, y, { align: 'center' });
  y += 6;
  doc.setFontSize(11);
  doc.text(`Período de referência: ${nomePeriodo(ano, mes)}`, pageW / 2, y, { align: 'center' });
  y += 5.5;
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8.5);
  doc.setTextColor(90, 90, 90);
  doc.text(`Contrato ${contrato} · Processo ${processo} · ${r.escolas} unidades escolares`, pageW / 2, y, { align: 'center' });
  doc.setTextColor(0, 0, 0);
  y += 7;

  // ── Destaques ──────────────────────────────────────────────────────────
  const delta = (a: number | null, b: number | null | undefined, fmt: (n: number) => string, inverso = false) => {
    if (a === null || b === null || b === undefined) return undefined;
    const v = Math.round((a - b) * 100) / 100;
    if (v === 0) return { txt: '= mês ant.', cor: [100, 116, 139] as [number, number, number] };
    const bom = inverso ? v < 0 : v > 0;
    return { txt: `${v > 0 ? '+' : '-'}${fmt(Math.abs(v))}`, cor: bom ? COR_OK : COR_CRITICO };
  };
  const destaques = [
    { titulo: 'Nota média', valor: num(r.notaMedia), sub: `mediana ${num(r.notaMediana)} · mín. ${num(r.notaMin)}`, delta: delta(r.notaMedia, ra?.notaMedia, (n) => num(n)) },
    { titulo: '100% de liberação', valor: `${num(r.pctConformidade, 1)}%`, sub: `${r.escolas100} de ${r.escolas} escolas`, delta: delta(r.pctConformidade, ra?.pctConformidade, (n) => `${num(n, 1)} p.p.`) },
    { titulo: 'Glosa no mês', valor: brl(r.totalGlosa), sub: `${num(r.pctGlosa)}% do cronograma · ${r.escolasComGlosa} escolas`, delta: delta(r.totalGlosa, ra?.totalGlosa, brl, true) },
    { titulo: 'Valor liberado', valor: brl(r.totalPagar), sub: `de ${brl(r.totalCronograma)} previstos`, delta: undefined },
  ];
  const gap = 3;
  const boxW = (larguraUtil - gap * (destaques.length - 1)) / destaques.length;
  const boxH = 23;
  destaques.forEach((k, i) => {
    const x = margin + i * (boxW + gap);
    doc.setDrawColor(203, 213, 225);
    doc.setFillColor(248, 250, 252);
    doc.roundedRect(x, y, boxW, boxH, 1.5, 1.5, 'FD');
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(6.8);
    doc.setTextColor(100, 116, 139);
    doc.text(k.titulo.toUpperCase(), x + 3, y + 5);
    doc.setFontSize(k.valor.length > 12 ? 11.5 : 15);
    doc.setTextColor(30, 41, 59);
    doc.text(k.valor, x + 3, y + 12.5);
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(6.6);
    doc.setTextColor(100, 116, 139);
    doc.text(k.sub, x + 3, y + 17, { maxWidth: boxW - 5 });
    if (k.delta) {
      doc.setFont('helvetica', 'bold');
      doc.setTextColor(...k.delta.cor);
      doc.text(`${k.delta.txt} vs. mês ant.`, x + 3, y + 21);
    }
  });
  doc.setTextColor(0, 0, 0);
  y += boxH + 9;

  // ── Resumo executivo ───────────────────────────────────────────────────
  tituloSecao('1. Resumo executivo', 20);
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(9);
  for (const p of textoResumoExecutivo(d.servico, ano, mes, r, ra, d.alertas)) {
    const linhas = doc.splitTextToSize(p, larguraUtil);
    garantirEspaco(linhas.length * 4.2 + 2);
    doc.text(linhas, margin, y, { align: 'justify', maxWidth: larguraUtil });
    y += linhas.length * 4.2 + 2;
  }
  y += 4;

  // ── Indicadores comparados ─────────────────────────────────────────────
  tituloSecao('2. Indicadores do mês × mês anterior');
  const linhaInd = (rot: string, a: string, b: string | null, v: string) => [rot, a, b ?? '—', ra ? v : '—'];
  const dif = (a: number | null, b: number | null | undefined, fmt: (n: number) => string) =>
    a === null || b === null || b === undefined ? '—' : `${a - b >= 0 ? '+' : '-'}${fmt(Math.abs(Math.round((a - b) * 100) / 100))}`;
  autoTable(doc, {
    ...estiloTabela,
    startY: y,
    head: [['Indicador', nomePeriodo(ano, mes), 'Mês anterior', 'Variação']],
    body: [
      linhaInd('Escolas fiscalizadas', String(r.escolas), ra ? String(ra.escolas) : null, dif(r.escolas, ra?.escolas, String)),
      linhaInd('Nota média', num(r.notaMedia), ra ? num(ra.notaMedia) : null, dif(r.notaMedia, ra?.notaMedia, (n) => num(n))),
      linhaInd('Nota mínima', num(r.notaMin), ra ? num(ra.notaMin) : null, dif(r.notaMin, ra?.notaMin, (n) => num(n))),
      linhaInd('Escolas com 100% de liberação', `${r.escolas100} (${num(r.pctConformidade, 1)}%)`, ra ? `${ra.escolas100} (${num(ra.pctConformidade, 1)}%)` : null, dif(r.escolas100, ra?.escolas100, String)),
      linhaInd('Escolas com glosa', String(r.escolasComGlosa), ra ? String(ra.escolasComGlosa) : null, dif(r.escolasComGlosa, ra?.escolasComGlosa, String)),
      linhaInd('Valor do cronograma', brl(r.totalCronograma), ra ? brl(ra.totalCronograma) : null, dif(r.totalCronograma, ra?.totalCronograma, brl)),
      linhaInd('Valor liberado para pagamento', brl(r.totalPagar), ra ? brl(ra.totalPagar) : null, dif(r.totalPagar, ra?.totalPagar, brl)),
      linhaInd('Glosa total', `${brl(r.totalGlosa)} (${num(r.pctGlosa)}%)`, ra ? `${brl(ra.totalGlosa)} (${num(ra.pctGlosa)}%)` : null, dif(r.totalGlosa, ra?.totalGlosa, brl)),
      linhaInd('Fiscalizações não finalizadas', String(r.pendentes), ra ? String(ra.pendentes) : null, dif(r.pendentes, ra?.pendentes, String)),
    ],
    columnStyles: { 0: { cellWidth: 70, fontStyle: 'bold' }, 1: { halign: 'right' }, 2: { halign: 'right' }, 3: { halign: 'right' } },
  });
  posTabela();

  // ── Distribuição por faixa ─────────────────────────────────────────────
  tituloSecao('3. Distribuição por faixa de liberação do pagamento', 30);
  const barX = margin + 42;
  const barW = larguraUtil - 42 - 30;
  const maxFaixa = Math.max(1, ...FAIXAS_LIBERACAO.map((f) => r.porFaixaLiberacao[f.key]));
  doc.setFontSize(8);
  for (const f of FAIXAS_LIBERACAO) {
    const n = r.porFaixaLiberacao[f.key];
    doc.setFont('helvetica', 'normal');
    doc.setTextColor(51, 65, 85);
    doc.text(f.label, margin, y + 3);
    doc.setFillColor(241, 245, 249);
    doc.rect(barX, y, barW, 4, 'F');
    doc.setFillColor(...hexParaRgb(f.cor));
    if (n > 0) doc.rect(barX, y, (barW * n) / maxFaixa, 4, 'F');
    doc.setFont('helvetica', 'bold');
    doc.text(`${n} (${r.escolas ? Math.round((n / r.escolas) * 100) : 0}%)`, barX + barW + 3, y + 3);
    y += 6.5;
  }
  doc.setTextColor(0, 0, 0);
  y += 5;

  // ── Evolução ───────────────────────────────────────────────────────────
  const serie = d.serie.slice(-12);
  if (serie.length > 1) {
    tituloSecao('4. Evolução mensal');
    autoTable(doc, {
      ...estiloTabela,
      startY: y,
      head: [['Mês', 'Escolas', 'Nota média', '100% liberação', 'Escolas c/ glosa', 'Glosa (R$)', '% glosa']],
      body: serie.map((p) => [
        p.rotulo, String(p.resumo.escolas), num(p.resumo.notaMedia), `${num(p.resumo.pctConformidade, 1)}%`,
        String(p.resumo.escolasComGlosa), brl(p.resumo.totalGlosa), `${num(p.resumo.pctGlosa)}%`,
      ]),
      columnStyles: { 1: { halign: 'right' }, 2: { halign: 'right' }, 3: { halign: 'right' }, 4: { halign: 'right' }, 5: { halign: 'right' }, 6: { halign: 'right' } },
    });
    posTabela();
  }

  // ── Escolas que exigem atenção ─────────────────────────────────────────
  const nSecao = serie.length > 1 ? 5 : 4;
  tituloSecao(`${nSecao}. Escolas que exigem acompanhamento (${d.alertas.length})`);
  if (d.alertas.length === 0) {
    doc.setFont('helvetica', 'italic');
    doc.setFontSize(9);
    doc.text('Nenhuma escola com alerta no período.', margin, y + 2);
    y += 10;
  } else {
    autoTable(doc, {
      ...estiloTabela,
      startY: y,
      head: [['', 'Escola', 'CIE', 'Nota', 'Var.', 'Lib.', 'Glosa', 'Motivos']],
      body: d.alertas.map((a) => [
        a.severidade === 'critico' ? 'CRÍTICO' : 'ATENÇÃO',
        a.linha.escola_nome,
        a.linha.codigo_escola,
        num(a.linha.nota),
        a.variacaoNota === null ? '—' : `${a.variacaoNota > 0 ? '+' : ''}${num(a.variacaoNota, 1)}`,
        `${num(a.linha.percentual_liberacao, 0)}%`,
        brl(a.linha.diferenca ?? 0),
        a.motivos.join('; '),
      ]),
      styles: { ...estiloTabela.styles, fontSize: 6.8 },
      columnStyles: {
        0: { cellWidth: 15, fontStyle: 'bold', fontSize: 6.2 },
        1: { cellWidth: 46 },
        2: { cellWidth: 13 },
        3: { halign: 'right', cellWidth: 11 },
        4: { halign: 'right', cellWidth: 10 },
        5: { halign: 'right', cellWidth: 10 },
        6: { halign: 'right', cellWidth: 20 },
      },
      didParseCell: (h) => {
        if (h.section === 'body' && h.column.index === 0) {
          h.cell.styles.textColor = d.alertas[h.row.index].severidade === 'critico' ? COR_CRITICO : COR_ATENCAO;
        }
      },
    });
    posTabela();
  }

  // ── Destaques positivos ────────────────────────────────────────────────
  const melhoras = maioresMelhoras(d.todas, ano, mes, 5);
  if (melhoras.length) {
    tituloSecao(`${nSecao + 1}. Maiores evoluções de nota em relação ao mês anterior`);
    autoTable(doc, {
      ...estiloTabela,
      startY: y,
      head: [['Escola', 'CIE', 'Nota', 'Evolução']],
      body: melhoras.map((m) => [m.linha.escola_nome, m.linha.codigo_escola, num(m.linha.nota), `+${num(m.variacao, 1)} pts`]),
      columnStyles: { 2: { halign: 'right' }, 3: { halign: 'right', textColor: COR_OK, fontStyle: 'bold' } },
    });
    posTabela();
  }

  // ── Tabela completa ────────────────────────────────────────────────────
  doc.addPage();
  y = topo;
  tituloSecao(`Anexo — Resultado da fiscalização por escola (${nomePeriodo(ano, mes)})`);
  const ordenadas = [...d.linhas].sort((a, b) => a.escola_nome.localeCompare(b.escola_nome, 'pt-BR'));
  autoTable(doc, {
    ...estiloTabela,
    startY: y,
    head: [['Escola', 'CIE', 'Nota', 'Lib.', 'Cronograma', 'A pagar', 'Glosa']],
    body: ordenadas.map((l) => [
      l.escola_nome, l.codigo_escola, num(l.nota), `${num(l.percentual_liberacao, 0)}%`,
      brl(l.valor_cronograma ?? 0), brl(l.valor_pagar ?? 0), brl(l.diferenca ?? 0),
    ]),
    foot: [['TOTAL', '', num(r.notaMedia), `${num(r.pctConformidade, 0)}%*`, brl(r.totalCronograma), brl(r.totalPagar), brl(r.totalGlosa)]],
    footStyles: { fillColor: [226, 232, 240], textColor: [30, 41, 59], fontStyle: 'bold', fontSize: 7.5 },
    styles: { ...estiloTabela.styles, fontSize: 7 },
    columnStyles: {
      0: { cellWidth: 70 }, 2: { halign: 'right' }, 3: { halign: 'right' },
      4: { halign: 'right' }, 5: { halign: 'right' }, 6: { halign: 'right' },
    },
    didParseCell: (h) => {
      if (h.section !== 'body') return;
      const l = ordenadas[h.row.index];
      if (h.column.index === 2 && l.nota !== null && l.nota < LIMIARES.notaAtencao) h.cell.styles.textColor = COR_CRITICO;
      if (h.column.index === 6 && (l.diferenca ?? 0) > 0) h.cell.styles.textColor = COR_ATENCAO;
    },
  });
  y = (doc as any).lastAutoTable.finalY + 5;

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(7);
  doc.setTextColor(100, 100, 100);
  const nota = doc.splitTextToSize(
    `* Na linha de total: nota média e % de escolas com 100% de liberação. Glosa = valor do cronograma - valor a pagar. ` +
      `Critérios de alerta: nota < ${LIMIARES.notaAtencao} (crítica < ${LIMIARES.notaCritica}); liberação < 100% (crítica <= ${LIMIARES.liberacaoCritica}%); ` +
      `reincidência = ${LIMIARES.mesesReincidencia}+ meses seguidos com glosa (crítica ${LIMIARES.mesesReincidenciaCritica}+); queda >= ${LIMIARES.quedaNota} pts na nota. ` +
      'Fonte: relatório mensal do sistema de fiscalização importado pela SEFISC.',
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

  doc.save(`Relatorio_SEFISC_${rotuloServico(d.servico)}_${ano}-${String(mes).padStart(2, '0')}.pdf`);
}
