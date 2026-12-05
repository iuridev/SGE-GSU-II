// SEFISC — painel da chefia do Setor de Fiscalização. Todo mês importa o
// relatório de fiscalização de cada contrato (limpeza, merenda…) por link do Drive ou .xlsx
// e mostra: o que exige atenção no mês, a evolução da rede e de cada escola,
// e gera o relatório mensal em PDF para a chefia.
// Regras de leitura/métricas/alertas ficam em src/lib/sefisc.ts.
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import * as XLSX from 'xlsx';
import toast from 'react-hot-toast';
import {
  AlertOctagon, AlertTriangle, ArrowDownRight, ArrowUpRight, BarChart3, CheckCircle2, ClipboardCheck, Copy,
  Download, ExternalLink, FileSpreadsheet, History, Link2, Loader2, Minus, RefreshCw, School, Search, Trash2,
  TrendingUp, Upload, X,
} from 'lucide-react';
import {
  Bar, BarChart, CartesianGrid, Line, LineChart, ResponsiveContainer, Tooltip, XAxis, YAxis,
} from 'recharts';
import { supabase } from '../lib/supabase';
import {
  FAIXAS_LIBERACAO, FAIXAS_NOTA, LIMIARES, MESES, SERVICOS, brl, calcularAlertas, historicoEscola, lerPlanilha,
  maioresMelhoras, rotuloServico, mesesSeguidosComGlosa, nomePeriodo, normalizarCodigo, num, periodoAnterior, periodoKey, resumirMes,
  serieMensal, textoResumoExecutivo,
  type Alerta, type Importacao, type LinhaFiscalizacao, type ResultadoLeitura, type Servico,
} from '../lib/sefisc';
import { gerarRelatorioSefiscPdf } from '../lib/sefiscRelatorioPdf';

const msgErro = (e: unknown) => (e instanceof Error ? e.message : (e as { message?: string })?.message ?? String(e));

type Aba = 'mes' | 'evolucao' | 'escolas' | 'importacoes';


const corNota = (n: number | null) =>
  n === null ? '#94a3b8' : (FAIXAS_NOTA.find((f) => n >= f.min) ?? FAIXAS_NOTA[4]).cor;

// Fundo suave para as células do mapa de calor (texto continua em tinta de texto).
const fundoNota = (n: number | null) => {
  if (n === null) return 'bg-slate-50 text-slate-300';
  if (n >= 95) return 'bg-emerald-100 text-emerald-900';
  if (n >= 90) return 'bg-emerald-50 text-emerald-800';
  if (n >= 80) return 'bg-amber-100 text-amber-900';
  if (n >= 70) return 'bg-orange-100 text-orange-900';
  return 'bg-red-100 text-red-900';
};

// Os dados ficam na planilha Google (abas SEFISC_*), lida e gravada pela
// Edge Function sefisc-planilha.
async function chamarPlanilha<T = Record<string, unknown>>(body: Record<string, unknown>): Promise<T> {
  const { data, error } = await supabase.functions.invoke('sefisc-planilha', { body });
  if (error) {
    const ctx = await (error as { context?: Response }).context?.json?.().catch(() => null);
    throw new Error(ctx?.error ?? error.message);
  }
  if (data?.error) throw new Error(data.error);
  return data as T;
}

const numOuNulo = (v: unknown) => (v === null || v === undefined || v === '' ? null : Number(v));

// ─────────────────────────────────────────────────────────────────────────────
export default function Sefisc() {
  const [servico, setServico] = useState<Servico>(() => (localStorage.getItem('sefisc_servico') as Servico) || 'LIMPEZA');
  useEffect(() => { localStorage.setItem('sefisc_servico', servico); }, [servico]);
  const [todas, setTodas] = useState<LinhaFiscalizacao[]>([]);
  const [importacoes, setImportacoes] = useState<Importacao[]>([]);
  const [carregando, setCarregando] = useState(true);
  const [aba, setAba] = useState<Aba>('mes');
  const [periodoSel, setPeriodoSel] = useState<number | null>(null);
  const [showImportar, setShowImportar] = useState(false);
  const [escolaAberta, setEscolaAberta] = useState<string | null>(null);
  const [planilhaUrl, setPlanilhaUrl] = useState<string | null>(null);

  const ultimaConsulta = useRef(0);
  const carregar = useCallback(async () => {
    const consulta = ++ultimaConsulta.current;
    setCarregando(true);
    try {
      const r = await chamarPlanilha<{ importacoes: Importacao[]; linhas: LinhaFiscalizacao[]; planilhaUrl: string }>({ action: 'listar', servico });
      if (consulta !== ultimaConsulta.current) return;
      setTodas(r.linhas.map((l) => ({
        ...l,
        ano: Number(l.ano),
        mes: Number(l.mes),
        nota: numOuNulo(l.nota),
        percentual_liberacao: numOuNulo(l.percentual_liberacao),
        valor_cronograma: numOuNulo(l.valor_cronograma),
        valor_pagar: numOuNulo(l.valor_pagar),
        diferenca: numOuNulo(l.diferenca),
      })));
      const imps = r.importacoes.map((i) => ({ ...i, ano: Number(i.ano), mes: Number(i.mes), total_escolas: Number(i.total_escolas) }));
      setImportacoes(imps);
      setPlanilhaUrl(r.planilhaUrl);
      setPeriodoSel((atual) => {
        const lista = imps.map((i) => periodoKey(i.ano, i.mes));
        return atual && lista.includes(atual) ? atual : lista[0] ?? null;
      });
    } catch (e) {
      toast.error(`Erro ao carregar dados: ${msgErro(e)}`);
    } finally {
      setCarregando(false);
    }
  }, [servico]);

  useEffect(() => { carregar(); }, [carregar]);

  const ano = periodoSel ? Math.floor(periodoSel / 100) : 0;
  const mes = periodoSel ? periodoSel % 100 : 0;
  const ant = periodoAnterior(ano, mes);

  const doMes = useMemo(() => todas.filter((l) => l.ano === ano && l.mes === mes), [todas, ano, mes]);
  const doMesAnterior = useMemo(() => todas.filter((l) => l.ano === ant.ano && l.mes === ant.mes), [todas, ant.ano, ant.mes]);
  const resumo = useMemo(() => resumirMes(doMes), [doMes]);
  const resumoAnt = useMemo(() => (doMesAnterior.length ? resumirMes(doMesAnterior) : null), [doMesAnterior]);
  const alertas = useMemo(() => (periodoSel ? calcularAlertas(todas, ano, mes) : []), [todas, ano, mes, periodoSel]);
  const serie = useMemo(() => serieMensal(todas), [todas]);

  const gerarPdf = () => {
    if (!periodoSel) return;
    try {
      gerarRelatorioSefiscPdf({
        servico, ano, mes, linhas: doMes, todas, resumo, resumoAnterior: resumoAnt, alertas,
        serie: serie.filter((p) => periodoKey(p.ano, p.mes) <= periodoSel),
      });
    } catch (e) {
      toast.error(`Erro ao gerar PDF: ${msgErro(e)}`);
    }
  };

  const servicoLabel = SERVICOS.find((s) => s.key === servico)?.label ?? servico;
  // Números de contrato já vistos neste serviço — usados para barrar a
  // importação de um arquivo de outro contrato (ex.: Merenda dentro de Limpeza).
  const contratosConhecidos = useMemo(() => [...new Set(todas.map((l) => l.contrato).filter(Boolean))], [todas]);
  const trocarServico = (s: Servico) => {
    if (s === servico) return;
    setServico(s); setPeriodoSel(null); setTodas([]); setImportacoes([]);
  };

  return (
    <div className="p-4 md:p-6 space-y-6 max-w-7xl mx-auto">
      {/* Cabeçalho */}
      <div className="flex items-start justify-between flex-wrap gap-3">
        <div>
          <h1 className="text-2xl font-bold text-slate-800 flex items-center gap-2">
            <ClipboardCheck className="text-blue-700" size={28} />
            SEFISC — Fiscalização de Contratos
          </h1>
          <p className="text-slate-500 text-sm mt-1">
            Acompanhamento mensal dos relatórios de fiscalização dos contratos
          </p>
          <div className="flex gap-1 mt-3 bg-slate-100 p-1 rounded-xl w-fit" role="tablist" aria-label="Contrato">
            {SERVICOS.map((s) => (
              <button
                key={s.key}
                role="tab"
                aria-selected={servico === s.key}
                onClick={() => trocarServico(s.key)}
                className={`px-4 py-1.5 rounded-lg text-sm font-semibold transition-all ${servico === s.key ? 'bg-blue-700 text-white shadow-sm' : 'text-slate-600 hover:text-slate-900'}`}
              >
                {s.label}
              </button>
            ))}
          </div>
        </div>
        <div className="flex gap-2 flex-wrap items-center">
          {importacoes.length > 0 && (
            <select
              value={periodoSel ?? ''}
              onChange={(e) => setPeriodoSel(Number(e.target.value))}
              className="px-3 py-2 border border-slate-200 rounded-lg text-sm font-semibold text-slate-700 bg-white"
              aria-label="Mês de referência"
            >
              {importacoes.map((i) => (
                <option key={i.id} value={periodoKey(i.ano, i.mes)}>{nomePeriodo(i.ano, i.mes)}</option>
              ))}
            </select>
          )}
          {planilhaUrl && (
            <a
              href={planilhaUrl} target="_blank" rel="noopener noreferrer"
              className="flex items-center gap-2 px-3 py-2 text-emerald-700 border border-emerald-200 bg-emerald-50 rounded-lg hover:bg-emerald-100 transition-colors text-sm font-medium"
            >
              <ExternalLink size={16} />
              Planilha
            </a>
          )}
          <button
            onClick={carregar}
            className="flex items-center gap-2 px-3 py-2 text-slate-600 border border-slate-200 rounded-lg hover:bg-slate-50 transition-colors text-sm"
          >
            <RefreshCw size={16} className={carregando ? 'animate-spin' : ''} />
            Atualizar
          </button>
          {periodoSel && (
            <button
              onClick={gerarPdf}
              className="flex items-center gap-2 px-3 py-2 text-blue-800 border border-blue-200 bg-blue-50 rounded-lg hover:bg-blue-100 transition-colors text-sm font-medium"
            >
              <Download size={16} />
              Relatório Mensal (PDF)
            </button>
          )}
          <button
            onClick={() => setShowImportar(true)}
            className="flex items-center gap-2 px-4 py-2 bg-blue-700 text-white rounded-lg hover:bg-blue-800 transition-colors text-sm font-medium"
          >
            <Upload size={16} />
            Importar mês
          </button>
        </div>
      </div>

      {carregando && todas.length === 0 ? (
        <div className="flex items-center justify-center py-24 text-slate-400">
          <Loader2 className="animate-spin mr-2" /> Carregando relatórios…
        </div>
      ) : importacoes.length === 0 ? (
        <EstadoVazio servicoLabel={servicoLabel} onImportar={() => setShowImportar(true)} />
      ) : (
        <>
          {/* Abas */}
          <div className="flex items-center gap-1 bg-slate-100 p-1 rounded-xl w-full sm:w-fit overflow-x-auto">
            {([
              { key: 'mes', label: 'Visão do Mês', icon: ClipboardCheck },
              { key: 'evolucao', label: 'Evolução', icon: TrendingUp },
              { key: 'escolas', label: 'Escolas', icon: School },
              { key: 'importacoes', label: 'Importações', icon: History },
            ] as const).map(({ key, label, icon: Icon }) => (
              <button
                key={key}
                onClick={() => setAba(key)}
                className={`flex-1 sm:flex-none flex items-center justify-center gap-2 px-4 py-2 rounded-lg text-xs font-semibold transition-all whitespace-nowrap ${
                  aba === key ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-500 hover:text-slate-700'
                }`}
              >
                <Icon size={15} />
                {label}
                {key === 'mes' && alertas.length > 0 && (
                  <span className="ml-1 px-1.5 py-0.5 rounded-full bg-red-100 text-red-700 text-[10px] font-bold">{alertas.length}</span>
                )}
              </button>
            ))}
          </div>

          {aba === 'mes' && (
            <VisaoMes
              servico={servico} ano={ano} mes={mes} todas={todas} resumo={resumo} resumoAnt={resumoAnt}
              alertas={alertas} onAbrirEscola={setEscolaAberta}
            />
          )}
          {aba === 'evolucao' && <Evolucao todas={todas} serie={serie} onAbrirEscola={setEscolaAberta} />}
          {aba === 'escolas' && (
            <ListaEscolas servico={servico} ano={ano} mes={mes} doMes={doMes} doMesAnterior={doMesAnterior} alertas={alertas} todas={todas} onAbrirEscola={setEscolaAberta} />
          )}
          {aba === 'importacoes' && <ListaImportacoes importacoes={importacoes} todas={todas} onMudou={carregar} />}
        </>
      )}

      {showImportar && (
        <ModalImportar
          servico={servico}
          importacoes={importacoes}
          contratosConhecidos={contratosConhecidos}
          carregandoServico={carregando}
          onTrocarServico={trocarServico}
          onFechar={() => setShowImportar(false)}
          onImportado={async (a, m) => {
            setShowImportar(false);
            await carregar();
            setPeriodoSel(periodoKey(a, m));
            setAba('mes');
          }}
        />
      )}
      {escolaAberta && <FichaEscola codigo={escolaAberta} todas={todas} onFechar={() => setEscolaAberta(null)} />}
    </div>
  );
}

// ─────────────────────────────────────────────────────────────────────────────
function EstadoVazio({ servicoLabel, onImportar }: { servicoLabel: string; onImportar: () => void }) {
  return (
    <div className="bg-white rounded-2xl border border-dashed border-slate-300 p-10 text-center">
      <FileSpreadsheet size={44} className="mx-auto text-blue-600 opacity-60" />
      <h2 className="mt-3 text-lg font-bold text-slate-800">Nenhum relatório importado ainda</h2>
      <p className="mt-1 text-sm text-slate-500 max-w-lg mx-auto">
        Importe o relatório mensal de fiscalização do contrato de {servicoLabel.toLowerCase()} (link do Google Drive ou arquivo .xlsx).
        A cada mês importado o painel passa a mostrar a evolução das escolas e da rede.
      </p>
      <button onClick={onImportar} className="mt-5 inline-flex items-center gap-2 px-5 py-2.5 bg-blue-700 text-white rounded-lg hover:bg-blue-800 text-sm font-semibold">
        <Upload size={16} /> Importar primeiro mês
      </button>
    </div>
  );
}

// ─────────────────────────────────────────────────────────────────────────────
function Kpi({ titulo, valor, sub, delta, icone }: {
  titulo: string; valor: string; sub?: string;
  delta?: { valor: number | null; fmt: (n: number) => string; inverso?: boolean } | null;
  icone: React.ReactNode;
}) {
  let deltaEl: React.ReactNode = null;
  if (delta && delta.valor !== null) {
    const v = Math.round(delta.valor * 100) / 100;
    const bom = delta.inverso ? v < 0 : v > 0;
    const Icon = v === 0 ? Minus : v > 0 ? ArrowUpRight : ArrowDownRight;
    deltaEl = (
      <span className={`inline-flex items-center gap-0.5 text-xs font-semibold ${v === 0 ? 'text-slate-500' : bom ? 'text-emerald-700' : 'text-red-700'}`}>
        <Icon size={14} />
        {v === 0 ? 'estável' : delta.fmt(Math.abs(v))}
        <span className="font-normal text-slate-400 ml-1">vs. mês ant.</span>
      </span>
    );
  }
  return (
    <div className="bg-white rounded-xl border border-slate-200 shadow-sm p-4">
      <div className="flex items-center justify-between">
        <span className="text-[11px] font-bold uppercase tracking-wide text-slate-500">{titulo}</span>
        <span className="text-slate-400">{icone}</span>
      </div>
      <div className="mt-2 text-2xl font-bold text-slate-900 tabular-nums">{valor}</div>
      {sub && <div className="text-xs text-slate-500 mt-0.5">{sub}</div>}
      {deltaEl && <div className="mt-2">{deltaEl}</div>}
    </div>
  );
}

function SeloSeveridade({ s }: { s: Alerta['severidade'] }) {
  return s === 'critico' ? (
    <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-red-50 text-red-700 border border-red-200 text-[10px] font-bold uppercase">
      <AlertOctagon size={11} /> Crítico
    </span>
  ) : (
    <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-amber-50 text-amber-800 border border-amber-200 text-[10px] font-bold uppercase">
      <AlertTriangle size={11} /> Atenção
    </span>
  );
}

function Variacao({ v }: { v: number | null }) {
  if (v === null) return <span className="text-slate-300">—</span>;
  if (Math.abs(v) < 0.005) return <span className="text-slate-400">0</span>;
  return (
    <span className={`font-semibold ${v > 0 ? 'text-emerald-700' : 'text-red-700'}`}>
      {v > 0 ? '+' : '−'}{num(Math.abs(v), 1)}
    </span>
  );
}

// ─────────────────────────────────────────────────────────────────────────────
function VisaoMes({ servico, ano, mes, todas, resumo, resumoAnt, alertas, onAbrirEscola }: {
  servico: Servico; ano: number; mes: number; todas: LinhaFiscalizacao[];
  resumo: ReturnType<typeof resumirMes>; resumoAnt: ReturnType<typeof resumirMes> | null;
  alertas: Alerta[]; onAbrirEscola: (c: string) => void;
}) {
  const [filtroSev, setFiltroSev] = useState<'todos' | 'critico' | 'atencao'>('todos');
  const criticos = alertas.filter((a) => a.severidade === 'critico').length;
  const texto = textoResumoExecutivo(servico, ano, mes, resumo, resumoAnt, alertas);
  const melhoras = maioresMelhoras(todas, ano, mes, 5);
  const visiveis = alertas.filter((a) => filtroSev === 'todos' || a.severidade === filtroSev);
  const d = (a: number | null, b: number | null | undefined) => (a === null || b === null || b === undefined ? null : a - b);

  return (
    <div className="space-y-6">
      {/* KPIs */}
      <div className="grid grid-cols-2 lg:grid-cols-5 gap-3">
        <Kpi
          titulo="Nota média" valor={num(resumo.notaMedia)} icone={<BarChart3 size={18} />}
          sub={`mediana ${num(resumo.notaMediana)} · mín. ${num(resumo.notaMin)}`}
          delta={resumoAnt ? { valor: d(resumo.notaMedia, resumoAnt.notaMedia), fmt: (n) => `${num(n)} pts` } : null}
        />
        <Kpi
          titulo="100% de liberação" valor={`${num(resumo.pctConformidade, 1)}%`} icone={<CheckCircle2 size={18} />}
          sub={`${resumo.escolas100} de ${resumo.escolas} escolas`}
          delta={resumoAnt ? { valor: d(resumo.pctConformidade, resumoAnt.pctConformidade), fmt: (n) => `${num(n, 1)} p.p.` } : null}
        />
        <Kpi
          titulo="Glosa no mês" valor={brl(resumo.totalGlosa)} icone={<ArrowDownRight size={18} />}
          sub={`${num(resumo.pctGlosa)}% do cronograma`}
          delta={resumoAnt ? { valor: d(resumo.totalGlosa, resumoAnt.totalGlosa), fmt: brl, inverso: true } : null}
        />
        <Kpi
          titulo="Valor liberado" valor={brl(resumo.totalPagar)} icone={<FileSpreadsheet size={18} />}
          sub={`de ${brl(resumo.totalCronograma)} previstos`}
        />
        <Kpi
          titulo="Escolas em alerta" valor={String(alertas.length)} icone={<AlertTriangle size={18} />}
          sub={`${criticos} crítica${criticos === 1 ? '' : 's'} · ${resumo.escolasComGlosa} com glosa`}
        />
      </div>

      {/* Resumo executivo */}
      <div className="bg-gradient-to-br from-slate-800 to-blue-900 text-white rounded-2xl p-5 shadow-sm">
        <div className="flex items-center justify-between gap-2 mb-2">
          <h2 className="text-xs font-bold uppercase tracking-wider text-blue-200">Resumo executivo · {nomePeriodo(ano, mes)}</h2>
          <button
            onClick={() => { navigator.clipboard.writeText(texto.join('\n\n')); toast.success('Resumo copiado'); }}
            className="flex items-center gap-1 text-xs text-blue-100 hover:text-white px-2 py-1 rounded-md hover:bg-white/10"
          >
            <Copy size={13} /> Copiar texto
          </button>
        </div>
        <div className="space-y-2 text-sm leading-relaxed text-slate-100">
          {texto.map((p, i) => <p key={i}>{p}</p>)}
        </div>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        {/* Alertas */}
        <div className="lg:col-span-2 bg-white rounded-xl border border-slate-200 shadow-sm">
          <div className="flex items-center justify-between flex-wrap gap-2 px-5 py-4 border-b border-slate-100">
            <div>
              <h3 className="font-bold text-slate-800 flex items-center gap-2">
                <AlertTriangle size={18} className="text-amber-600" /> Precisa da sua atenção
              </h3>
              <p className="text-xs text-slate-500">Ordenado pela gravidade · clique para ver o histórico da escola</p>
            </div>
            <div className="flex gap-1 bg-slate-100 p-0.5 rounded-lg text-xs">
              {([['todos', `Todos (${alertas.length})`], ['critico', `Críticos (${criticos})`], ['atencao', `Atenção (${alertas.length - criticos})`]] as const).map(([k, l]) => (
                <button key={k} onClick={() => setFiltroSev(k)} className={`px-2.5 py-1 rounded-md font-semibold ${filtroSev === k ? 'bg-white shadow-sm text-slate-900' : 'text-slate-500'}`}>{l}</button>
              ))}
            </div>
          </div>
          {visiveis.length === 0 ? (
            <div className="p-10 text-center text-sm text-slate-500">
              <CheckCircle2 className="mx-auto mb-2 text-emerald-600" size={32} />
              Nenhuma escola nesta situação no mês.
            </div>
          ) : (
            <ul className="divide-y divide-slate-100 max-h-[560px] overflow-y-auto">
              {visiveis.map((a) => (
                <li key={a.linha.codigo_escola}>
                  <button onClick={() => onAbrirEscola(a.linha.codigo_escola)} className="w-full text-left px-5 py-3 hover:bg-slate-50 flex items-start gap-3">
                    <div className="pt-0.5 shrink-0"><SeloSeveridade s={a.severidade} /></div>
                    <div className="flex-1 min-w-0">
                      <div className="font-semibold text-sm text-slate-800 truncate">{a.linha.escola_nome}</div>
                      <div className="flex flex-wrap gap-1 mt-1">
                        {a.motivos.map((m) => (
                          <span key={m} className="text-[11px] px-1.5 py-0.5 rounded bg-slate-100 text-slate-600">{m}</span>
                        ))}
                      </div>
                    </div>
                    <div className="text-right shrink-0">
                      <div className="text-lg font-bold tabular-nums text-slate-900">{num(a.linha.nota, 1)}</div>
                      <div className="text-[11px] text-slate-500 tabular-nums">
                        <Variacao v={a.variacaoNota} /> · glosa {brl(a.linha.diferenca ?? 0)}
                      </div>
                    </div>
                  </button>
                </li>
              ))}
            </ul>
          )}
          <p className="px-5 py-3 border-t border-slate-100 text-[11px] text-slate-400">
            Critérios: nota &lt; {LIMIARES.notaAtencao} (crítica &lt; {LIMIARES.notaCritica}) · liberação &lt; 100% (crítica ≤ {LIMIARES.liberacaoCritica}%) ·
            reincidência = {LIMIARES.mesesReincidencia}+ meses seguidos com glosa (crítica {LIMIARES.mesesReincidenciaCritica}+) · queda ≥ {LIMIARES.quedaNota} pts.
          </p>
        </div>

        {/* Distribuições */}
        <div className="space-y-6">
          <Distribuicao
            titulo="Faixa de liberação do pagamento"
            total={resumo.escolas}
            itens={FAIXAS_LIBERACAO.map((f) => ({ label: f.label, cor: f.cor, n: resumo.porFaixaLiberacao[f.key] }))}
          />
          <Distribuicao
            titulo="Distribuição das notas"
            total={resumo.escolas}
            itens={FAIXAS_NOTA.map((f) => ({ label: `Nota ${f.label}`, cor: f.cor, n: resumo.porFaixaNota[f.key] }))}
          />
          {melhoras.length > 0 && (
            <div className="bg-white rounded-xl border border-slate-200 shadow-sm p-5">
              <h3 className="font-bold text-slate-800 text-sm flex items-center gap-2 mb-3">
                <TrendingUp size={16} className="text-emerald-600" /> Maiores evoluções
              </h3>
              <ul className="space-y-2">
                {melhoras.map((m) => (
                  <li key={m.linha.codigo_escola}>
                    <button onClick={() => onAbrirEscola(m.linha.codigo_escola)} className="w-full flex items-center justify-between gap-2 text-left text-sm hover:bg-slate-50 rounded px-1 -mx-1">
                      <span className="truncate text-slate-700">{m.linha.escola_nome}</span>
                      <span className="shrink-0 text-emerald-700 font-semibold tabular-nums">+{num(m.variacao, 1)}</span>
                    </button>
                  </li>
                ))}
              </ul>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

function Distribuicao({ titulo, total, itens }: { titulo: string; total: number; itens: { label: string; cor: string; n: number }[] }) {
  const max = Math.max(1, ...itens.map((i) => i.n));
  return (
    <div className="bg-white rounded-xl border border-slate-200 shadow-sm p-5">
      <h3 className="font-bold text-slate-800 text-sm mb-3">{titulo}</h3>
      <div className="space-y-2.5">
        {itens.map((i) => (
          <div key={i.label} title={`${i.label}: ${i.n} escolas`}>
            <div className="flex justify-between text-xs mb-1">
              <span className="text-slate-600">{i.label}</span>
              <span className="font-semibold text-slate-800 tabular-nums">{i.n} <span className="text-slate-400 font-normal">({total ? Math.round((i.n / total) * 100) : 0}%)</span></span>
            </div>
            <div className="h-2 bg-slate-100 rounded-full overflow-hidden">
              <div className="h-full rounded-full transition-all" style={{ width: `${(i.n / max) * 100}%`, backgroundColor: i.cor }} />
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}

// ─────────────────────────────────────────────────────────────────────────────
function CartaoGrafico({ titulo, sub, children }: { titulo: string; sub?: string; children: React.ReactNode }) {
  return (
    <div className="bg-white rounded-xl border border-slate-200 shadow-sm p-5">
      <h3 className="font-bold text-slate-800 text-sm">{titulo}</h3>
      {sub && <p className="text-xs text-slate-500">{sub}</p>}
      <div className="h-56 mt-3">{children}</div>
    </div>
  );
}

const eixo = { fontSize: 11, fill: '#64748b' };

function Evolucao({ todas, serie, onAbrirEscola }: { todas: LinhaFiscalizacao[]; serie: ReturnType<typeof serieMensal>; onAbrirEscola: (c: string) => void }) {
  const dados = serie.map((p) => ({
    rotulo: p.rotulo,
    nota: p.resumo.notaMedia,
    glosa: p.resumo.totalGlosa,
    conformidade: p.resumo.pctConformidade,
    comGlosa: p.resumo.escolasComGlosa,
  }));
  const ultimos = serie.slice(-12);
  const [ordem, setOrdem] = useState<'nome' | 'pior'>('pior');

  const mapa = useMemo(() => {
    const porEscola = new Map<string, { nome: string; notas: Map<number, number | null> }>();
    for (const l of todas) {
      const k = periodoKey(l.ano, l.mes);
      if (!ultimos.some((p) => periodoKey(p.ano, p.mes) === k)) continue;
      if (!porEscola.has(l.codigo_escola)) porEscola.set(l.codigo_escola, { nome: l.escola_nome, notas: new Map() });
      porEscola.get(l.codigo_escola)!.notas.set(k, l.nota);
    }
    const ultimoK = ultimos.length ? periodoKey(ultimos[ultimos.length - 1].ano, ultimos[ultimos.length - 1].mes) : 0;
    const lista = [...porEscola.entries()].map(([codigo, v]) => {
      const vals = [...v.notas.values()].filter((n): n is number => n !== null);
      return { codigo, ...v, media: vals.length ? vals.reduce((s, n) => s + n, 0) / vals.length : 101, atual: v.notas.get(ultimoK) ?? 101 };
    });
    return lista.sort((a, b) => (ordem === 'nome' ? a.nome.localeCompare(b.nome, 'pt-BR') : a.atual - b.atual || a.media - b.media));
  }, [todas, ultimos, ordem]);

  if (serie.length < 2) {
    return (
      <div className="bg-white rounded-xl border border-slate-200 p-10 text-center text-sm text-slate-500">
        <TrendingUp className="mx-auto mb-2 text-slate-300" size={36} />
        A evolução aparece a partir do segundo mês importado. Hoje há {serie.length} mês na base.
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
        <CartaoGrafico titulo="Nota média da rede" sub="Média das notas das escolas fiscalizadas">
          <ResponsiveContainer>
            <LineChart data={dados} margin={{ top: 8, right: 12, left: -12, bottom: 0 }}>
              <CartesianGrid stroke="#f1f5f9" vertical={false} />
              <XAxis dataKey="rotulo" tick={eixo} axisLine={false} tickLine={false} />
              <YAxis domain={['dataMin - 3', 100]} tick={eixo} axisLine={false} tickLine={false} tickFormatter={(v) => num(v, 0)} />
              <Tooltip formatter={(v) => [num(Number(v)), 'Nota média']} />
              <Line type="monotone" dataKey="nota" stroke="#1d4ed8" strokeWidth={2} dot={{ r: 4, strokeWidth: 2, fill: '#fff' }} activeDot={{ r: 6 }} />
            </LineChart>
          </ResponsiveContainer>
        </CartaoGrafico>
        <CartaoGrafico titulo="Glosa total por mês (R$)" sub="Cronograma − valor liberado">
          <ResponsiveContainer>
            <BarChart data={dados} margin={{ top: 8, right: 12, left: 8, bottom: 0 }}>
              <CartesianGrid stroke="#f1f5f9" vertical={false} />
              <XAxis dataKey="rotulo" tick={eixo} axisLine={false} tickLine={false} />
              <YAxis tick={eixo} axisLine={false} tickLine={false} tickFormatter={(v) => `${Math.round(v / 1000)}k`} />
              <Tooltip formatter={(v) => [brl(Number(v)), 'Glosa']} cursor={{ fill: '#f8fafc' }} />
              <Bar dataKey="glosa" fill="#d97706" radius={[4, 4, 0, 0]} maxBarSize={36} />
            </BarChart>
          </ResponsiveContainer>
        </CartaoGrafico>
        <CartaoGrafico titulo="Escolas com 100% de liberação (%)" sub="Conformidade do contrato">
          <ResponsiveContainer>
            <LineChart data={dados} margin={{ top: 8, right: 12, left: -12, bottom: 0 }}>
              <CartesianGrid stroke="#f1f5f9" vertical={false} />
              <XAxis dataKey="rotulo" tick={eixo} axisLine={false} tickLine={false} />
              <YAxis domain={[0, 100]} tick={eixo} axisLine={false} tickLine={false} />
              <Tooltip formatter={(v) => [`${num(Number(v), 1)}%`, 'Com 100% de liberação']} />
              <Line type="monotone" dataKey="conformidade" stroke="#059669" strokeWidth={2} dot={{ r: 4, strokeWidth: 2, fill: '#fff' }} activeDot={{ r: 6 }} />
            </LineChart>
          </ResponsiveContainer>
        </CartaoGrafico>
        <CartaoGrafico titulo="Escolas com glosa" sub="Quantidade de escolas com liberação abaixo de 100%">
          <ResponsiveContainer>
            <BarChart data={dados} margin={{ top: 8, right: 12, left: -12, bottom: 0 }}>
              <CartesianGrid stroke="#f1f5f9" vertical={false} />
              <XAxis dataKey="rotulo" tick={eixo} axisLine={false} tickLine={false} />
              <YAxis allowDecimals={false} tick={eixo} axisLine={false} tickLine={false} />
              <Tooltip formatter={(v) => [String(v), 'Escolas com glosa']} cursor={{ fill: '#f8fafc' }} />
              <Bar dataKey="comGlosa" fill="#64748b" radius={[4, 4, 0, 0]} maxBarSize={36} />
            </BarChart>
          </ResponsiveContainer>
        </CartaoGrafico>
      </div>

      {/* Mapa de calor */}
      <div className="bg-white rounded-xl border border-slate-200 shadow-sm">
        <div className="flex items-center justify-between flex-wrap gap-2 px-5 py-4 border-b border-slate-100">
          <div>
            <h3 className="font-bold text-slate-800">Mapa de notas por escola</h3>
            <p className="text-xs text-slate-500">Últimos {ultimos.length} meses · cores pela faixa da nota</p>
          </div>
          <div className="flex items-center gap-3 flex-wrap">
            <div className="flex items-center gap-2 text-[11px] text-slate-500">
              {[['bg-emerald-100', '≥ 95'], ['bg-emerald-50', '90–95'], ['bg-amber-100', '80–90'], ['bg-orange-100', '70–80'], ['bg-red-100', '< 70']].map(([c, l]) => (
                <span key={l} className="flex items-center gap-1"><span className={`w-3 h-3 rounded-sm border border-slate-200 ${c}`} />{l}</span>
              ))}
            </div>
            <select value={ordem} onChange={(e) => setOrdem(e.target.value as any)} className="text-xs border border-slate-200 rounded-md px-2 py-1">
              <option value="pior">Piores primeiro</option>
              <option value="nome">Ordem alfabética</option>
            </select>
          </div>
        </div>
        <div className="overflow-auto max-h-[600px]">
          <table className="w-full text-xs">
            <thead className="sticky top-0 bg-white z-10">
              <tr className="text-slate-500">
                <th className="text-left font-semibold px-4 py-2 sticky left-0 bg-white">Escola</th>
                {ultimos.map((p) => <th key={p.rotulo} className="px-1 py-2 font-semibold text-center whitespace-nowrap">{p.rotulo}</th>)}
              </tr>
            </thead>
            <tbody>
              {mapa.map((e) => (
                <tr key={e.codigo} className="border-t border-slate-50 hover:bg-slate-50 cursor-pointer" onClick={() => onAbrirEscola(e.codigo)}>
                  <td className="px-4 py-1 sticky left-0 bg-white text-slate-700 max-w-[260px] truncate" title={e.nome}>{e.nome}</td>
                  {ultimos.map((p) => {
                    const n = e.notas.get(periodoKey(p.ano, p.mes)) ?? null;
                    return (
                      <td key={p.rotulo} className="px-0.5 py-0.5">
                        <div className={`rounded text-center py-1 tabular-nums font-medium ${fundoNota(n)}`} title={`${e.nome} · ${p.rotulo}: ${n === null ? 'sem dado' : num(n)}`}>
                          {n === null ? '·' : num(n, 0)}
                        </div>
                      </td>
                    );
                  })}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}

// ─────────────────────────────────────────────────────────────────────────────
function MiniTendencia({ valores }: { valores: (number | null)[] }) {
  const pts = valores.map((v, i) => ({ v, i })).filter((p): p is { v: number; i: number } => p.v !== null);
  if (pts.length < 2) return <span className="text-slate-300 text-xs">—</span>;
  const w = 64, h = 20;
  const min = Math.min(...pts.map((p) => p.v), 60);
  const max = 100;
  const x = (i: number) => (i / Math.max(1, valores.length - 1)) * (w - 4) + 2;
  const y = (v: number) => h - 2 - ((v - min) / Math.max(1, max - min)) * (h - 4);
  const d = pts.map((p, k) => `${k ? 'L' : 'M'}${x(p.i).toFixed(1)},${y(p.v).toFixed(1)}`).join(' ');
  const ult = pts[pts.length - 1];
  return (
    <svg width={w} height={h} aria-hidden>
      <path d={d} fill="none" stroke="#64748b" strokeWidth={1.5} />
      <circle cx={x(ult.i)} cy={y(ult.v)} r={2.5} fill={corNota(ult.v)} />
    </svg>
  );
}

type OrdemEscolas = 'nome' | 'nota' | 'glosa' | 'variacao';

function ListaEscolas({ servico, ano, mes, doMes, doMesAnterior, alertas, todas, onAbrirEscola }: {
  servico: Servico; ano: number; mes: number; doMes: LinhaFiscalizacao[]; doMesAnterior: LinhaFiscalizacao[]; alertas: Alerta[];
  todas: LinhaFiscalizacao[]; onAbrirEscola: (c: string) => void;
}) {
  const [busca, setBusca] = useState('');
  const [filtro, setFiltro] = useState<'todas' | 'alerta' | 'glosa'>('todas');
  const [ordem, setOrdem] = useState<OrdemEscolas>('nota');
  const anterior = useMemo(() => new Map(doMesAnterior.map((l) => [l.codigo_escola, l])), [doMesAnterior]);
  const alertaPor = useMemo(() => new Map(alertas.map((a) => [a.linha.codigo_escola, a])), [alertas]);
  const ultimosPeriodos = useMemo(() => {
    const ks = [...new Set(todas.map((l) => periodoKey(l.ano, l.mes)))].sort((a, b) => a - b);
    return ks.filter((k) => k <= periodoKey(ano, mes)).slice(-6);
  }, [todas, ano, mes]);
  const notasPor = useMemo(() => {
    const m = new Map<string, Map<number, number | null>>();
    for (const l of todas) {
      if (!m.has(l.codigo_escola)) m.set(l.codigo_escola, new Map());
      m.get(l.codigo_escola)!.set(periodoKey(l.ano, l.mes), l.nota);
    }
    return m;
  }, [todas]);

  const termo = busca.trim().toLowerCase();
  const linhas = doMes
    .filter((l) => !termo || l.escola_nome.toLowerCase().includes(termo) || l.codigo_escola.includes(termo))
    .filter((l) => filtro === 'todas' || (filtro === 'alerta' ? alertaPor.has(l.codigo_escola) : (l.diferenca ?? 0) > 0.005))
    .map((l) => {
      const a = anterior.get(l.codigo_escola);
      return { l, variacao: a?.nota != null && l.nota != null ? l.nota - a.nota : null };
    })
    .sort((a, b) => {
      if (ordem === 'nome') return a.l.escola_nome.localeCompare(b.l.escola_nome, 'pt-BR');
      if (ordem === 'glosa') return (b.l.diferenca ?? 0) - (a.l.diferenca ?? 0);
      if (ordem === 'variacao') return (a.variacao ?? 999) - (b.variacao ?? 999);
      return (a.l.nota ?? 999) - (b.l.nota ?? 999);
    });

  const exportar = () => {
    const ws = XLSX.utils.json_to_sheet(linhas.map(({ l, variacao }) => ({
      Escola: l.escola_nome, CIE: l.codigo_escola, Nota: l.nota, 'Variação nota': variacao,
      'Liberação (%)': l.percentual_liberacao, Cronograma: l.valor_cronograma, 'A pagar': l.valor_pagar, Glosa: l.diferenca,
      Alerta: alertaPor.get(l.codigo_escola)?.motivos.join('; ') ?? '',
    })));
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, 'Escolas');
    XLSX.writeFile(wb, `SEFISC_${rotuloServico(servico)}_${ano}-${String(mes).padStart(2, '0')}.xlsx`);
  };

  const th = (k: OrdemEscolas, rot: string, cls = '') => (
    <th className={`px-3 py-2.5 font-semibold cursor-pointer select-none hover:text-slate-800 ${cls} ${ordem === k ? 'text-blue-700' : ''}`} onClick={() => setOrdem(k)}>
      {rot}{ordem === k && ' ↓'}
    </th>
  );

  return (
    <div className="bg-white rounded-xl border border-slate-200 shadow-sm">
      <div className="flex flex-wrap items-center gap-3 px-5 py-4 border-b border-slate-100">
        <div className="relative flex-1 min-w-[220px]">
          <Search size={16} className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
          <input
            value={busca} onChange={(e) => setBusca(e.target.value)} placeholder="Buscar escola ou CIE…"
            className="w-full pl-9 pr-3 py-2 border border-slate-200 rounded-lg text-sm"
          />
        </div>
        <div className="flex gap-1 bg-slate-100 p-0.5 rounded-lg text-xs">
          {([['todas', `Todas (${doMes.length})`], ['alerta', `Com alerta (${alertas.length})`], ['glosa', 'Com glosa']] as const).map(([k, l]) => (
            <button key={k} onClick={() => setFiltro(k)} className={`px-2.5 py-1.5 rounded-md font-semibold ${filtro === k ? 'bg-white shadow-sm text-slate-900' : 'text-slate-500'}`}>{l}</button>
          ))}
        </div>
        <button onClick={exportar} className="flex items-center gap-1.5 px-3 py-2 text-xs font-semibold text-emerald-800 border border-emerald-200 bg-emerald-50 rounded-lg hover:bg-emerald-100">
          <FileSpreadsheet size={14} /> Exportar
        </button>
      </div>
      <div className="overflow-x-auto">
        <table className="w-full text-sm">
          <thead>
            <tr className="text-left text-xs text-slate-500 border-b border-slate-100">
              {th('nome', 'Escola')}
              {th('nota', 'Nota', 'text-right')}
              {th('variacao', 'Var.', 'text-right')}
              <th className="px-3 py-2.5 font-semibold">Tendência</th>
              <th className="px-3 py-2.5 font-semibold text-right">Liberação</th>
              <th className="px-3 py-2.5 font-semibold text-right">Cronograma</th>
              {th('glosa', 'Glosa', 'text-right')}
              <th className="px-3 py-2.5 font-semibold">Situação</th>
            </tr>
          </thead>
          <tbody>
            {linhas.map(({ l, variacao }) => {
              const a = alertaPor.get(l.codigo_escola);
              const notas = notasPor.get(l.codigo_escola);
              return (
                <tr key={l.codigo_escola} onClick={() => onAbrirEscola(l.codigo_escola)} className="border-t border-slate-50 hover:bg-slate-50 cursor-pointer">
                  <td className="px-3 py-2">
                    <div className="font-medium text-slate-800">{l.escola_nome}</div>
                    <div className="text-[11px] text-slate-400">CIE {l.codigo_escola}</div>
                  </td>
                  <td className="px-3 py-2 text-right tabular-nums font-bold text-slate-900">
                    <span className="inline-block w-2 h-2 rounded-full mr-1.5" style={{ backgroundColor: corNota(l.nota) }} />
                    {num(l.nota)}
                  </td>
                  <td className="px-3 py-2 text-right tabular-nums text-xs"><Variacao v={variacao} /></td>
                  <td className="px-3 py-2"><MiniTendencia valores={ultimosPeriodos.map((k) => notas?.get(k) ?? null)} /></td>
                  <td className="px-3 py-2 text-right tabular-nums">{num(l.percentual_liberacao, 0)}%</td>
                  <td className="px-3 py-2 text-right tabular-nums text-slate-600">{brl(l.valor_cronograma ?? 0)}</td>
                  <td className={`px-3 py-2 text-right tabular-nums ${(l.diferenca ?? 0) > 0 ? 'text-amber-800 font-semibold' : 'text-slate-400'}`}>{brl(l.diferenca ?? 0)}</td>
                  <td className="px-3 py-2">{a ? <SeloSeveridade s={a.severidade} /> : <span className="inline-flex items-center gap-1 text-[11px] text-emerald-700"><CheckCircle2 size={12} /> Regular</span>}</td>
                </tr>
              );
            })}
            {linhas.length === 0 && (
              <tr><td colSpan={8} className="text-center text-sm text-slate-400 py-10">Nenhuma escola encontrada.</td></tr>
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
}

// ─────────────────────────────────────────────────────────────────────────────
function FichaEscola({ codigo, todas, onFechar }: { codigo: string; todas: LinhaFiscalizacao[]; onFechar: () => void }) {
  const hist = historicoEscola(todas, codigo);
  const atual = hist[hist.length - 1];
  if (!atual) return null;
  const notas = hist.map((h) => h.nota).filter((n): n is number => n !== null);
  const media = notas.length ? notas.reduce((s, n) => s + n, 0) / notas.length : null;
  const glosaAcum = hist.reduce((s, h) => s + (h.diferenca ?? 0), 0);
  const mesesGlosa = hist.filter((h) => (h.diferenca ?? 0) > 0.005).length;
  const seguidos = mesesSeguidosComGlosa(hist, atual.ano, atual.mes);
  const dados = hist.map((h) => ({ rotulo: `${MESES[h.mes - 1].slice(0, 3).toLowerCase()}/${String(h.ano).slice(2)}`, nota: h.nota }));

  return (
    <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4" onClick={onFechar}>
      <div className="bg-white rounded-2xl shadow-xl w-full max-w-3xl max-h-[90vh] overflow-y-auto" onClick={(e) => e.stopPropagation()}>
        <div className="flex items-start justify-between gap-3 px-6 py-4 border-b border-slate-100 sticky top-0 bg-white">
          <div>
            <h2 className="text-lg font-bold text-slate-800">{atual.escola_nome}</h2>
            <p className="text-xs text-slate-500">CIE {atual.codigo_escola} · {atual.diretoria} · contrato {atual.contrato}</p>
          </div>
          <button onClick={onFechar} className="p-1.5 rounded-lg hover:bg-slate-100 text-slate-500" aria-label="Fechar"><X size={18} /></button>
        </div>
        <div className="p-6 space-y-5">
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
            {[
              ['Última nota', num(atual.nota), nomePeriodo(atual.ano, atual.mes)],
              ['Média histórica', num(media), `${hist.length} ${hist.length === 1 ? 'mês' : 'meses'}`],
              ['Meses com glosa', String(mesesGlosa), seguidos >= 2 ? `${seguidos} seguidos até o último mês` : 'no histórico'],
              ['Glosa acumulada', brl(glosaAcum), 'soma do histórico'],
            ].map(([t, v, s]) => (
              <div key={t} className="rounded-xl bg-slate-50 border border-slate-100 p-3">
                <div className="text-[10px] font-bold uppercase text-slate-500">{t}</div>
                <div className="text-xl font-bold text-slate-900 tabular-nums mt-1">{v}</div>
                <div className="text-[11px] text-slate-500">{s}</div>
              </div>
            ))}
          </div>
          {hist.length > 1 && (
            <div className="h-52">
              <ResponsiveContainer>
                <LineChart data={dados} margin={{ top: 8, right: 12, left: -16, bottom: 0 }}>
                  <CartesianGrid stroke="#f1f5f9" vertical={false} />
                  <XAxis dataKey="rotulo" tick={eixo} axisLine={false} tickLine={false} />
                  <YAxis domain={[(m: number) => Math.min(60, Math.floor(m - 5)), 100]} tick={eixo} axisLine={false} tickLine={false} />
                  <Tooltip formatter={(v) => [num(Number(v)), 'Nota']} />
                  <Line type="monotone" dataKey="nota" stroke="#1d4ed8" strokeWidth={2} dot={{ r: 4, strokeWidth: 2, fill: '#fff' }} activeDot={{ r: 6 }} />
                </LineChart>
              </ResponsiveContainer>
            </div>
          )}
          <table className="w-full text-sm">
            <thead>
              <tr className="text-left text-xs text-slate-500 border-b border-slate-100">
                <th className="py-2 font-semibold">Mês</th>
                <th className="py-2 font-semibold text-right">Nota</th>
                <th className="py-2 font-semibold text-right">Liberação</th>
                <th className="py-2 font-semibold text-right">Cronograma</th>
                <th className="py-2 font-semibold text-right">A pagar</th>
                <th className="py-2 font-semibold text-right">Glosa</th>
                <th className="py-2 font-semibold pl-3">Status</th>
              </tr>
            </thead>
            <tbody>
              {[...hist].reverse().map((h) => (
                <tr key={`${h.ano}-${h.mes}`} className="border-t border-slate-50">
                  <td className="py-2">{nomePeriodo(h.ano, h.mes)}</td>
                  <td className="py-2 text-right tabular-nums font-semibold">
                    <span className="inline-block w-2 h-2 rounded-full mr-1.5" style={{ backgroundColor: corNota(h.nota) }} />{num(h.nota)}
                  </td>
                  <td className="py-2 text-right tabular-nums">{num(h.percentual_liberacao, 0)}%</td>
                  <td className="py-2 text-right tabular-nums text-slate-600">{brl(h.valor_cronograma ?? 0)}</td>
                  <td className="py-2 text-right tabular-nums text-slate-600">{brl(h.valor_pagar ?? 0)}</td>
                  <td className={`py-2 text-right tabular-nums ${(h.diferenca ?? 0) > 0 ? 'text-amber-800 font-semibold' : 'text-slate-400'}`}>{brl(h.diferenca ?? 0)}</td>
                  <td className="py-2 pl-3 text-xs text-slate-500">{h.status}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}

// ─────────────────────────────────────────────────────────────────────────────
function ListaImportacoes({ importacoes, todas, onMudou }: { importacoes: Importacao[]; todas: LinhaFiscalizacao[]; onMudou: () => void }) {
  const contratoPor = useMemo(() => {
    const m = new Map<number, Set<string>>();
    for (const l of todas) {
      const k = periodoKey(l.ano, l.mes);
      if (!m.has(k)) m.set(k, new Set());
      if (l.contrato) m.get(k)!.add(l.contrato);
    }
    return m;
  }, [todas]);
  const [excluindo, setExcluindo] = useState<string | null>(null);
  const excluir = async (imp: Importacao) => {
    if (!window.confirm(`Excluir a importação de ${nomePeriodo(imp.ano, imp.mes)}? O mês deixa de aparecer no painel (a linha fica marcada como excluída na planilha).`)) return;
    setExcluindo(imp.id);
    try {
      await chamarPlanilha({ action: 'excluir', id: imp.id });
    } catch (e) {
      setExcluindo(null);
      return toast.error(`Erro ao excluir: ${msgErro(e)}`);
    }
    setExcluindo(null);
    toast.success('Importação excluída');
    onMudou();
  };
  return (
    <div className="bg-white rounded-xl border border-slate-200 shadow-sm overflow-hidden">
      <table className="w-full text-sm">
        <thead>
          <tr className="text-left text-xs text-slate-500 bg-slate-50">
            <th className="px-5 py-3 font-semibold">Mês de referência</th>
            <th className="px-5 py-3 font-semibold">Contrato</th>
            <th className="px-5 py-3 font-semibold text-right">Escolas</th>
            <th className="px-5 py-3 font-semibold">Origem</th>
            <th className="px-5 py-3 font-semibold">Importado em</th>
            <th className="px-5 py-3" />
          </tr>
        </thead>
        <tbody>
          {importacoes.map((i) => (
            <tr key={i.id} className="border-t border-slate-100">
              <td className="px-5 py-3 font-semibold text-slate-800">{nomePeriodo(i.ano, i.mes)}</td>
              <td className="px-5 py-3 text-slate-600">{[...(contratoPor.get(periodoKey(i.ano, i.mes)) ?? [])].join(', ') || '—'}</td>
              <td className="px-5 py-3 text-right tabular-nums">{i.total_escolas}</td>
              <td className="px-5 py-3">
                {i.fonte_url ? (
                  <a href={i.fonte_url} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 text-blue-700 hover:underline">
                    <ExternalLink size={13} /> Planilha do mês
                  </a>
                ) : (
                  <span className="text-slate-500 text-xs">{i.arquivo_nome ?? 'arquivo enviado'}</span>
                )}
              </td>
              <td className="px-5 py-3 text-slate-500 text-xs">{new Date(i.imported_at).toLocaleString('pt-BR', { dateStyle: 'short', timeStyle: 'short' })}</td>
              <td className="px-5 py-3 text-right">
                <button onClick={() => excluir(i)} disabled={excluindo === i.id} className="p-1.5 rounded-md text-slate-400 hover:text-red-600 hover:bg-red-50 disabled:opacity-50" title="Excluir importação">
                  {excluindo === i.id ? <Loader2 size={15} className="animate-spin" /> : <Trash2 size={15} />}
                </button>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

// ─────────────────────────────────────────────────────────────────────────────
function ModalImportar({ servico, importacoes, contratosConhecidos, carregandoServico, onTrocarServico, onFechar, onImportado }: {
  servico: Servico; importacoes: Importacao[]; contratosConhecidos: string[]; carregandoServico: boolean;
  onTrocarServico: (s: Servico) => void; onFechar: () => void; onImportado: (ano: number, mes: number) => void;
}) {
  const [contratoConfirmado, setContratoConfirmado] = useState(false);
  useEffect(() => { setContratoConfirmado(false); }, [servico]);
  const [modo, setModo] = useState<'link' | 'arquivo'>('link');
  const [link, setLink] = useState('');
  const [arquivoNome, setArquivoNome] = useState<string | null>(null);
  const [lendo, setLendo] = useState(false);
  const [salvando, setSalvando] = useState(false);
  const [leitura, setLeitura] = useState<ResultadoLeitura | null>(null);
  const [ano, setAno] = useState(new Date().getFullYear());
  const [mes, setMes] = useState(new Date().getMonth() + 1);

  const processar = (buf: ArrayBuffer) => {
    const wb = XLSX.read(buf, { type: 'array' });
    const ws = wb.Sheets[wb.SheetNames[0]];
    const matriz = XLSX.utils.sheet_to_json(ws, { header: 1, raw: true, defval: null }) as unknown[][];
    const r = lerPlanilha(matriz);
    setLeitura(r);
    if (r.periodo) { setAno(r.periodo.ano); setMes(r.periodo.mes); }
    if (!r.linhas.length) toast.error(r.erros[0] ?? 'Nenhuma escola encontrada na planilha.');
  };

  const buscarLink = async () => {
    if (!link.trim()) return;
    setLendo(true);
    setLeitura(null);
    try {
      const { data, error } = await supabase.functions.invoke('sefisc-baixar-planilha', { body: { url: link.trim() } });
      if (error) {
        const ctx = await (error as any).context?.json?.().catch(() => null);
        throw new Error(ctx?.error ?? error.message);
      }
      if (data?.error) throw new Error(data.error);
      const bin = atob(data.base64);
      const bytes = new Uint8Array(bin.length);
      for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
      processar(bytes.buffer);
    } catch (e) {
      toast.error(msgErro(e));
    } finally {
      setLendo(false);
    }
  };

  const lerArquivo = async (f: File | undefined) => {
    if (!f) return;
    setArquivoNome(f.name);
    setLendo(true);
    setLeitura(null);
    try { processar(await f.arrayBuffer()); } catch (e) { toast.error(`Arquivo inválido: ${msgErro(e)}`); } finally { setLendo(false); }
  };

  const jaExiste = importacoes.find((i) => i.ano === ano && i.mes === mes);

  const confirmar = async () => {
    if (!leitura?.linhas.length) return;
    if (bloqueado) return;
    if (jaExiste && !window.confirm(`${rotuloServico(servico)} — ${nomePeriodo(ano, mes)} já foi importado (${jaExiste.total_escolas} escolas). Substituir pelos dados desta planilha?`)) return;
    setSalvando(true);
    try {
      // Vincula ao cadastro de escolas pelo código CIE, quando houver.
      const { data: escolas } = await supabase.from('schools').select('id, cie_code');
      const porCie = new Map((escolas ?? []).filter((e: any) => e.cie_code).map((e: any) => [normalizarCodigo(e.cie_code), e.id as string]));
      const linhas = leitura.linhas.map((l) => ({ ...l, ano, mes, escola_id: porCie.get(l.codigo_escola) ?? null }));
      await chamarPlanilha({
        action: 'importar', servico, ano, mes,
        fonte_url: modo === 'link' ? link.trim() : '',
        arquivo_nome: modo === 'arquivo' ? arquivoNome : '',
        linhas: linhas.map((l) => ({ ...l, escola_id: l.escola_id ?? '' })),
      });
      toast.success(`${nomePeriodo(ano, mes)} importado: ${linhas.length} escolas`);
      onImportado(ano, mes);
    } catch (e) {
      toast.error(`Erro ao importar: ${msgErro(e)}`);
    } finally {
      setSalvando(false);
    }
  };

  const previa = leitura ? resumirMes(leitura.linhas) : null;
  const contratosArquivo = leitura ? [...new Set(leitura.linhas.map((l) => l.contrato).filter(Boolean))] : [];
  const contratoDivergente = !carregandoServico && contratosConhecidos.length > 0 &&
    contratosArquivo.some((c) => !contratosConhecidos.includes(c));
  const bloqueado = carregandoServico || (contratoDivergente && !contratoConfirmado);
  const periodoDivergente = leitura?.periodo && (leitura.periodo.ano !== ano || leitura.periodo.mes !== mes);

  return (
    <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4" onClick={onFechar}>
      <div className="bg-white rounded-2xl shadow-xl w-full max-w-2xl max-h-[90vh] overflow-y-auto" onClick={(e) => e.stopPropagation()}>
        <div className="flex items-center justify-between px-6 py-4 border-b border-slate-100">
          <h2 className="text-lg font-bold text-slate-800 flex items-center gap-2"><Upload size={18} className="text-blue-700" /> Importar relatório mensal — {rotuloServico(servico)}</h2>
          <button onClick={onFechar} className="p-1.5 rounded-lg hover:bg-slate-100 text-slate-500" aria-label="Fechar"><X size={18} /></button>
        </div>
        <div className="p-6 space-y-5">
          <div>
            <label className="text-xs font-semibold text-slate-600">Contrato de destino</label>
            <div className="flex gap-2 mt-1">
              {SERVICOS.map((s) => (
                <button
                  key={s.key}
                  onClick={() => onTrocarServico(s.key)}
                  className={`flex-1 py-2.5 rounded-lg border-2 text-sm font-bold transition-all ${servico === s.key ? 'border-blue-700 bg-blue-50 text-blue-800' : 'border-slate-200 text-slate-500 hover:border-slate-300'}`}
                >
                  {s.label}
                </button>
              ))}
            </div>
          </div>
          <div className="flex gap-1 bg-slate-100 p-1 rounded-xl text-sm">
            {([['link', 'Link do Google Drive', Link2], ['arquivo', 'Enviar arquivo .xlsx', FileSpreadsheet]] as const).map(([k, l, Icon]) => (
              <button key={k} onClick={() => { setModo(k); setLeitura(null); }} className={`flex-1 flex items-center justify-center gap-2 py-2 rounded-lg font-semibold ${modo === k ? 'bg-white shadow-sm text-slate-900' : 'text-slate-500'}`}>
                <Icon size={15} /> {l}
              </button>
            ))}
          </div>

          {modo === 'link' ? (
            <div>
              <label className="text-xs font-semibold text-slate-600">Link de compartilhamento da planilha do mês</label>
              <div className="flex gap-2 mt-1">
                <input
                  value={link} onChange={(e) => setLink(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && buscarLink()}
                  placeholder="https://docs.google.com/spreadsheets/d/…"
                  className="flex-1 px-3 py-2 border border-slate-200 rounded-lg text-sm"
                />
                <button onClick={buscarLink} disabled={lendo || !link.trim()} className="flex items-center gap-2 px-4 py-2 bg-slate-800 text-white rounded-lg text-sm font-semibold disabled:opacity-50">
                  {lendo ? <Loader2 size={15} className="animate-spin" /> : <Search size={15} />} Ler planilha
                </button>
              </div>
              <p className="text-[11px] text-slate-500 mt-1">O arquivo precisa estar compartilhado como "Qualquer pessoa com o link".</p>
            </div>
          ) : (
            <label className="flex flex-col items-center justify-center gap-2 border-2 border-dashed border-slate-300 rounded-xl py-8 cursor-pointer hover:border-blue-400 hover:bg-blue-50/40">
              {lendo ? <Loader2 className="animate-spin text-blue-700" /> : <FileSpreadsheet className="text-blue-700" size={28} />}
              <span className="text-sm font-semibold text-slate-700">{arquivoNome ?? 'Clique para escolher o arquivo .xlsx'}</span>
              <input type="file" accept=".xlsx,.xls,.csv" className="hidden" onChange={(e) => lerArquivo(e.target.files?.[0])} />
            </label>
          )}

          {leitura && leitura.linhas.length > 0 && previa && (
            <div className="space-y-4">
              <div className="flex flex-wrap items-end gap-3">
                <div>
                  <label className="text-xs font-semibold text-slate-600">Mês de referência</label>
                  <div className="flex gap-2 mt-1">
                    <select value={mes} onChange={(e) => setMes(Number(e.target.value))} className="px-3 py-2 border border-slate-200 rounded-lg text-sm">
                      {MESES.map((m, i) => <option key={m} value={i + 1}>{m}</option>)}
                    </select>
                    <input type="number" value={ano} onChange={(e) => setAno(Number(e.target.value))} className="w-24 px-3 py-2 border border-slate-200 rounded-lg text-sm" />
                  </div>
                </div>
                <p className="text-xs text-slate-500 pb-2">
                  Período na planilha: <strong>{leitura.periodosEncontrados.join(', ') || 'não informado'}</strong>
                </p>
              </div>
              {contratoDivergente && (
                <div className="text-xs text-red-900 bg-red-50 border border-red-300 rounded-lg p-3 space-y-2">
                  <div className="flex items-start gap-2 font-semibold">
                    <AlertOctagon size={15} className="shrink-0 mt-0.5" />
                    <span>
                      Este arquivo é do contrato {contratosArquivo.join(', ')}, mas os dados de {rotuloServico(servico)} já importados são do
                      contrato {contratosConhecidos.join(', ')}. Confira se escolheu o contrato de destino certo acima.
                    </span>
                  </div>
                  <label className="flex items-center gap-2 pl-6 cursor-pointer">
                    <input type="checkbox" checked={contratoConfirmado} onChange={(e) => setContratoConfirmado(e.target.checked)} />
                    O contrato de {rotuloServico(servico)} mudou — importar mesmo assim.
                  </label>
                </div>
              )}
              {periodoDivergente && (
                <div className="flex items-start gap-2 text-xs text-amber-900 bg-amber-50 border border-amber-200 rounded-lg p-3">
                  <AlertTriangle size={15} className="shrink-0 mt-0.5" /> O mês escolhido é diferente do mês informado na planilha. Confira antes de importar.
                </div>
              )}
              {jaExiste && (
                <div className="flex items-start gap-2 text-xs text-amber-900 bg-amber-50 border border-amber-200 rounded-lg p-3">
                  <AlertTriangle size={15} className="shrink-0 mt-0.5" /> {rotuloServico(servico)} — {nomePeriodo(ano, mes)} já foi importado. Ao confirmar, os dados desse mês de {rotuloServico(servico)} serão substituídos.
                </div>
              )}
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                {[
                  ['Escolas', String(previa.escolas)],
                  ['Nota média', num(previa.notaMedia)],
                  ['Glosa', brl(previa.totalGlosa)],
                  ['Com glosa', String(previa.escolasComGlosa)],
                ].map(([t, v]) => (
                  <div key={t} className="rounded-lg bg-slate-50 border border-slate-100 p-2.5">
                    <div className="text-[10px] font-bold uppercase text-slate-500">{t}</div>
                    <div className="font-bold text-slate-900 tabular-nums">{v}</div>
                  </div>
                ))}
              </div>
              {leitura.erros.length > 0 && (
                <details className="text-xs text-slate-600">
                  <summary className="cursor-pointer font-semibold text-amber-800">{leitura.erros.length} aviso(s) na leitura</summary>
                  <ul className="mt-1 list-disc pl-5 space-y-0.5">{leitura.erros.slice(0, 20).map((e) => <li key={e}>{e}</li>)}</ul>
                </details>
              )}
              <div className="max-h-48 overflow-auto border border-slate-100 rounded-lg">
                <table className="w-full text-xs">
                  <thead className="bg-slate-50 sticky top-0">
                    <tr className="text-left text-slate-500">
                      <th className="px-2 py-1.5">Escola</th><th className="px-2 py-1.5 text-right">Nota</th>
                      <th className="px-2 py-1.5 text-right">Lib.</th><th className="px-2 py-1.5 text-right">Glosa</th>
                    </tr>
                  </thead>
                  <tbody>
                    {leitura.linhas.map((l) => (
                      <tr key={l.codigo_escola} className="border-t border-slate-50">
                        <td className="px-2 py-1">{l.escola_nome}</td>
                        <td className="px-2 py-1 text-right tabular-nums">{num(l.nota)}</td>
                        <td className="px-2 py-1 text-right tabular-nums">{num(l.percentual_liberacao, 0)}%</td>
                        <td className="px-2 py-1 text-right tabular-nums">{brl(l.diferenca ?? 0)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </div>
        <div className="flex justify-end gap-2 px-6 py-4 border-t border-slate-100 bg-slate-50 rounded-b-2xl">
          <button onClick={onFechar} className="px-4 py-2 text-sm text-slate-600 rounded-lg hover:bg-slate-100">Cancelar</button>
          <button
            onClick={confirmar} disabled={!leitura?.linhas.length || salvando || bloqueado}
            className="flex items-center gap-2 px-5 py-2 bg-blue-700 text-white rounded-lg text-sm font-semibold hover:bg-blue-800 disabled:opacity-50"
          >
            {salvando ? <Loader2 size={15} className="animate-spin" /> : <CheckCircle2 size={15} />}
            {carregandoServico ? 'Carregando…' : `${jaExiste ? 'Substituir mês' : 'Importar'} em ${rotuloServico(servico)}`}
          </button>
        </div>
      </div>
    </div>
  );
}
