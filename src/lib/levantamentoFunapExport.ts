// Levantamento FUNAP por ciclo em PDF e Word, para envio a outro setor: só as
// escolas que responderam, com as mesmas colunas do Relatório FUNAP de lote.
import jsPDF from 'jspdf';
import autoTable from 'jspdf-autotable';
import {
  AlignmentType, BorderStyle, Document, Footer, Header, Packer, PageOrientation, Paragraph,
  ShadingType, Table, TableCell, TableLayoutType, TableRow, TextRun, VerticalAlign, WidthType,
} from 'docx';
import { addTimbradoAllPages, TIMBRADO_FOOTER_H, TIMBRADO_HEADER_H } from './pdfTimbrado';

export interface LinhaLevantamento {
  diretoria: string;
  cie: string;
  escola: string;
  endereco: string;
  codigoBem: string;
  carteiras: number;
  cadeiras: number;
  transporte: string;
  dataPrevista: string;
  quantidadeViagens: string;
}

export interface DadosLevantamento {
  ciclo: number;
  totalEscolas: number;
  linhas: LinhaLevantamento[];
}

// Título, largura no Word (twips; soma = área útil do A4 paisagem) e alinhamento.
const COLUNAS: { titulo: string; largura: number; centro?: boolean; valor: (l: LinhaLevantamento) => string }[] = [
  { titulo: 'Diretoria', largura: 1450, valor: l => l.diretoria },
  { titulo: 'CIE', largura: 900, valor: l => l.cie },
  { titulo: 'Escola', largura: 3000, valor: l => l.escola },
  { titulo: 'Endereço', largura: 3348, valor: l => l.endereco },
  { titulo: 'Código do Bem', largura: 1050, centro: true, valor: l => l.codigoBem },
  { titulo: 'Carteiras', largura: 1100, centro: true, valor: l => String(l.carteiras) },
  { titulo: 'Cadeiras', largura: 1050, centro: true, valor: l => String(l.cadeiras) },
  { titulo: 'Transporte', largura: 1200, centro: true, valor: l => l.transporte },
  { titulo: 'Data Prevista', largura: 1200, centro: true, valor: l => l.dataPrevista },
  { titulo: 'Qtd. Viagens', largura: 1100, centro: true, valor: l => l.quantidadeViagens },
];

const TITULO = 'Levantamento de Reforma FUNAP — Carteiras e Cadeiras (CJA-05 / CJA-06)';

function resumo({ ciclo, totalEscolas, linhas }: DadosLevantamento): string {
  const carteiras = linhas.reduce((acc, l) => acc + l.carteiras, 0);
  const cadeiras = linhas.reduce((acc, l) => acc + l.cadeiras, 0);
  return `Ciclo ${ciclo} do levantamento — ${totalEscolas} escola(s), ${carteiras} carteira(s) e ${cadeiras} cadeira(s) solicitadas`;
}

export function montarPdfLevantamento(dados: DadosLevantamento): jsPDF {
  const doc = new jsPDF('landscape');
  let y = TIMBRADO_HEADER_H + 8;
  doc.setFontSize(13);
  doc.setTextColor(15, 118, 110);
  doc.text(TITULO, 14, y);
  y += 6;
  doc.setFontSize(9);
  doc.setTextColor(100);
  doc.text(`Gerado em: ${new Date().toLocaleString('pt-BR')}`, 14, y);
  y += 7;
  doc.setFontSize(11);
  doc.setTextColor(15, 118, 110);
  doc.text(resumo(dados), 14, y);

  autoTable(doc, {
    startY: y + 3,
    head: [COLUNAS.map(c => c.titulo)],
    body: dados.linhas.map(l => COLUNAS.map(c => c.valor(l))),
    theme: 'grid',
    headStyles: { fillColor: [13, 148, 136], textColor: 255, fontStyle: 'bold' },
    styles: { fontSize: 7.5, cellPadding: 2.5 },
    columnStyles: { 3: { cellWidth: 65 } },
    alternateRowStyles: { fillColor: [248, 250, 252] },
    rowPageBreak: 'avoid',
    margin: { top: TIMBRADO_HEADER_H + 6, bottom: TIMBRADO_FOOTER_H + 6 },
  });
  addTimbradoAllPages(doc);
  return doc;
}

const paragrafo = (texto: string, opts: { bold?: boolean; size: number; color?: string; centro?: boolean; depois?: number }) =>
  new Paragraph({
    alignment: opts.centro ? AlignmentType.CENTER : AlignmentType.LEFT,
    spacing: { after: opts.depois ?? 0 },
    children: [new TextRun({ text: texto, bold: opts.bold, size: opts.size, color: opts.color })],
  });

export function montarWordLevantamento(dados: DadosLevantamento): Document {
  const borda = { style: BorderStyle.SINGLE, size: 4, color: 'BFBFBF' };
  const celula = (texto: string, i: number, opts: { cabecalho?: boolean; fundo?: string } = {}) => new TableCell({
    width: { size: COLUNAS[i].largura, type: WidthType.DXA },
    borders: { top: borda, bottom: borda, left: borda, right: borda },
    margins: { top: 60, bottom: 60, left: 80, right: 80 },
    verticalAlign: VerticalAlign.CENTER,
    shading: opts.fundo ? { type: ShadingType.CLEAR, fill: opts.fundo, color: 'auto' } : undefined,
    children: [paragrafo(texto, {
      size: 15, bold: opts.cabecalho, color: opts.cabecalho ? 'FFFFFF' : undefined, centro: COLUNAS[i].centro,
    })],
  });

  const tabela = new Table({
    layout: TableLayoutType.FIXED,
    width: { size: COLUNAS.reduce((acc, c) => acc + c.largura, 0), type: WidthType.DXA },
    columnWidths: COLUNAS.map(c => c.largura),
    rows: [
      new TableRow({ tableHeader: true, cantSplit: true, children: COLUNAS.map((c, i) => celula(c.titulo, i, { cabecalho: true, fundo: '0D9488' })) }),
      ...dados.linhas.map((l, n) => new TableRow({
        cantSplit: true,
        children: COLUNAS.map((c, i) => celula(c.valor(l), i, { fundo: n % 2 ? 'F8FAFC' : undefined })),
      })),
    ],
  });

  // Mesmos textos do timbrado do PDF (src/lib/pdfTimbrado.ts).
  const linhaPreta = { style: BorderStyle.SINGLE, size: 6, color: '000000', space: 4 };
  const cabecalho = new Header({
    children: [
      paragrafo('SECRETARIA DE ESTADO DA EDUCAÇÃO', { bold: true, size: 18, centro: true }),
      paragrafo('UNIDADE REGIONAL DE ENSINO – GUARULHOS SUL', { bold: true, size: 16, centro: true }),
      paragrafo('SERVIÇO DE OBRAS E MANUTENÇÃO ESCOLAR', { bold: true, size: 16, centro: true }),
      paragrafo('Seção de Fiscalização', { size: 15, centro: true }),
      paragrafo('e-mail: gsu.seom@educacao.sp.gov.br   tel. (11) 2442-2286', { size: 14, centro: true }),
      new Paragraph({
        alignment: AlignmentType.CENTER,
        border: { bottom: linhaPreta },
        spacing: { after: 160 },
        children: [new TextRun({ text: 'e-mail: gsu.sefisc@educacao.sp.gov.br   tel.(11) 2442-2169', size: 14 })],
      }),
    ],
  });
  const rodape = new Footer({
    children: [new Paragraph({
      alignment: AlignmentType.CENTER,
      border: { top: linhaPreta },
      children: [new TextRun({ text: 'Avenida Emílio Ribas, 940, Vila Tijuco – Guarulhos, São Paulo', size: 14, color: '3C3C3C' })],
    })],
  });

  return new Document({
    creator: 'SGE · SEFISC · URE Guarulhos Sul',
    title: `Levantamento de Reforma FUNAP – Ciclo ${dados.ciclo}`,
    styles: { default: { document: { run: { font: 'Arial', size: 18 } } } },
    sections: [{
      properties: {
        page: {
          size: { width: 11906, height: 16838, orientation: PageOrientation.LANDSCAPE },
          margin: { top: 720, bottom: 720, left: 720, right: 720, header: 400, footer: 400 },
        },
      },
      headers: { default: cabecalho },
      footers: { default: rodape },
      children: [
        paragrafo(TITULO, { bold: true, size: 26, color: '0F766E', depois: 60 }),
        paragrafo(`Gerado em: ${new Date().toLocaleString('pt-BR')}`, { size: 18, color: '646464', depois: 100 }),
        paragrafo(resumo(dados), { bold: true, size: 21, color: '0F766E', depois: 120 }),
        tabela,
      ],
    }],
  });
}

const nomeArquivo = (ciclo: number) =>
  `Levantamento_FUNAP_Ciclo${ciclo}_${new Date().toISOString().split('T')[0]}`;

export function baixarPdfLevantamento(dados: DadosLevantamento): void {
  montarPdfLevantamento(dados).save(`${nomeArquivo(dados.ciclo)}.pdf`);
}

export async function baixarWordLevantamento(dados: DadosLevantamento): Promise<void> {
  const url = URL.createObjectURL(await Packer.toBlob(montarWordLevantamento(dados)));
  const a = document.createElement('a');
  a.href = url;
  a.download = `${nomeArquivo(dados.ciclo)}.docx`;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
