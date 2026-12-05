// SEFISC — Cruzamento: junta, por escola, o resultado de todos os contratos
// fiscalizados (Limpeza, Merenda…). Mostra quem tem problema em mais de um
// contrato, a relação entre as notas e a evolução lado a lado.
import { useCallback, useEffect, useMemo, useState } from 'react';
import * as XLSX from 'xlsx';
import toast from 'react-hot-toast';
import {
  AlertOctagon, AlertTriangle, CheckCircle2, FileSpreadsheet, Layers, Loader2, RefreshCw, Search, X,
} from 'lucide-react';
import {
  Bar, BarChart, CartesianGrid, Legend, Line, LineChart, ResponsiveContainer, Tooltip, XAxis, YAxis,
} from 'recharts';
import {
  SERVICOS, brl, cruzarContratos, nomePeriodo, nomePeriodoCurto, num, periodoKey, resumirMes,
  type EscolaCruzada, type LinhaFiscalizacao, type Servico,
} from '../lib/sefisc';
import { listarServico } from '../lib/sefiscApi';
import { CartaoGrafico, Kpi, SeloSeveridade } from '../components/SefiscUi';

const eixo = { fontSize: 11, fill: '#64748b' };

type PorServico = Partial<Record<Servico, LinhaFiscalizacao[]>>;

const msgErro = (e: unknown) => (e instanceof Error ? e.message : String(e));

export default function SefiscCruzamento() {
  const [porServico, setPorServico] = useState<PorServico>({});
  const [carregando, setCarregando] = useState(true);
  const [periodoSel, setPeriodoSel] = useState<number | null>(null);
  const [escolaAberta, setEscolaAberta] = useState<string | null>(null);

  const carregar = useCallback(async () => {
    setCarregando(true);
    try {
      const res = await Promise.all(SERVICOS.map((s) => listarServico(s.key)));
      const mapa: PorServico = {};
      SERVICOS.forEach((s, i) => { mapa[s.key] = res[i].linhas; });
      setPorServico(mapa);
      // Mês padrão: o mais recente com dados em mais de um contrato.
      const cont = new Map<number, number>();
      for (const linhas of Object.values(mapa)) {
        for (const k of new Set(linhas!.map((l) => periodoKey(l.ano, l.mes)))) cont.set(k, (cont.get(k) ?? 0) + 1);
      }
      const ks = [...cont.keys()].sort((a, b) => b - a);
      setPeriodoSel((atual) => (atual && ks.includes(atual) ? atual : ks.find((k) => cont.get(k)! > 1) ?? ks[0] ?? null));
    } catch (e) {
      toast.error(`Erro ao carregar dados: ${msgErro(e)}`);
    } finally {
      setCarregando(false);
    }
  }, []);
  useEffect(() => { carregar(); }, [carregar]);

  const periodos = useMemo(() => {
    const ks = new Set<number>();
    for (const linhas of Object.values(porServico)) for (const l of linhas!) ks.add(periodoKey(l.ano, l.mes));
    return [...ks].sort((a, b) => b - a);
  }, [porServico]);

  const ano = periodoSel ? Math.floor(periodoSel / 100) : 0;
  const mes = periodoSel ? periodoSel % 100 : 0;
  const cruzadas = useMemo(() => (periodoSel ? cruzarContratos(porServico, ano, mes) : []), [porServico, ano, mes, periodoSel]);
  const servicosNoMes = SERVICOS.filter((s) => (porServico[s.key] ?? []).some((l) => l.ano === ano && l.mes === mes));

  if (carregando && periodos.length === 0) {
    return <div className="flex items-center justify-center py-24 text-slate-400"><Loader2 className="animate-spin mr-2" /> Carregando contratos…</div>;
  }
  if (periodos.length === 0) {
    return (
      <div className="bg-white rounded-2xl border border-dashed border-slate-300 p-10 text-center text-sm text-slate-500">
        <Layers size={40} className="mx-auto text-slate-300 mb-2" />
        Nenhum relatório importado ainda. Importe os meses de cada contrato para cruzar os dados.
      </div>
    );
  }

  const problemaMultiplo = cruzadas.filter((e) => e.contratosComAlerta > 1);
  const semAlerta = cruzadas.filter((e) => e.contratosComAlerta === 0).length;
  const glosaPorServico = servicosNoMes.map((s) => ({
    ...s,
    resumo: resumirMes((porServico[s.key] ?? []).filter((l) => l.ano === ano && l.mes === mes)),
  }));
  const glosaTotal = glosaPorServico.reduce((t, s) => t + s.resumo.totalGlosa, 0);

  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between flex-wrap gap-3">
        <p className="text-sm text-slate-600">
          Cruzamento dos contratos em <strong>{nomePeriodo(ano, mes)}</strong>:{' '}
          {servicosNoMes.length ? servicosNoMes.map((s) => s.label).join(' + ') : 'nenhum contrato com dados'}
          {servicosNoMes.length < SERVICOS.length && (
            <span className="text-amber-700"> · sem dados de {SERVICOS.filter((s) => !servicosNoMes.includes(s)).map((s) => s.label).join(', ')} neste mês</span>
          )}
        </p>
        <div className="flex gap-2">
          <select
            value={periodoSel ?? ''} onChange={(e) => setPeriodoSel(Number(e.target.value))}
            className="px-3 py-2 border border-slate-200 rounded-lg text-sm font-semibold text-slate-700 bg-white" aria-label="Mês de referência"
          >
            {periodos.map((k) => <option key={k} value={k}>{nomePeriodo(Math.floor(k / 100), k % 100)}</option>)}
          </select>
          <button onClick={carregar} className="flex items-center gap-2 px-3 py-2 text-slate-600 border border-slate-200 rounded-lg hover:bg-slate-50 text-sm">
            <RefreshCw size={16} className={carregando ? 'animate-spin' : ''} /> Atualizar
          </button>
        </div>
      </div>

      {/* KPIs */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <Kpi
          titulo="Problema em 2+ contratos" valor={String(problemaMultiplo.length)} icone={<AlertOctagon size={18} />}
          sub={`${problemaMultiplo.filter((e) => e.contratosCriticos > 0).length} com situação crítica`}
        />
        <Kpi
          titulo="Escolas sem alerta" valor={String(semAlerta)} icone={<CheckCircle2 size={18} />}
          sub={`${cruzadas.length ? Math.round((semAlerta / cruzadas.length) * 100) : 0}% de ${cruzadas.length} escolas`}
        />
        <Kpi
          titulo="Glosa total do mês" valor={brl(glosaTotal)} icone={<Layers size={18} />}
          sub={glosaPorServico.map((s) => `${s.label} ${brl(s.resumo.totalGlosa)}`).join(' · ')}
        />
        <div className="bg-white rounded-xl border border-slate-200 shadow-sm p-4">
          <span className="text-[11px] font-bold uppercase tracking-wide text-slate-500">Nota média por contrato</span>
          <div className="mt-2 space-y-1.5">
            {glosaPorServico.map((s) => (
              <div key={s.key} className="flex items-center justify-between text-sm">
                <span className="flex items-center gap-2 text-slate-600"><span className="w-2.5 h-2.5 rounded-full" style={{ backgroundColor: s.cor }} />{s.label}</span>
                <span className="font-bold tabular-nums text-slate-900">{num(s.resumo.notaMedia)}</span>
              </div>
            ))}
          </div>
        </div>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <ProblemaMultiplo escolas={problemaMultiplo} onAbrir={setEscolaAberta} />
        {servicosNoMes.length >= 2 ? (
          <QuadroCruzado escolas={cruzadas} a={servicosNoMes[0].key} b={servicosNoMes[1].key} onAbrir={setEscolaAberta} />
        ) : (
          <div className="bg-white rounded-xl border border-slate-200 p-8 text-center text-sm text-slate-500 flex flex-col items-center justify-center">
            <Layers size={32} className="text-slate-300 mb-2" />
            O quadro de cruzamento aparece quando o mês tiver dados de pelo menos dois contratos.
          </div>
        )}
      </div>

      <EvolucaoContratos porServico={porServico} />
      <Matriz escolas={cruzadas} servicos={servicosNoMes.map((s) => s.key)} ano={ano} mes={mes} onAbrir={setEscolaAberta} />

      {escolaAberta && <FichaIntegrada codigo={escolaAberta} porServico={porServico} onFechar={() => setEscolaAberta(null)} />}
    </div>
  );
}

// ─────────────────────────────────────────────────────────────────────────────
const rotulo = (s: Servico) => SERVICOS.find((x) => x.key === s)!.label;

function ChipContrato({ servico, r }: { servico: Servico; r: EscolaCruzada['porServico'][Servico] }) {
  if (!r) return null;
  const sev = r.alerta?.severidade;
  const Icon = sev === 'critico' ? AlertOctagon : sev === 'atencao' ? AlertTriangle : CheckCircle2;
  const cls = sev === 'critico' ? 'bg-red-50 border-red-200 text-red-800' : sev === 'atencao' ? 'bg-amber-50 border-amber-200 text-amber-900' : 'bg-emerald-50 border-emerald-200 text-emerald-800';
  return (
    <span className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-md border text-[11px] font-semibold ${cls}`} title={r.alerta?.motivos.join('; ') ?? 'Sem alerta'}>
      <Icon size={11} /> {rotulo(servico)} {num(r.linha.nota, 1)}
    </span>
  );
}

function ProblemaMultiplo({ escolas, onAbrir }: { escolas: EscolaCruzada[]; onAbrir: (c: string) => void }) {
  return (
    <div className="bg-white rounded-xl border border-slate-200 shadow-sm">
      <div className="px-5 py-4 border-b border-slate-100">
        <h3 className="font-bold text-slate-800 flex items-center gap-2"><AlertOctagon size={18} className="text-red-600" /> Problema em mais de um contrato</h3>
        <p className="text-xs text-slate-500">Escolas em alerta em todos os contratos em que aparecem — prioridade de visita</p>
      </div>
      {escolas.length === 0 ? (
        <div className="p-10 text-center text-sm text-slate-500">
          <CheckCircle2 className="mx-auto mb-2 text-emerald-600" size={32} />
          Nenhuma escola com problema em mais de um contrato neste mês.
        </div>
      ) : (
        <ul className="divide-y divide-slate-100 max-h-[400px] overflow-y-auto">
          {escolas.map((e) => (
            <li key={e.codigo}>
              <button onClick={() => onAbrir(e.codigo)} className="w-full text-left px-5 py-3 hover:bg-slate-50 flex items-center gap-3">
                <div className="flex-1 min-w-0">
                  <div className="font-semibold text-sm text-slate-800 truncate">{e.nome}</div>
                  <div className="flex flex-wrap gap-1 mt-1">
                    {(Object.keys(e.porServico) as Servico[]).map((s) => <ChipContrato key={s} servico={s} r={e.porServico[s]} />)}
                  </div>
                </div>
                <div className="text-right shrink-0">
                  <div className="text-[10px] uppercase font-bold text-slate-400">Glosa total</div>
                  <div className="font-bold tabular-nums text-slate-900">{brl(e.glosaTotal)}</div>
                </div>
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

type Quadrante = 'ambos' | 'soA' | 'soB' | 'nenhum';

const TONS = {
  red: { ativo: 'bg-red-50 border-red-400 ring-2 ring-red-200', normal: 'bg-red-50/60 border-red-200 hover:border-red-300', icone: 'text-red-600' },
  amber: { ativo: 'bg-amber-50 border-amber-400 ring-2 ring-amber-200', normal: 'bg-amber-50/60 border-amber-200 hover:border-amber-300', icone: 'text-amber-600' },
  emerald: { ativo: 'bg-emerald-50 border-emerald-400 ring-2 ring-emerald-200', normal: 'bg-emerald-50/60 border-emerald-200 hover:border-emerald-300', icone: 'text-emerald-600' },
};

function CelulaQuadro({ titulo, n, total, ativo, tom, Icon, onClick }: {
  titulo: string; n: number; total: number; ativo: boolean; tom: keyof typeof TONS; Icon: typeof AlertOctagon; onClick: () => void;
}) {
  const t = TONS[tom];
  return (
    <button onClick={onClick} aria-pressed={ativo} className={`rounded-xl border p-4 text-left transition-all ${ativo ? t.ativo : t.normal}`}>
      <div className="flex items-center gap-1.5 text-xs font-semibold text-slate-700"><Icon size={14} className={t.icone} />{titulo}</div>
      <div className="mt-1 flex items-baseline gap-2">
        <span className="text-3xl font-bold tabular-nums text-slate-900">{n}</span>
        <span className="text-xs text-slate-500">{Math.round((n / total) * 100)}% das escolas</span>
      </div>
    </button>
  );
}

/**
 * Quadro 2×2: quantas escolas estão em alerta em cada contrato, em um só ou
 * em nenhum. Só entram escolas com dado nos dois contratos no mês.
 * Clicar num quadrante lista as escolas dele.
 */
function QuadroCruzado({ escolas, a, b, onAbrir }: { escolas: EscolaCruzada[]; a: Servico; b: Servico; onAbrir: (c: string) => void }) {
  const [sel, setSel] = useState<Quadrante>('ambos');
  const comAmbos = escolas.filter((e) => e.porServico[a] && e.porServico[b]);
  const grupo = (q: Quadrante) => comAmbos.filter((e) => {
    const al = !!e.porServico[a]!.alerta;
    const bl = !!e.porServico[b]!.alerta;
    return q === 'ambos' ? al && bl : q === 'soA' ? al && !bl : q === 'soB' ? !al && bl : !al && !bl;
  });
  const grupos: Record<Quadrante, EscolaCruzada[]> = { ambos: grupo('ambos'), soA: grupo('soA'), soB: grupo('soB'), nenhum: grupo('nenhum') };
  const total = comAmbos.length || 1;
  const fora = escolas.length - comAmbos.length;

  const lista = [...grupos[sel]].sort((x, y) => (x.notaMedia ?? 999) - (y.notaMedia ?? 999));
  return (
    <div className="bg-white rounded-xl border border-slate-200 shadow-sm p-5 flex flex-col">
      <h3 className="font-bold text-slate-800 text-sm">{rotulo(a)} × {rotulo(b)}: onde estão os alertas</h3>
      <p className="text-xs text-slate-500">
        {comAmbos.length} escolas fiscalizadas nos dois contratos{fora > 0 ? ` (${fora} só em um deles)` : ''} · clique num quadro para ver as escolas
      </p>
      <div className="grid grid-cols-[auto_1fr_1fr] gap-2 mt-4 items-stretch">
        <div />
        <div className="text-center text-[11px] font-bold uppercase tracking-wide text-slate-500">{rotulo(a)} sem alerta</div>
        <div className="text-center text-[11px] font-bold uppercase tracking-wide text-slate-500">{rotulo(a)} com alerta</div>
        <div className="flex items-center text-[11px] font-bold uppercase tracking-wide text-slate-500 [writing-mode:vertical-rl] rotate-180 justify-center">{rotulo(b)} com alerta</div>
        <CelulaQuadro titulo={`Só ${rotulo(b)}`} n={grupos.soB.length} total={total} ativo={sel === 'soB'} tom="amber" Icon={AlertTriangle} onClick={() => setSel('soB')} />
        <CelulaQuadro titulo="Nos dois contratos" n={grupos.ambos.length} total={total} ativo={sel === 'ambos'} tom="red" Icon={AlertOctagon} onClick={() => setSel('ambos')} />
        <div className="flex items-center text-[11px] font-bold uppercase tracking-wide text-slate-500 [writing-mode:vertical-rl] rotate-180 justify-center">{rotulo(b)} sem alerta</div>
        <CelulaQuadro titulo="Regular nos dois" n={grupos.nenhum.length} total={total} ativo={sel === 'nenhum'} tom="emerald" Icon={CheckCircle2} onClick={() => setSel('nenhum')} />
        <CelulaQuadro titulo={`Só ${rotulo(a)}`} n={grupos.soA.length} total={total} ativo={sel === 'soA'} tom="amber" Icon={AlertTriangle} onClick={() => setSel('soA')} />
      </div>
      <div className="mt-4 border-t border-slate-100 pt-3 min-h-0">
        <div className="flex justify-between text-[11px] font-bold uppercase text-slate-400 px-1 mb-1">
          <span>Escola</span><span>{rotulo(a)} · {rotulo(b)}</span>
        </div>
        {lista.length === 0 ? (
          <p className="text-sm text-slate-400 text-center py-4">Nenhuma escola neste quadro.</p>
        ) : (
          <ul className="max-h-48 overflow-y-auto divide-y divide-slate-50">
            {lista.map((e) => (
              <li key={e.codigo}>
                <button onClick={() => onAbrir(e.codigo)} className="w-full flex items-center justify-between gap-2 px-1 py-1.5 text-sm text-left hover:bg-slate-50 rounded">
                  <span className="truncate text-slate-700">{e.nome}</span>
                  <span className="shrink-0 tabular-nums text-slate-600">
                    <strong className="text-slate-900">{num(e.porServico[a]!.linha.nota, 1)}</strong>
                    {' · '}
                    <strong className="text-slate-900">{num(e.porServico[b]!.linha.nota, 1)}</strong>
                  </span>
                </button>
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  );
}

function EvolucaoContratos({ porServico }: { porServico: PorServico }) {
  const dados = useMemo(() => {
    const ks = new Set<number>();
    for (const ls of Object.values(porServico)) for (const l of ls!) ks.add(periodoKey(l.ano, l.mes));
    return [...ks].sort((a, b) => a - b).slice(-12).map((k) => {
      const ano = Math.floor(k / 100);
      const mes = k % 100;
      const linha: Record<string, string | number | null> = { rotulo: nomePeriodoCurto(ano, mes) };
      for (const s of SERVICOS) {
        const doMes = (porServico[s.key] ?? []).filter((l) => l.ano === ano && l.mes === mes);
        if (!doMes.length) continue;
        const r = resumirMes(doMes);
        linha[`nota_${s.key}`] = r.notaMedia;
        linha[`glosa_${s.key}`] = r.totalGlosa;
      }
      return linha;
    });
  }, [porServico]);

  if (dados.length < 2) return null;
  return (
    <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
      <CartaoGrafico titulo="Nota média por contrato" sub="Evolução mês a mês">
        <ResponsiveContainer>
          <LineChart data={dados} margin={{ top: 8, right: 12, left: -12, bottom: 0 }}>
            <CartesianGrid stroke="#f1f5f9" vertical={false} />
            <XAxis dataKey="rotulo" tick={eixo} axisLine={false} tickLine={false} />
            <YAxis domain={['dataMin - 3', 100]} tick={eixo} axisLine={false} tickLine={false} tickFormatter={(v) => num(v, 0)} />
            <Tooltip formatter={(v, n) => [num(Number(v)), String(n)]} />
            <Legend iconType="circle" wrapperStyle={{ fontSize: 11 }} />
            {SERVICOS.map((s) => (
              <Line key={s.key} name={s.label} type="monotone" dataKey={`nota_${s.key}`} stroke={s.cor} strokeWidth={2}
                dot={{ r: 4, strokeWidth: 2, fill: '#fff' }} activeDot={{ r: 6 }} connectNulls />
            ))}
          </LineChart>
        </ResponsiveContainer>
      </CartaoGrafico>
      <CartaoGrafico titulo="Glosa por contrato (R$)" sub="Cronograma − valor liberado, por mês">
        <ResponsiveContainer>
          <BarChart data={dados} margin={{ top: 8, right: 12, left: 8, bottom: 0 }} barGap={2}>
            <CartesianGrid stroke="#f1f5f9" vertical={false} />
            <XAxis dataKey="rotulo" tick={eixo} axisLine={false} tickLine={false} />
            <YAxis tick={eixo} axisLine={false} tickLine={false} tickFormatter={(v) => `${Math.round(v / 1000)}k`} />
            <Tooltip formatter={(v, n) => [brl(Number(v)), String(n)]} cursor={{ fill: '#f8fafc' }} />
            <Legend iconType="circle" wrapperStyle={{ fontSize: 11 }} />
            {SERVICOS.map((s) => (
              <Bar key={s.key} name={s.label} dataKey={`glosa_${s.key}`} fill={s.cor} radius={[4, 4, 0, 0]} maxBarSize={28} />
            ))}
          </BarChart>
        </ResponsiveContainer>
      </CartaoGrafico>
    </div>
  );
}

type FiltroMatriz = 'todas' | 'multiplo' | 'algum' | 'incompleto';

function Matriz({ escolas, servicos, ano, mes, onAbrir }: {
  escolas: EscolaCruzada[]; servicos: Servico[]; ano: number; mes: number; onAbrir: (c: string) => void;
}) {
  const [busca, setBusca] = useState('');
  const [filtro, setFiltro] = useState<FiltroMatriz>('todas');
  const termo = busca.trim().toLowerCase();
  const linhas = escolas
    .filter((e) => !termo || e.nome.toLowerCase().includes(termo) || e.codigo.includes(termo))
    .filter((e) =>
      filtro === 'todas' ? true
        : filtro === 'multiplo' ? e.contratosComAlerta > 1
          : filtro === 'algum' ? e.contratosComAlerta > 0
            : e.contratos < servicos.length);

  const exportar = () => {
    const ws = XLSX.utils.json_to_sheet(linhas.map((e) => {
      const o: Record<string, string | number | null> = { Escola: e.nome, CIE: e.codigo };
      for (const s of servicos) {
        const r = e.porServico[s];
        o[`${rotulo(s)} - Nota`] = r?.linha.nota ?? null;
        o[`${rotulo(s)} - Liberação (%)`] = r?.linha.percentual_liberacao ?? null;
        o[`${rotulo(s)} - Glosa`] = r?.linha.diferenca ?? null;
        o[`${rotulo(s)} - Alerta`] = r?.alerta ? r.alerta.motivos.join('; ') : r ? '' : 'sem dado';
      }
      o['Glosa total'] = e.glosaTotal;
      o['Contratos com alerta'] = e.contratosComAlerta;
      return o;
    }));
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, 'Cruzamento');
    XLSX.writeFile(wb, `SEFISC_Cruzamento_${ano}-${String(mes).padStart(2, '0')}.xlsx`);
  };

  return (
    <div className="bg-white rounded-xl border border-slate-200 shadow-sm">
      <div className="flex flex-wrap items-center gap-3 px-5 py-4 border-b border-slate-100">
        <div className="mr-auto">
          <h3 className="font-bold text-slate-800">Matriz escola × contrato</h3>
          <p className="text-xs text-slate-500">Nota, liberação e glosa de cada contrato no mês · ordenado pela gravidade combinada</p>
        </div>
        <div className="relative min-w-[200px]">
          <Search size={16} className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
          <input value={busca} onChange={(e) => setBusca(e.target.value)} placeholder="Buscar escola ou CIE…" className="w-full pl-9 pr-3 py-2 border border-slate-200 rounded-lg text-sm" />
        </div>
        <div className="flex gap-1 bg-slate-100 p-0.5 rounded-lg text-xs">
          {([['todas', 'Todas'], ['multiplo', '2+ contratos'], ['algum', 'Algum alerta'], ['incompleto', 'Sem algum contrato']] as const).map(([k, l]) => (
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
            <tr className="text-xs text-slate-500">
              <th rowSpan={2} className="text-left px-3 py-2 font-semibold border-b border-slate-100">Escola</th>
              {servicos.map((s) => (
                <th key={s} colSpan={3} className="px-3 pt-2 pb-1 font-bold text-slate-700 border-l border-slate-100 text-center">
                  <span className="inline-flex items-center gap-1.5"><span className="w-2.5 h-2.5 rounded-full" style={{ backgroundColor: SERVICOS.find((x) => x.key === s)!.cor }} />{rotulo(s)}</span>
                </th>
              ))}
              <th rowSpan={2} className="px-3 py-2 font-semibold text-right border-l border-slate-100 border-b">Glosa total</th>
              <th rowSpan={2} className="px-3 py-2 font-semibold border-b border-slate-100">Situação</th>
            </tr>
            <tr className="text-[11px] text-slate-400 border-b border-slate-100">
              {servicos.flatMap((s) => [
                <th key={`${s}n`} className="px-3 pb-2 font-semibold text-right border-l border-slate-100">Nota</th>,
                <th key={`${s}l`} className="px-3 pb-2 font-semibold text-right">Lib.</th>,
                <th key={`${s}g`} className="px-3 pb-2 font-semibold text-right">Glosa</th>,
              ])}
            </tr>
          </thead>
          <tbody>
            {linhas.map((e) => (
              <tr key={e.codigo} onClick={() => onAbrir(e.codigo)} className="border-t border-slate-50 hover:bg-slate-50 cursor-pointer">
                <td className="px-3 py-2">
                  <div className="font-medium text-slate-800">{e.nome}</div>
                  <div className="text-[11px] text-slate-400">CIE {e.codigo}</div>
                </td>
                {servicos.flatMap((s) => {
                  const r = e.porServico[s];
                  if (!r) return [<td key={`${s}x`} colSpan={3} className="px-3 py-2 text-center text-xs text-slate-300 border-l border-slate-100">sem dado</td>];
                  const sev = r.alerta?.severidade;
                  return [
                    <td key={`${s}n`} className="px-3 py-2 text-right tabular-nums font-semibold border-l border-slate-100">
                      {sev === 'critico' && <AlertOctagon size={12} className="inline mr-1 text-red-600" aria-label="Crítico" />}
                      {sev === 'atencao' && <AlertTriangle size={12} className="inline mr-1 text-amber-600" aria-label="Atenção" />}
                      {num(r.linha.nota, 1)}
                    </td>,
                    <td key={`${s}l`} className="px-3 py-2 text-right tabular-nums text-slate-600">{num(r.linha.percentual_liberacao, 1)}%</td>,
                    <td key={`${s}g`} className={`px-3 py-2 text-right tabular-nums ${(r.linha.diferenca ?? 0) > 0 ? 'text-amber-800' : 'text-slate-300'}`}>{brl(r.linha.diferenca ?? 0)}</td>,
                  ];
                })}
                <td className="px-3 py-2 text-right tabular-nums font-bold border-l border-slate-100">{brl(e.glosaTotal)}</td>
                <td className="px-3 py-2">
                  {e.contratosComAlerta > 1 ? (
                    <SeloSeveridade s="critico" />
                  ) : e.contratosComAlerta === 1 ? (
                    <span className="text-[11px] text-amber-800 font-semibold">Alerta em 1 contrato</span>
                  ) : (
                    <span className="inline-flex items-center gap-1 text-[11px] text-emerald-700"><CheckCircle2 size={12} /> Regular</span>
                  )}
                </td>
              </tr>
            ))}
            {linhas.length === 0 && (
              <tr><td colSpan={3 + servicos.length * 3} className="text-center text-sm text-slate-400 py-10">Nenhuma escola encontrada.</td></tr>
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
}

function FichaIntegrada({ codigo, porServico, onFechar }: { codigo: string; porServico: PorServico; onFechar: () => void }) {
  const hist = SERVICOS.map((s) => ({
    ...s,
    linhas: (porServico[s.key] ?? []).filter((l) => l.codigo_escola === codigo).sort((a, b) => periodoKey(a.ano, a.mes) - periodoKey(b.ano, b.mes)),
  })).filter((h) => h.linhas.length);
  const nome = hist[0]?.linhas[hist[0].linhas.length - 1]?.escola_nome ?? codigo;
  const ks = [...new Set(hist.flatMap((h) => h.linhas.map((l) => periodoKey(l.ano, l.mes))))].sort((a, b) => a - b);
  const dados = ks.map((k) => {
    const o: Record<string, string | number | null> = { rotulo: nomePeriodoCurto(Math.floor(k / 100), k % 100) };
    for (const h of hist) o[h.key] = h.linhas.find((l) => periodoKey(l.ano, l.mes) === k)?.nota ?? null;
    return o;
  });
  const glosaAcum = hist.reduce((t, h) => t + h.linhas.reduce((s, l) => s + (l.diferenca ?? 0), 0), 0);

  return (
    <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4" onClick={onFechar}>
      <div className="bg-white rounded-2xl shadow-xl w-full max-w-3xl max-h-[90vh] overflow-y-auto" onClick={(e) => e.stopPropagation()}>
        <div className="flex items-start justify-between gap-3 px-6 py-4 border-b border-slate-100 sticky top-0 bg-white">
          <div>
            <h2 className="text-lg font-bold text-slate-800">{nome}</h2>
            <p className="text-xs text-slate-500">CIE {codigo} · todos os contratos · glosa acumulada {brl(glosaAcum)}</p>
          </div>
          <button onClick={onFechar} className="p-1.5 rounded-lg hover:bg-slate-100 text-slate-500" aria-label="Fechar"><X size={18} /></button>
        </div>
        <div className="p-6 space-y-5">
          {ks.length > 1 && (
            <div className="h-56">
              <ResponsiveContainer>
                <LineChart data={dados} margin={{ top: 8, right: 12, left: -16, bottom: 0 }}>
                  <CartesianGrid stroke="#f1f5f9" vertical={false} />
                  <XAxis dataKey="rotulo" tick={eixo} axisLine={false} tickLine={false} />
                  <YAxis domain={[(m: number) => Math.min(60, Math.floor(m - 5)), 100]} tick={eixo} axisLine={false} tickLine={false} />
                  <Tooltip formatter={(v, n) => [num(Number(v)), String(n)]} />
                  <Legend iconType="circle" wrapperStyle={{ fontSize: 11 }} />
                  {hist.map((h) => (
                    <Line key={h.key} name={h.label} type="monotone" dataKey={h.key} stroke={h.cor} strokeWidth={2}
                      dot={{ r: 4, strokeWidth: 2, fill: '#fff' }} activeDot={{ r: 6 }} connectNulls />
                  ))}
                </LineChart>
              </ResponsiveContainer>
            </div>
          )}
          <table className="w-full text-sm">
            <thead>
              <tr className="text-left text-xs text-slate-500 border-b border-slate-100">
                <th className="py-2 font-semibold">Mês</th>
                {hist.map((h) => <th key={h.key} className="py-2 font-semibold text-right">{h.label}: nota · glosa</th>)}
              </tr>
            </thead>
            <tbody>
              {[...ks].reverse().map((k) => (
                <tr key={k} className="border-t border-slate-50">
                  <td className="py-2">{nomePeriodo(Math.floor(k / 100), k % 100)}</td>
                  {hist.map((h) => {
                    const l = h.linhas.find((x) => periodoKey(x.ano, x.mes) === k);
                    return (
                      <td key={h.key} className="py-2 text-right tabular-nums">
                        {l ? <><strong>{num(l.nota)}</strong> <span className={(l.diferenca ?? 0) > 0 ? 'text-amber-800' : 'text-slate-400'}>· {brl(l.diferenca ?? 0)}</span></> : <span className="text-slate-300">—</span>}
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
