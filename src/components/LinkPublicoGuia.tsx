import { useState } from 'react';
import { Check, Link2 } from 'lucide-react';

export type GuiaPublicoId = 'inservivel' | 'permanente';

export function linkPublicoGuia(guia: GuiaPublicoId) {
  return `${window.location.origin}/?guia=${guia}`;
}

/** Botão que copia o link do guia aberto sem login, para enviar às escolas. */
export function LinkPublicoGuia({ guia }: { guia: GuiaPublicoId }) {
  const [copiado, setCopiado] = useState(false);

  const copiar = async () => {
    const link = linkPublicoGuia(guia);
    try {
      await navigator.clipboard.writeText(link);
    } catch {
      window.prompt('Copie o link público do guia:', link);
      return;
    }
    setCopiado(true);
    setTimeout(() => setCopiado(false), 2000);
  };

  return (
    <button
      type="button"
      onClick={copiar}
      title="Link que abre este guia sem precisar de login"
      className="inline-flex items-center gap-2 px-3 py-2 rounded-xl border border-slate-200 bg-white text-sm font-semibold text-slate-600 hover:bg-slate-50 print:hidden"
    >
      {copiado ? <Check size={16} className="text-emerald-600" /> : <Link2 size={16} />}
      {copiado ? 'Link copiado' : 'Copiar link público (sem login)'}
    </button>
  );
}
