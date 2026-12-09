// Web part que hospeda o SGE inteiro numa página do SharePoint.
//
// Ela não tem lógica própria: carrega o pacote gerado por
// `npm run build:sharepoint` na raiz do repositório (copiado para ./app por
// `npm run preparar`) e chama montarSGE no elemento da web part.
// Use numa página "app de parte única" para o SGE ocupar a página toda.
import { Version } from '@microsoft/sp-core-library';
import { BaseClientSideWebPart } from '@microsoft/sp-webpart-base';

import { montarSGE } from './app/sge-sharepoint.js';
import './app/sge-sharepoint.css';
import ureLogo from './assets/ure-logo.png';
import brasao from './assets/brasao-sp.png';

// Endereço público do sistema, usado nos links enviados às escolas
// (formulário de dúvidas, agenda por QR code).
const URL_PUBLICA_APP = 'https://sge-gsu.vercel.app';

export default class SgeWebPart extends BaseClientSideWebPart<Record<string, never>> {
  private _desmontar: (() => void) | undefined;

  public render(): void {
    if (this._desmontar) return;
    this._desmontar = montarSGE(this.domElement, {
      urlPublicaApp: URL_PUBLICA_APP,
      arquivosPublicos: {
        'ure-logo.png': ureLogo,
        'brasao-sp.png': brasao,
      },
    });
  }

  protected onDispose(): void {
    this._desmontar?.();
    this._desmontar = undefined;
  }

  protected get dataVersion(): Version {
    return Version.parse('1.0');
  }
}
