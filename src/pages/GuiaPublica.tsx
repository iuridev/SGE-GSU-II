import { Building2 } from 'lucide-react';
import GuiaDoacaoInservivel from './GuiaDoacaoInservivel';
import GuiaDoacaoPatrimonio from './GuiaDoacaoPatrimonio';
import type { GuiaPublicoId } from '../components/LinkPublicoGuia';

/** Guias de doação abertos sem login (/?guia=inservivel | /?guia=permanente). Não acessam o banco. */
export function GuiaPublica({ guia }: { guia: GuiaPublicoId }) {
  return (
    <div className="altura-tela overflow-y-auto bg-[#f8fafc] text-slate-900 print:h-auto print:overflow-visible">
      <header className="bg-white border-b border-slate-200 print:hidden">
        <div className="max-w-5xl mx-auto px-4 md:px-6 h-16 flex items-center gap-3">
          <div className="w-9 h-9 bg-blue-600 rounded-xl flex items-center justify-center text-white shrink-0">
            <Building2 size={20} />
          </div>
          <div className="min-w-0">
            <p className="font-black tracking-tight leading-none">SGE-GSU</p>
            <p className="text-[11px] text-slate-500 font-semibold mt-0.5 truncate">
              Unidade Regional de Ensino Guarulhos Sul
            </p>
          </div>
        </div>
      </header>
      {guia === 'inservivel' ? <GuiaDoacaoInservivel publico /> : <GuiaDoacaoPatrimonio publico />}
    </div>
  );
}

export function guiaPublicoDaUrl(): GuiaPublicoId | null {
  const g = new URLSearchParams(window.location.search).get('guia');
  return g === 'inservivel' || g === 'permanente' ? g : null;
}
