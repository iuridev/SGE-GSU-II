// Copia o pacote do SGE (gerado na raiz por `npm run build:sharepoint`) e as
// imagens de public/ para dentro da web part, antes do build do SPFx.
import { copyFileSync, existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const aqui = dirname(fileURLToPath(import.meta.url));
const raizRepo = join(aqui, '..', '..', '..');
const origem = join(raizRepo, 'dist-sharepoint');
const destinoApp = join(aqui, '..', 'src', 'webparts', 'sge', 'app');
const destinoAssets = join(aqui, '..', 'src', 'webparts', 'sge', 'assets');

if (!existsSync(join(origem, 'sge-sharepoint.js'))) {
  console.error('Pacote não encontrado. Na raiz do repositório rode: npm run build:sharepoint');
  process.exit(1);
}

mkdirSync(destinoApp, { recursive: true });
mkdirSync(destinoAssets, { recursive: true });

for (const arq of ['sge-sharepoint.js', 'sge-sharepoint.css']) {
  copyFileSync(join(origem, arq), join(destinoApp, arq));
}
writeFileSync(
  join(destinoApp, 'sge-sharepoint.d.ts'),
  `export interface OpcoesEmbed {
  urlPublicaApp?: string;
  arquivosPublicos?: Record<string, string>;
}
export declare function montarSGE(elemento: HTMLElement, opcoes?: OpcoesEmbed): () => void;
`,
);

for (const img of ['ure-logo.png', 'brasao-sp.png']) {
  copyFileSync(join(raizRepo, 'public', img), join(destinoAssets, img));
}

console.log('Pacote do SGE copiado para src/webparts/sge/app.');
