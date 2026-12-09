// Build do pacote para o SharePoint: `npm run build:sharepoint`.
// Gera dist-sharepoint/sge-sharepoint.js (UMD com montarSGE; global SGE) e
// dist-sharepoint/sge-sharepoint.css. Não interfere no build da Vercel
// (vite.config.ts), que continua igual.
//
// Variáveis: usa .env / .env.local e, por cima, .env.sharepoint (modo
// "sharepoint"). Ali entra VITE_SUPABASE_URL apontando para o proxy quando ele
// existir, e VITE_PUBLIC_APP_URL (endereço público da Vercel).
import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from 'tailwindcss';
import autoprefixer from 'autoprefixer';
import type { Plugin, Rule } from 'postcss';

const ESCOPO = '.sge-app';

// Prefixa todo seletor com .sge-app. html/body/:root/:host viram o próprio
// contêiner, para o reset do Tailwind (preflight) não atingir o SharePoint.
function prefixar(seletor: string): string {
  const s = seletor.trim();
  if (s.startsWith(ESCOPO)) return s;
  if (/^(html|body|:root|:host)$/.test(s)) return ESCOPO;
  const raiz = s.match(/^(html|body|:root|:host)(?=[\s>+~.:[#])/);
  if (raiz) return ESCOPO + s.slice(raiz[0].length);
  return `${ESCOPO} ${s}`;
}

function escopoSharePoint(): Plugin {
  return {
    postcssPlugin: 'sge-escopo-sharepoint',
    Once(root) {
      root.walkRules((rule: Rule) => {
        const pai = rule.parent;
        if (pai && pai.type === 'atrule' && /keyframes$/i.test((pai as { name: string }).name)) return;
        rule.selectors = rule.selectors.map(prefixar);
      });
    },
  };
}

export default defineConfig({
  plugins: [react()],
  publicDir: false,
  define: {
    'process.env.NODE_ENV': JSON.stringify('production'),
  },
  css: {
    postcss: {
      plugins: [tailwindcss(), autoprefixer(), escopoSharePoint()],
    },
  },
  build: {
    outDir: 'dist-sharepoint',
    emptyOutDir: true,
    cssCodeSplit: false,
    chunkSizeWarningLimit: 20000,
    lib: {
      entry: 'src/embed/sharepoint.tsx',
      formats: ['umd'],
      name: 'SGE',
      fileName: () => 'sge-sharepoint.js',
      cssFileName: 'sge-sharepoint',
    },
    rollupOptions: {
      output: { inlineDynamicImports: true },
    },
  },
});
