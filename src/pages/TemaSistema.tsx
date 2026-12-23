import { useEffect, useState } from 'react';
import toast from 'react-hot-toast';
import { Palette, Save, Eye, EyeOff, CalendarRange, Loader2, Sparkles } from 'lucide-react';
import { supabase } from '../lib/supabase';
import {
  carregarTemaSistema, salvarTemaSistema, temaVigente, hojeBrasilia,
  EVENTO_TEMA_ALTERADO, type TemaSistemaConfig,
} from '../lib/temaSistema';
import { CHAVE_PREVIA_TEMA } from '../components/TemaSazonal';

function formatarData(iso: string | null) {
  if (!iso) return '—';
  const [a, m, d] = iso.split('-');
  return `${d}/${m}/${a}`;
}

function sugestaoPeriodoNatal(hoje = hojeBrasilia()) {
  const [ano, mes] = hoje.split('-').map(Number);
  // Em janeiro, a temporada é a que começou no ano anterior.
  const anoInicio = mes === 1 ? ano - 1 : ano;
  return { inicio: `${anoInicio}-12-01`, fim: `${anoInicio + 1}-01-06` };
}

export function TemaSistema() {
  const [carregando, setCarregando] = useState(true);
  const [salvando, setSalvando] = useState(false);
  const [ativo, setAtivo] = useState(false);
  const [inicio, setInicio] = useState('');
  const [fim, setFim] = useState('');
  const [salvo, setSalvo] = useState<TemaSistemaConfig | null>(null);
  const [previa, setPrevia] = useState(() => !!sessionStorage.getItem(CHAVE_PREVIA_TEMA));

  useEffect(() => {
    carregarTemaSistema().then(cfg => {
      setSalvo(cfg);
      if (cfg) {
        setAtivo(cfg.ativo);
        setInicio(cfg.inicio || '');
        setFim(cfg.fim || '');
      }
      setCarregando(false);
    });
  }, []);

  const hoje = hojeBrasilia();
  const vigenteAgora = temaVigente(salvo) === 'natal';
  const status = !salvo?.ativo || !salvo.inicio || !salvo.fim
    ? { texto: 'Tema padrão (nenhum período ativo)', cor: 'bg-slate-100 text-slate-600' }
    : vigenteAgora
      ? { texto: `Tema de Natal ATIVO até ${formatarData(salvo.fim)}`, cor: 'bg-emerald-100 text-emerald-700' }
      : hoje < salvo.inicio
        ? { texto: `Agendado: começa em ${formatarData(salvo.inicio)}`, cor: 'bg-amber-100 text-amber-700' }
        : { texto: `Período encerrado em ${formatarData(salvo.fim)} — tema padrão`, cor: 'bg-slate-100 text-slate-600' };

  async function salvar() {
    if (ativo && (!inicio || !fim)) {
      toast.error('Informe a data de início e de fim.');
      return;
    }
    if (inicio && fim && fim < inicio) {
      toast.error('A data de fim deve ser igual ou posterior à de início.');
      return;
    }
    setSalvando(true);
    try {
      const { data: { user } } = await supabase.auth.getUser();
      const cfg = { tema: 'natal' as const, ativo, inicio: inicio || null, fim: fim || null };
      await salvarTemaSistema(cfg, user?.id ?? null);
      setSalvo(cfg);
      toast.success('Tema do sistema salvo.');
    } catch (e: any) {
      console.error(e);
      toast.error('Não foi possível salvar: ' + (e?.message || 'erro desconhecido'));
    } finally {
      setSalvando(false);
    }
  }

  function alternarPrevia() {
    if (previa) sessionStorage.removeItem(CHAVE_PREVIA_TEMA);
    else sessionStorage.setItem(CHAVE_PREVIA_TEMA, 'natal');
    setPrevia(!previa);
    window.dispatchEvent(new Event(EVENTO_TEMA_ALTERADO));
  }

  function usarSugestao() {
    const s = sugestaoPeriodoNatal();
    setInicio(s.inicio);
    setFim(s.fim);
    setAtivo(true);
  }

  if (carregando) {
    return (
      <div className="flex items-center justify-center py-24 text-slate-400">
        <Loader2 className="animate-spin" size={28} />
      </div>
    );
  }

  return (
    <div className="space-y-6 max-w-3xl">
      <div className="flex items-center gap-3">
        <div className="w-12 h-12 rounded-2xl bg-blue-600 text-white flex items-center justify-center shadow-lg shadow-blue-200">
          <Palette size={24} />
        </div>
        <div>
          <h1 className="text-2xl font-black text-slate-800">Tema do Sistema</h1>
          <p className="text-sm text-slate-500">
            O tema atual é o padrão. Defina um período para o sistema inteiro ficar com o tema de Natal — vale para todos os usuários.
          </p>
        </div>
      </div>

      <div className={`rounded-2xl px-4 py-3 text-sm font-bold ${status.cor}`}>{status.texto}</div>

      <div className="bg-white rounded-2xl border border-slate-200 shadow-sm p-6 space-y-6">
        <div className="flex items-center justify-between gap-4">
          <div>
            <p className="font-bold text-slate-800 flex items-center gap-2">🎄 Tema de Natal</p>
            <p className="text-xs text-slate-500 mt-1">
              Cores vermelho/verde/dourado, menu verde-pinheiro, pisca-pisca no cabeçalho e neve caindo.
              Volta sozinho ao padrão após a data de fim.
            </p>
          </div>
          <button
            type="button"
            onClick={() => setAtivo(!ativo)}
            className={`relative w-14 h-8 rounded-full transition-colors shrink-0 ${ativo ? 'bg-emerald-500' : 'bg-slate-300'}`}
            aria-pressed={ativo}
            title={ativo ? 'Desativar' : 'Ativar'}
          >
            <span className={`absolute top-1 left-1 w-6 h-6 rounded-full bg-white shadow transition-transform ${ativo ? 'translate-x-6' : ''}`} />
          </button>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <label className="block">
            <span className="text-xs font-bold text-slate-500 uppercase tracking-wider">Início</span>
            <input
              type="date"
              value={inicio}
              onChange={e => setInicio(e.target.value)}
              className="mt-1 w-full border border-slate-200 rounded-xl px-3 py-2.5 text-sm focus:outline-none focus:border-blue-500 focus:ring-2 focus:ring-blue-100"
            />
          </label>
          <label className="block">
            <span className="text-xs font-bold text-slate-500 uppercase tracking-wider">Fim (inclusive)</span>
            <input
              type="date"
              value={fim}
              min={inicio || undefined}
              onChange={e => setFim(e.target.value)}
              className="mt-1 w-full border border-slate-200 rounded-xl px-3 py-2.5 text-sm focus:outline-none focus:border-blue-500 focus:ring-2 focus:ring-blue-100"
            />
          </label>
        </div>

        <button
          type="button"
          onClick={usarSugestao}
          className="text-xs font-bold text-indigo-600 hover:text-indigo-700 flex items-center gap-1.5"
        >
          <CalendarRange size={14} /> Usar período sugerido (01/12 a 06/01)
        </button>

        <div className="flex flex-wrap gap-3 pt-2 border-t border-slate-100">
          <button
            type="button"
            onClick={salvar}
            disabled={salvando}
            className="flex items-center gap-2 bg-blue-600 hover:bg-blue-700 disabled:opacity-60 text-white font-bold text-sm px-5 py-2.5 rounded-xl shadow-md transition-colors"
          >
            {salvando ? <Loader2 size={16} className="animate-spin" /> : <Save size={16} />}
            Salvar
          </button>
          <button
            type="button"
            onClick={alternarPrevia}
            className="flex items-center gap-2 bg-white border border-slate-200 hover:bg-slate-50 text-slate-700 font-bold text-sm px-5 py-2.5 rounded-xl transition-colors"
          >
            {previa ? <EyeOff size={16} /> : <Eye size={16} />}
            {previa ? 'Encerrar pré-visualização' : 'Pré-visualizar (só para mim)'}
          </button>
        </div>
      </div>

      <p className="text-xs text-slate-400 flex items-start gap-1.5">
        <Sparkles size={14} className="shrink-0 mt-0.5" />
        A pré-visualização vale só nesta aba e não altera nada para os outros usuários. Neve e pisca-pisca não saem na impressão.
      </p>
    </div>
  );
}
