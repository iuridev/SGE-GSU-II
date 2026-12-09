// Ponto de entrada do SGE quando embutido numa página do SharePoint.
//
// Gerado por `npm run build:sharepoint` (vite.sharepoint.config.ts) e carregado
// pela web part SPFx da pasta sharepoint/. O build da Vercel/Android continua
// usando src/main.tsx e não importa este arquivo.
//
// Diferenças em relação ao main.tsx:
//  - o app é montado dentro de um elemento da página (não é dono do <body>);
//  - todo o CSS sai prefixado com .sge-app, para não alterar o SharePoint;
//  - as bibliotecas que as páginas buscam em CDN (html2pdf, html2canvas, jsPDF,
//    Leaflet) vêm dentro do pacote, porque o SharePoint só executa scripts de
//    origens autorizadas pela TI.
import React from 'react';
import ReactDOM from 'react-dom/client';
import html2canvas from 'html2canvas';
import { jsPDF } from 'jspdf';
import L from 'leaflet';
import html2pdf from 'html2pdf.js';
import 'leaflet/dist/leaflet.css';
import '../index.css';
import './sharepoint.css';
import App from '../App';
import type { OpcoesEmbed } from '../lib/ambiente';

// URLs exatamente como aparecem nas páginas (loadScript / loadLeaflet). Os
// loaders das páginas pulam o download quando já existe um <script src=…> ou
// <link href=…> com a mesma URL, então registramos marcadores inertes
// (type="text/plain" e rel desconhecido não são baixados pelo navegador).
const SCRIPTS_EMBUTIDOS = [
  'https://cdnjs.cloudflare.com/ajax/libs/html2pdf.js/0.10.1/html2pdf.bundle.min.js',
  'https://cdnjs.cloudflare.com/ajax/libs/html2canvas/1.4.1/html2canvas.min.js',
  'https://cdnjs.cloudflare.com/ajax/libs/jspdf/2.5.1/jspdf.umd.min.js',
  'https://unpkg.com/leaflet@1.9.4/dist/leaflet.js',
];
const ESTILOS_EMBUTIDOS = ['https://unpkg.com/leaflet@1.9.4/dist/leaflet.css'];

function registrarBibliotecasEmbutidas() {
  const w = window as unknown as Record<string, unknown>;
  w.html2canvas ??= html2canvas;
  w.jspdf ??= { jsPDF };
  w.L ??= L;
  w.html2pdf ??= html2pdf;

  for (const src of SCRIPTS_EMBUTIDOS) {
    if (document.querySelector(`script[src="${src}"]`)) continue;
    const s = document.createElement('script');
    s.type = 'text/plain';
    s.dataset.sgeEmbutido = '';
    s.setAttribute('src', src);
    document.head.appendChild(s);
  }
  for (const href of ESTILOS_EMBUTIDOS) {
    if (document.querySelector(`link[href="${href}"]`)) continue;
    const l = document.createElement('link');
    l.rel = 'sge-embutido';
    l.setAttribute('href', href);
    document.head.appendChild(l);
  }
}

/**
 * Monta o SGE dentro de `elemento`. Devolve a função que desmonta
 * (a web part chama ao sair da página).
 */
export function montarSGE(elemento: HTMLElement, opcoes: OpcoesEmbed = {}): () => void {
  window.__SGE_EMBED__ = opcoes;
  registrarBibliotecasEmbutidas();

  elemento.classList.add('sge-app');
  // Ocupa da posição do elemento até o fim da janela (abaixo da barra do
  // SharePoint), já que o layout do app é de tela cheia.
  const topo = Math.max(0, Math.round(elemento.getBoundingClientRect().top));
  elemento.style.setProperty('--sge-topo', `${topo}px`);

  const raiz = ReactDOM.createRoot(elemento);
  raiz.render(
    <React.StrictMode>
      <App />
    </React.StrictMode>,
  );

  return () => {
    raiz.unmount();
    elemento.classList.remove('sge-app');
    elemento.style.removeProperty('--sge-topo');
    delete window.__SGE_EMBED__;
  };
}

export type { OpcoesEmbed };
