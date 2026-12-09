// Onde o app está rodando: página própria (Vercel / Android) ou embutido numa
// página do SharePoint (web part SPFx, ver src/embed/sharepoint.tsx).
//
// Fora do SharePoint nada aqui muda o comportamento: toda função devolve
// exatamente o que o código fazia antes.

export interface OpcoesEmbed {
  /** Endereço público do sistema (Vercel), usado nos links enviados a terceiros. */
  urlPublicaApp?: string;
  /** URL final de cada arquivo de public/ (ex.: { 'ure-logo.png': 'https://…' }). */
  arquivosPublicos?: Record<string, string>;
}

declare global {
  interface Window {
    __SGE_EMBED__?: OpcoesEmbed;
  }
}

/** true quando o app está embutido numa página do SharePoint. */
export function emSharePoint(): boolean {
  return typeof window !== 'undefined' && !!window.__SGE_EMBED__;
}

/**
 * URL de um arquivo de public/. Fora do SharePoint devolve `padrao`
 * (o caminho que o código já usava).
 */
export function urlArquivoPublico(nome: string, padrao: string): string {
  return window.__SGE_EMBED__?.arquivosPublicos?.[nome] ?? padrao;
}

/**
 * Origem usada para montar links públicos (formulário de dúvidas, agenda por
 * QR code). Dentro do SharePoint, window.location.origin seria o site da
 * Educação, então usa o endereço público configurado.
 */
export function origemPublicaApp(): string {
  const embed = window.__SGE_EMBED__;
  if (embed) return (embed.urlPublicaApp || import.meta.env.VITE_PUBLIC_APP_URL || window.location.origin).replace(/\/+$/, '');
  return window.location.origin;
}
