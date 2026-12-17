// PDF da evolução de UMA escola no SAM Patrimônio, para enviar por e-mail:
// resumo, gráfico de % de conclusão por resposta do formulário semanal,
// histórico por etapa, etapas pendentes e alocação dos itens por divisão.
import jsPDF from 'jspdf';
import autoTable from 'jspdf-autotable';
import { addTimbradoAllPages, TIMBRADO_HEADER_H, TIMBRADO_FOOTER_H } from './pdfTimbrado';

type Status = 'C' | 'I' | 'NA' | '';
export interface RespostaPdf {
  id: string;
  concluidoEm: string; // 'YYYY-MM-DDTHH:mm'
  valores: Status[];
  completas: number;
  aplicaveis: number;
  pct: number;
  originais?: Record<number, Status>; // etapas validadas pela URE
}
export interface DivisaoPdf { total: number; alocados: number; divisoes: { nome: string; qtd: number }[] }

export interface DadosEvolucaoSam {
  escola: string;
  ua?: string | null;
  etapas: string[];
  respostas: RespostaPdf[]; // ordem cronológica
  divisao: DivisaoPdf | null;
}

type RGB = [number, number, number];
const COR_TITULO: RGB = [51, 65, 85];
const STATUS_PDF: Record<Status, { txt: string; fill: RGB; text: RGB }> = {
  C: { txt: 'Completo', fill: [209, 250, 229], text: [6, 95, 70] },
  I: { txt: 'Incompleto', fill: [254, 243, 199], text: [146, 64, 14] },
  NA: { txt: 'N/A', fill: [241, 245, 249], text: [148, 163, 184] },
  '': { txt: '—', fill: [255, 255, 255], text: [203, 213, 225] },
};

const dataBr = (iso: string) => (iso ? `${iso.slice(8, 10)}/${iso.slice(5, 7)}/${iso.slice(0, 4)}` : '—');
const dataCurta = (iso: string) => `${iso.slice(8, 10)}/${iso.slice(5, 7)}`;
const pct1 = (n: number, d: number) => (d ? Math.round((n / d) * 1000) / 10 : 0);
const fmtN = (n: number) => n.toLocaleString('pt-BR');

function corPct(p: number): RGB {
  if (p >= 80) return [16, 185, 129];
  if (p >= 50) return [132, 204, 22];
  if (p >= 25) return [245, 158, 11];
  return [239, 68, 68];
}

const MAX_COLUNAS_HISTORICO = 8;
const MAX_BARRAS = 16;

export function gerarEvolucaoSamPdf(d: DadosEvolucaoSam): void {
  const doc = new jsPDF('portrait');
  const pageW = doc.internal.pageSize.getWidth();
  const pageH = doc.internal.pageSize.getHeight();
  const margin = 14;
  const larguraUtil = pageW - margin * 2;
  const topo = TIMBRADO_HEADER_H + 8;
  const limite = pageH - TIMBRADO_FOOTER_H - 8;
  const margemTabela = { left: margin, right: margin, top: TIMBRADO_HEADER_H + 6, bottom: TIMBRADO_FOOTER_H + 6 };
  let y = topo;

  const garantirEspaco = (h: number) => { if (y + h > limite) { doc.addPage(); y = topo; } };
  const tituloSecao = (txt: string, reserva = 24) => {
    garantirEspaco(8 + reserva);
    doc.setFillColor(...COR_TITULO);
    doc.rect(margin, y - 3.6, 1.6, 5, 'F');
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(10.5);
    doc.setTextColor(30, 41, 59);
    doc.text(txt, margin + 4, y);
    doc.setTextColor(0, 0, 0);
    y += 6;
  };
  const posTabela = () => { y = (doc as any).lastAutoTable.finalY + 8; };
  const texto = (t: string, tam = 9, cor: RGB = [71, 85, 105]) => {
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(tam);
    doc.setTextColor(...cor);
    const l = doc.splitTextToSize(t, larguraUtil);
    garantirEspaco(l.length * tam * 0.45);
    doc.text(l, margin, y);
    y += l.length * tam * 0.45 + 2;
    doc.setTextColor(0, 0, 0);
  };

  const { respostas, etapas, divisao } = d;
  const ultima = respostas[respostas.length - 1] ?? null;
  const anterior = respostas[respostas.length - 2] ?? null;
  const primeira = respostas[0] ?? null;

  // ── Cabeçalho ──────────────────────────────────────────────────────────
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(13);
  doc.text('ACOMPANHAMENTO SAM PATRIMÔNIO', pageW / 2, y, { align: 'center' });
  y += 6;
  doc.setFontSize(11);
  doc.text('Evolução da Unidade Escolar', pageW / 2, y, { align: 'center' });
  y += 8;
  doc.setFillColor(241, 245, 249);
  doc.roundedRect(margin, y - 5, larguraUtil, 10, 2, 2, 'F');
  doc.setFontSize(10.5);
  doc.setTextColor(30, 41, 59);
  const linhaEscola = doc.splitTextToSize(`${d.escola}${d.ua ? `  ·  UA ${d.ua}` : ''}`, larguraUtil - 6)[0];
  doc.text(linhaEscola, pageW / 2, y + 1.3, { align: 'center' });
  doc.setTextColor(0, 0, 0);
  y += 12;

  // ── Resumo (cartões) ───────────────────────────────────────────────────
  const hoje = new Date(); hoje.setHours(0, 0, 0, 0);
  const dias = ultima ? Math.round((hoje.getTime() - new Date(`${ultima.concluidoEm.slice(0, 10)}T00:00`).getTime()) / 86400000) : null;
  const delta = ultima && anterior ? ultima.pct - anterior.pct : null;
  const cards: { titulo: string; valor: string; sub?: string; cor?: RGB }[] = [
    { titulo: 'Última resposta', valor: ultima ? dataBr(ultima.concluidoEm) : '—', sub: dias === null ? 'nunca respondeu' : dias === 0 ? 'hoje' : `há ${dias} dia${dias > 1 ? 's' : ''}` },
    { titulo: 'Conclusão atual', valor: ultima ? `${ultima.pct}%` : '—', sub: ultima ? `${ultima.completas} de ${ultima.aplicaveis} etapas` : '', cor: ultima ? corPct(ultima.pct) : undefined },
    { titulo: 'Variação', valor: delta === null ? '—' : `${delta > 0 ? '+' : ''}${delta} p.p.`, sub: 'vs. resposta anterior' },
    { titulo: 'Itens em divisão', valor: divisao ? `${pct1(divisao.alocados, divisao.total)}%` : '—', sub: divisao ? `${fmtN(divisao.alocados)} de ${fmtN(divisao.total)} itens` : 'aba não encontrada', cor: divisao ? corPct(pct1(divisao.alocados, divisao.total)) : undefined },
  ];
  const gap = 4;
  const cw = (larguraUtil - gap * (cards.length - 1)) / cards.length;
  cards.forEach((c, i) => {
    const x = margin + i * (cw + gap);
    doc.setDrawColor(226, 232, 240);
    doc.setFillColor(255, 255, 255);
    doc.roundedRect(x, y, cw, 20, 2, 2, 'FD');
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(7.5);
    doc.setTextColor(100, 116, 139);
    doc.text(c.titulo.toUpperCase(), x + cw / 2, y + 5, { align: 'center' });
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(14);
    doc.setTextColor(...(c.cor ?? [30, 41, 59] as RGB));
    doc.text(c.valor, x + cw / 2, y + 12.5, { align: 'center' });
    if (c.sub) {
      doc.setFont('helvetica', 'normal');
      doc.setFontSize(7);
      doc.setTextColor(100, 116, 139);
      doc.text(c.sub, x + cw / 2, y + 17, { align: 'center' });
    }
  });
  doc.setTextColor(0, 0, 0);
  y += 27;

  if (ultima && primeira && respostas.length > 1) {
    texto(`Desde a primeira resposta (${dataBr(primeira.concluidoEm)}), a conclusão passou de ${primeira.pct}% para ${ultima.pct}% `
      + `(${ultima.pct - primeira.pct >= 0 ? '+' : ''}${ultima.pct - primeira.pct} p.p.), em ${respostas.length} respostas ao formulário.`);
    y += 2;
  }

  // ── Gráfico de evolução ────────────────────────────────────────────────
  if (respostas.length) {
    const serie = respostas.slice(-MAX_BARRAS);
    const altG = 48;
    tituloSecao('Evolução da conclusão (% de etapas completas por resposta)', altG + 14);
    const gx = margin + 10, gw = larguraUtil - 12, gy = y + 2;
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(6.5);
    doc.setTextColor(148, 163, 184);
    doc.setDrawColor(226, 232, 240);
    [0, 25, 50, 75, 100].forEach(v => {
      const ly = gy + altG - (v / 100) * altG;
      doc.line(gx, ly, gx + gw, ly);
      doc.text(`${v}%`, gx - 1.5, ly + 1, { align: 'right' });
    });
    const slot = gw / serie.length;
    const bw = Math.min(14, slot * 0.6);
    serie.forEach((r, i) => {
      const h = (r.pct / 100) * altG;
      const bx = gx + i * slot + (slot - bw) / 2;
      doc.setFillColor(...corPct(r.pct));
      if (h > 0) doc.rect(bx, gy + altG - h, bw, h, 'F');
      doc.setFont('helvetica', 'bold');
      doc.setFontSize(7);
      doc.setTextColor(51, 65, 85);
      doc.text(`${r.pct}%`, bx + bw / 2, gy + altG - h - 1.2, { align: 'center' });
      doc.setFont('helvetica', 'normal');
      doc.setFontSize(6.5);
      doc.setTextColor(100, 116, 139);
      doc.text(dataCurta(r.concluidoEm), bx + bw / 2, gy + altG + 4, { align: 'center' });
    });
    doc.setTextColor(0, 0, 0);
    y = gy + altG + 10;
    if (respostas.length > MAX_BARRAS) texto(`Exibidas as últimas ${MAX_BARRAS} respostas de ${respostas.length}.`, 7, [148, 163, 184]);
  }

  // ── Etapas pendentes ───────────────────────────────────────────────────
  if (ultima) {
    const pendentes = etapas.filter((_, i) => ultima.valores[i] === 'I');
    tituloSecao(`Etapas pendentes na última resposta (${pendentes.length})`, 12);
    if (pendentes.length) {
      autoTable(doc, {
        startY: y,
        margin: margemTabela,
        head: [['#', 'Etapa']],
        body: pendentes.map(p => [String(etapas.indexOf(p) + 1), p]),
        theme: 'grid',
      rowPageBreak: 'avoid',
        styles: { fontSize: 8, cellPadding: 1.6 },
        headStyles: { fillColor: [146, 64, 14], textColor: 255 },
        columnStyles: { 0: { cellWidth: 10, halign: 'center' } },
      });
      posTabela();
    } else {
      texto('Todas as etapas aplicáveis estão concluídas.', 9, [6, 95, 70]);
      y += 2;
    }
  }

  // ── Histórico por etapa ────────────────────────────────────────────────
  if (respostas.length && etapas.length) {
    const cols = respostas.slice(-MAX_COLUNAS_HISTORICO);
    tituloSecao('Histórico por etapa (respostas ao formulário semanal)', 30);
    autoTable(doc, {
      startY: y,
      margin: margemTabela,
      head: [['Etapa', ...cols.map(r => dataCurta(r.concluidoEm))]],
      body: [
        ...etapas.map((et, i) => [`${i + 1}. ${et}`, ...cols.map(r => `${STATUS_PDF[r.valores[i] ?? ''].txt}${r.originais?.[i] !== undefined ? ' *' : ''}`)]),
        ['Conclusão', ...cols.map(r => `${r.pct}%`)],
      ],
      theme: 'grid',
      rowPageBreak: 'avoid',
      styles: { fontSize: 6.8, cellPadding: 1.2, valign: 'middle' },
      headStyles: { fillColor: COR_TITULO, textColor: 255, halign: 'center' },
      columnStyles: { 0: { cellWidth: Math.max(60, larguraUtil - cols.length * 17) } },
      didParseCell: (h) => {
        if (h.section !== 'body' || h.column.index === 0) return;
        h.cell.styles.halign = 'center';
        if (h.row.index === etapas.length) { h.cell.styles.fontStyle = 'bold'; return; }
        const r = cols[h.column.index - 1];
        const s = STATUS_PDF[r.valores[h.row.index] ?? ''];
        h.cell.styles.fillColor = s.fill;
        h.cell.styles.textColor = s.text;
      },
    });
    posTabela();
    if (cols.some(r => r.originais && Object.keys(r.originais).length)) {
      texto('* Situação validada pela URE, que prevalece sobre a informada pela escola no formulário.', 7, [37, 99, 235]);
    }
    if (respostas.length > MAX_COLUNAS_HISTORICO) texto(`Exibidas as últimas ${MAX_COLUNAS_HISTORICO} respostas de ${respostas.length}.`, 7, [148, 163, 184]);
  }

  // ── Alocação por divisão ───────────────────────────────────────────────
  tituloSecao('Alocação dos itens por divisão', 20);
  if (!divisao) {
    texto('A aba da escola (código UA) ainda não foi encontrada na planilha do SAM.');
  } else {
    const sem = divisao.total - divisao.alocados;
    texto(`${fmtN(divisao.total)} itens no SAM: ${fmtN(divisao.alocados)} alocados em alguma divisão (${pct1(divisao.alocados, divisao.total)}%) `
      + `e ${fmtN(sem)} sem divisão (${pct1(sem, divisao.total)}%). Todo item precisa ser alocado em uma divisão.`);
    autoTable(doc, {
      startY: y,
      margin: margemTabela,
      head: [['Divisão', 'Itens', '% do total']],
      body: [
        ...divisao.divisoes.map(dv => [dv.nome, fmtN(dv.qtd), `${pct1(dv.qtd, divisao.total)}%`]),
        ...(sem > 0 ? [['Sem divisão', fmtN(sem), `${pct1(sem, divisao.total)}%`]] : []),
        ['Total', fmtN(divisao.total), '100%'],
      ],
      theme: 'grid',
      rowPageBreak: 'avoid',
      styles: { fontSize: 8, cellPadding: 1.6 },
      headStyles: { fillColor: COR_TITULO, textColor: 255 },
      columnStyles: { 1: { halign: 'right', cellWidth: 24 }, 2: { halign: 'right', cellWidth: 24 } },
      didParseCell: (h) => {
        if (h.section !== 'body') return;
        const rotulo = String((h.row.raw as string[])[0]);
        const ultimaLinha = h.row.index === (h.table.body.length - 1);
        if (ultimaLinha) { h.cell.styles.fontStyle = 'bold'; h.cell.styles.fillColor = [241, 245, 249]; }
        else if (rotulo === 'Sem divisão' && sem > 0 && h.row.index === divisao.divisoes.length) {
          h.cell.styles.fillColor = [254, 226, 226];
          h.cell.styles.textColor = [185, 28, 28];
          h.cell.styles.fontStyle = 'bold';
        }
      },
    });
    posTabela();
  }

  // ── Nota ───────────────────────────────────────────────────────────────
  texto('Conclusão = etapas completas ÷ etapas aplicáveis (exclui "Não se aplica"), conforme as respostas da escola ao formulário semanal do SAM Patrimônio. '
    + 'Item alocado = item com a "Descrição da Divisão" preenchida na planilha do SAM.', 7, [100, 100, 100]);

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

  const nomeArq = d.escola.normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^A-Za-z0-9]+/g, '_').replace(/^_|_$/g, '');
  doc.save(`SAM_Evolucao_${nomeArq}_${new Date().toISOString().slice(0, 10)}.pdf`);
}
