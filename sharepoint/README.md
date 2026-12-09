# SGE-GSU no SharePoint

Versão do SGE que roda dentro de uma página do SharePoint (login da conta
@educacao.sp.gov.br no Microsoft 365). É o **mesmo código** do sistema da
Vercel, empacotado como web part SPFx. A versão da Vercel e o app Android não
mudam.

## Como gerar o pacote (`.sppkg`)

Na raiz do repositório:

```bash
npm run build:sharepoint          # gera dist-sharepoint/ (app + CSS escopado)
cd sharepoint/sge-webpart
npm install                       # só na primeira vez
npm run build                     # copia o pacote e gera o .sppkg
```

Resultado: `sharepoint/sge-webpart/sharepoint/solution/sge-gsu.sppkg`.

A cada nova versão do sistema, suba o número em
`sge-webpart/config/package-solution.json` (`solution.version`) antes do build.

## Teste local, sem SharePoint

```bash
npm run build:sharepoint
npx vite preview --outDir . --port 4180
```

Abra `http://localhost:4180/sharepoint/teste-local.html`. A barra azul simula o
SharePoint e não pode mudar de estilo quando o SGE carrega.

## Instalação (feita pela TI)

1. Enviar `sge-gsu.sppkg` ao **Catálogo de Aplicativos** do tenant e implantar.
2. No site escolhido: **Novo › Página**, layout **"App de parte única"**,
   escolher a web part **SGE-GSU**. O sistema ocupa a página toda.

## O que depende da TI

| Item | Para quê |
|---|---|
| Publicar o `.sppkg` no Catálogo de Aplicativos | Instalar a web part |
| Proxy no Azure **com suporte a WebSocket** (App Service, Container Apps ou API Management) | Acessar o Supabase de dentro da rede corporativa |
| Registro de aplicativo no Entra ID | Login automático com a conta @educacao.sp.gov.br |

Sem o proxy, a versão SharePoint já funciona **fora** da rede corporativa. Quando
o proxy existir, basta pôr o endereço dele em `VITE_SUPABASE_URL` no arquivo
`.env.sharepoint` da raiz e gerar o pacote de novo. Nenhuma página muda.

## Como funciona

- `src/embed/sharepoint.tsx`: entrada do pacote (`montarSGE(elemento)`).
- `vite.sharepoint.config.ts`: build UMD com todo o CSS prefixado por `.sge-app`,
  para não alterar o visual do SharePoint.
- html2pdf, html2canvas, jsPDF e Leaflet vão dentro do pacote, em vez de CDN.
- `src/lib/ambiente.ts`: `emSharePoint()`. Logout/login não redirecionam para
  `/`, e links enviados às escolas usam o endereço público (Vercel).
- `sge-webpart/webpack-patch/pacote-sge.js`: impede o webpack do SPFx de
  reprocessar o pacote já pronto.

## Pendências a validar no SharePoint real

- Altura do app abaixo da barra do SharePoint (`--sge-topo`).
- Impressão/PDF dentro da página do SharePoint.
- Links públicos (dúvidas, agenda por QR code) continuam apontando para a
  Vercel, que estará bloqueada na rede corporativa. Eles são usados por quem
  está fora dela, mas vale confirmar.
