import { useEffect, useMemo, useState } from 'react';
import {
  carregarTemaSistema, temaVigente, EVENTO_TEMA_ALTERADO, type TemaSazonal,
} from '../lib/temaSistema';

// Pré-visualização só nesta aba (usada pela página Tema do Sistema).
export const CHAVE_PREVIA_TEMA = 'sge_tema_previa';

/**
 * Lê o tema sazonal configurado e aplica em <html data-tema="...">.
 * Recarrega ao mudar a configuração, ao voltar para a aba e a cada hora
 * (para virar sozinho na data de início/fim).
 */
export function useTemaSazonal(): TemaSazonal | null {
  const [tema, setTema] = useState<TemaSazonal | null>(null);

  useEffect(() => {
    let vivo = true;
    async function atualizar() {
      const previa = sessionStorage.getItem(CHAVE_PREVIA_TEMA) as TemaSazonal | null;
      const cfg = await carregarTemaSistema();
      if (!vivo) return;
      setTema(previa || temaVigente(cfg));
    }
    atualizar();
    const aoVoltar = () => { if (document.visibilityState === 'visible') atualizar(); };
    window.addEventListener(EVENTO_TEMA_ALTERADO, atualizar);
    document.addEventListener('visibilitychange', aoVoltar);
    const t = setInterval(atualizar, 60 * 60 * 1000);
    return () => {
      vivo = false;
      window.removeEventListener(EVENTO_TEMA_ALTERADO, atualizar);
      document.removeEventListener('visibilitychange', aoVoltar);
      clearInterval(t);
    };
  }, []);

  useEffect(() => {
    const raiz = document.documentElement;
    if (tema) raiz.dataset.tema = tema;
    else delete raiz.dataset.tema;
  }, [tema]);

  return tema;
}

export function NeveNatal() {
  const flocos = useMemo(
    // Poucos, pequenos, lentos e translúcidos: decoração sem atrapalhar a leitura.
    () => Array.from({ length: 16 }, (_, i) => ({
      left: Math.random() * 100,
      size: 6 + Math.random() * 6,
      duracao: 18 + Math.random() * 14,
      atraso: -Math.random() * 30,
      opacidade: 0.2 + Math.random() * 0.25,
      char: i % 3 === 0 ? '❅' : '❄',
    })),
    [],
  );
  return (
    <div className="tema-neve" aria-hidden="true">
      {flocos.map((f, i) => (
        <span
          key={i}
          style={{
            left: `${f.left}%`,
            fontSize: f.size,
            opacity: f.opacidade,
            animationDuration: `${f.duracao}s`,
            animationDelay: `${f.atraso}s`,
          }}
        >
          {f.char}
        </span>
      ))}
    </div>
  );
}

export function LuzesNatal({ quantidade = 28 }: { quantidade?: number }) {
  return (
    <div className="tema-luzes" aria-hidden="true">
      {Array.from({ length: quantidade }, (_, i) => <span key={i} />)}
    </div>
  );
}
