import { useState, useEffect, useMemo, useCallback, type ReactNode } from 'react';
import toast from 'react-hot-toast';
import type { SupabaseClient } from '@supabase/supabase-js';
import { supabase } from '../lib/supabase';
import { resolveViewRole, isReadOnlyRole } from '../lib/roles';
import {
  Armchair, RefreshCw, Loader2, Search, X, Pencil, Check, Ban, Truck, MapPin,
  AlertTriangle, TrendingDown, TrendingUp, School, Lightbulb, FileDown, ArrowRight,
  CheckCircle2, Clock, Info, Plus,
} from 'lucide-react';
import {
  CONJUNTOS_POR_TURMA, TURNOS, TURNO_LABEL, anoPlanejamentoPadrao, necessidadeConjuntos, conjuntosPorTurma,
  calcularSaldos, resumoRede, sugerirRemanejamentos, doadorasProximas, formatarKm,
  itensEmReformaPorEscola, formatarItensReforma,
  type EscolaBase, type RespostaConjuntos, type Remanejamento, type SaldoEscola, type Situacao,
  type Turno, type StatusRemanejamento, type Sugestao, type ItensReforma,
  type FunapRespostaLite,
} from '../lib/planejamentoConjuntos';

// Planejamento anual de conjuntos de alunos (cadeira + carteira).
// - school_manager: informa conjuntos prontos para uso + observação.
// - regional_admin: informa o maior turno e as turmas de cada escola, vê
//   déficit/sobra da rede, recebe sugestões de remanejamento pela menor
//   distância e autoriza as transferências.
// - Itens separados para reforma: vêm do levantamento da FUNAP (edge function
//   reforma-funap), só informativos — não entram no saldo.
// - supervisor/dirigente/chefe_departamento: somente leitura.
// Ver migration 20261205010000_planejamento_conjuntos.sql.

// Tabelas novas não estão nos tipos gerados do client.
const db = supabase as unknown as SupabaseClient;

const inputCls = 'w-full px-3 py-2 border border-slate-200 rounded-lg text-sm focus:outline-none focus:ring-2 focus:ring-blue-500/30 focus:border-blue-500 bg-white';

const SITUACAO_INFO: Record<Situacao, { label: string; cls: string }> = {
  DEFICIT: { label: 'Déficit', cls: 'bg-red-50 text-red-700 border-red-200' },
  SOBRA: { label: 'Sobra', cls: 'bg-emerald-50 text-emerald-700 border-emerald-200' },
  EQUILIBRADA: { label: 'Equilibrada', cls: 'bg-blue-50 text-blue-700 border-blue-200' },
  AGUARDANDO_URE: { label: 'Aguardando URE', cls: 'bg-violet-50 text-violet-700 border-violet-200' },
  SEM_RESPOSTA: { label: 'Sem resposta', cls: 'bg-slate-100 text-slate-500 border-slate-200' },
};

const STATUS_INFO: Record<StatusRemanejamento, { label: string; cls: string }> = {
  AUTORIZADO: { label: 'Autorizado', cls: 'bg-amber-50 text-amber-700 border-amber-200' },
  CONCLUIDO: { label: 'Concluído', cls: 'bg-emerald-50 text-emerald-700 border-emerald-200' },
  CANCELADO: { label: 'Cancelado', cls: 'bg-slate-100 text-slate-500 border-slate-200' },
};

const fmt = (n: number) => n.toLocaleString('pt-BR');
const fmtSaldo = (n: number) => (n > 0 ? `+${fmt(n)}` : fmt(n));
const fmtData = (iso: string | null | undefined) => (iso ? new Date(iso).toLocaleDateString('pt-BR') : '—');

// A escola responde prontos + observação; a URE responde turno + turmas.
type FormResposta =
  | { modo: 'escola'; school_id: string; conjuntos_prontos: string; observacoes: string }
  | { modo: 'ure'; school_id: string; maior_turno: Turno | ''; turmas_maior_turno: string; conjuntos_por_turma: string };

type Aba = 'escolas' | 'remanejamento';
/** SEM_TURMAS: escolas cujo turno/turmas a URE ainda não informou. */
type FiltroSituacao = 'TODAS' | Situacao | 'SEM_TURMAS';
type StatusFunap = 'carregando' | 'ok' | 'erro';

async function invocarFunap<T>(action: string): Promise<T> {
  const { data, error } = await supabase.functions.invoke('reforma-funap', { body: { action } });
  if (error) throw error;
  if ((data as { error?: string } | null)?.error) throw new Error((data as { error: string }).error);
  return data as T;
}

function Badge({ cls, children }: { cls: string; children: ReactNode }) {
  return <span className={`inline-flex items-center px-2 py-0.5 rounded-md border text-[11px] font-bold whitespace-nowrap ${cls}`}>{children}</span>;
}

function Kpi({ titulo, valor, sub, cor }: { titulo: string; valor: string; sub?: string; cor: string }) {
  return (
    <div className="bg-white rounded-xl border border-slate-100 shadow-sm p-4">
      <div className="text-[11px] font-bold uppercase tracking-wide text-slate-400">{titulo}</div>
      <div className={`text-2xl font-black mt-1 ${cor}`}>{valor}</div>
      {sub && <div className="text-xs text-slate-500 mt-0.5">{sub}</div>}
    </div>
  );
}

export default function PlanejamentoConjuntos() {
  const [loading, setLoading] = useState(true);
  const [role, setRole] = useState('');
  const [readOnly, setReadOnly] = useState(false);
  const [userId, setUserId] = useState<string | null>(null);
  const [userSchoolId, setUserSchoolId] = useState<string | null>(null);
  const [ano, setAno] = useState(anoPlanejamentoPadrao());

  const [escolas, setEscolas] = useState<EscolaBase[]>([]);
  const [respostas, setRespostas] = useState<RespostaConjuntos[]>([]);
  const [remanejamentos, setRemanejamentos] = useState<Remanejamento[]>([]);
  const [reforma, setReforma] = useState<Map<string, ItensReforma>>(new Map());
  const [statusFunap, setStatusFunap] = useState<StatusFunap>('carregando');

  const [aba, setAba] = useState<Aba>('escolas');
  const [busca, setBusca] = useState('');
  const [filtro, setFiltro] = useState<FiltroSituacao>('TODAS');
  const [reserva, setReserva] = useState(0);
  const [qtdEditada, setQtdEditada] = useState<Record<string, string>>({});
  const [salvando, setSalvando] = useState<string | null>(null);

  const [form, setForm] = useState<FormResposta | null>(null);
  const [manual, setManual] = useState<{ destino: string; origem: string; quantidade: string } | null>(null);

  const isEscola = role === 'school_manager';
  const isAdmin = role === 'regional_admin' && !readOnly;

  const carregar = useCallback(async () => {
    setLoading(true);
    try {
      const { data: { user } } = await supabase.auth.getUser();
      let schoolId: string | null = null;
      if (user) {
        const { data: profile } = await db.from('profiles').select('role, school_id').eq('id', user.id).single();
        setRole(resolveViewRole(profile?.role || ''));
        setReadOnly(isReadOnlyRole(profile?.role || ''));
        setUserId(user.id);
        schoolId = profile?.school_id || null;
        setUserSchoolId(schoolId);
      }
      const [esc, resp, rem] = await Promise.all([
        db.from('schools').select('id, name, latitude, longitude').order('name'),
        db.from('planejamento_conjuntos').select('*').eq('ano', ano),
        db.from('planejamento_conjuntos_remanejamentos').select('*').eq('ano', ano).order('created_at', { ascending: false }),
      ]);
      if (esc.error) throw esc.error;
      if (resp.error) throw resp.error;
      if (rem.error) throw rem.error;
      setEscolas((esc.data || []) as EscolaBase[]);
      setRespostas((resp.data || []) as RespostaConjuntos[]);
      setRemanejamentos((rem.data || []) as Remanejamento[]);
    } catch (e) {
      console.error(e);
      toast.error('Não foi possível carregar o planejamento.');
    } finally {
      setLoading(false);
    }
  }, [ano]);

  useEffect(() => { carregar(); }, [carregar]);

  // Itens separados para reforma: levantamento da FUNAP (planilha). Carrega à
  // parte porque o Sheets é mais lento e não pode travar a página.
  const carregarFunap = useCallback(async () => {
    setStatusFunap('carregando');
    try {
      const [janela, resp] = await Promise.all([
        invocarFunap<{ ciclo_atual?: string }>('obter_janela'),
        invocarFunap<FunapRespostaLite[]>('listar_respostas'),
      ]);
      setReforma(itensEmReformaPorEscola(resp || [], Number(janela?.ciclo_atual) || 1));
      setStatusFunap('ok');
    } catch (e) {
      console.error('FUNAP:', e);
      setStatusFunap('erro');
    }
  }, []);

  useEffect(() => { carregarFunap(); }, [carregarFunap]);

  const totalReforma = useMemo(() => {
    let carteiras = 0, cadeiras = 0;
    for (const i of reforma.values()) { carteiras += i.carteiras; cadeiras += i.cadeiras; }
    return { carteiras, cadeiras, ciclo: 0 } as ItensReforma;
  }, [reforma]);


  const saldos = useMemo(() => calcularSaldos(escolas, respostas, remanejamentos), [escolas, respostas, remanejamentos]);
  const resumo = useMemo(() => resumoRede(saldos), [saldos]);
  const sugestoes = useMemo(() => sugerirRemanejamentos(saldos, reserva), [saldos, reserva]);
  const nomeEscola = useMemo(() => new Map(escolas.map(e => [e.id, e.name])), [escolas]);
  const saldoPorId = useMemo(() => new Map(saldos.map(s => [s.escola.id, s])), [saldos]);

  const saldosFiltrados = useMemo(() => {
    const termo = busca.trim().toLowerCase();
    const ordem: Record<Situacao, number> = { DEFICIT: 0, SOBRA: 1, EQUILIBRADA: 2, AGUARDANDO_URE: 3, SEM_RESPOSTA: 4 };
    return saldos
      .filter(s => filtro === 'TODAS' || (filtro === 'SEM_TURMAS' ? !s.ureRespondeu : s.situacao === filtro))
      .filter(s => !termo || s.escola.name.toLowerCase().includes(termo))
      .sort((a, b) => ordem[a.situacao] - ordem[b.situacao] || a.saldoProjetado - b.saldoProjetado || a.escola.name.localeCompare(b.escola.name));
  }, [saldos, busca, filtro]);

  // ---------------------------------------------------------------- ações
  const abrirFormEscola = (schoolId: string) => {
    const r = respostas.find(x => x.school_id === schoolId);
    setForm({
      modo: 'escola',
      school_id: schoolId,
      conjuntos_prontos: r?.conjuntos_prontos != null ? String(r.conjuntos_prontos) : '',
      observacoes: r?.observacoes || '',
    });
  };

  const abrirFormUre = (schoolId: string) => {
    const r = respostas.find(x => x.school_id === schoolId);
    setForm({
      modo: 'ure',
      school_id: schoolId,
      maior_turno: r?.maior_turno || '',
      turmas_maior_turno: r?.turmas_maior_turno != null ? String(r.turmas_maior_turno) : '',
      conjuntos_por_turma: String(conjuntosPorTurma(r?.conjuntos_por_turma)),
    });
  };

  // Próxima escola (na ordem da lista) ainda sem turno/turmas — agiliza o
  // preenchimento da URE escola por escola.
  const proximaSemTurmas = (atualId: string) => {
    const lista = saldosFiltrados.length ? saldosFiltrados : saldos;
    const i = lista.findIndex(s => s.escola.id === atualId);
    const ordem = [...lista.slice(i + 1), ...lista.slice(0, Math.max(0, i))];
    return ordem.find(s => !s.ureRespondeu && s.escola.id !== atualId)?.escola.id ?? null;
  };

  const salvarResposta = async (irParaProxima = false) => {
    if (!form) return;
    // Upsert só com as colunas da parte que está respondendo: o PostgREST não
    // toca nas demais, então uma parte não apaga a resposta da outra.
    let parte: Record<string, unknown>;
    if (form.modo === 'escola') {
      const prontos = Number(form.conjuntos_prontos);
      if (form.conjuntos_prontos === '' || !Number.isInteger(prontos) || prontos < 0) return void toast.error('Informe a quantidade de conjuntos prontos para uso (número inteiro).');
      parte = { conjuntos_prontos: prontos, observacoes: form.observacoes.trim() || null };
    } else {
      const turmas = Number(form.turmas_maior_turno);
      if (!form.maior_turno) return void toast.error('Selecione o maior turno da escola.');
      if (form.turmas_maior_turno === '' || !Number.isInteger(turmas) || turmas < 0) return void toast.error('Informe a quantidade de turmas do maior turno (número inteiro).');
      const porTurma = Number(form.conjuntos_por_turma);
      if (form.conjuntos_por_turma === '' || !Number.isInteger(porTurma) || porTurma < 1 || porTurma > 200) return void toast.error('Informe os conjuntos por turma (número inteiro entre 1 e 200).');
      // Padrão é gravado como nulo: se o padrão mudar no futuro, a escola acompanha.
      parte = { maior_turno: form.maior_turno, turmas_maior_turno: turmas, conjuntos_por_turma: porTurma === CONJUNTOS_POR_TURMA ? null : porTurma };
    }
    setSalvando('form');
    const { error } = await db.from('planejamento_conjuntos').upsert({
      ano,
      school_id: form.school_id,
      ...parte,
      updated_by: userId,
    }, { onConflict: 'ano,school_id' });
    setSalvando(null);
    if (error) {
      console.error(error);
      return void toast.error('Não foi possível salvar as informações.');
    }
    toast.success('Informações salvas.');
    const proxima = irParaProxima && form.modo === 'ure' ? proximaSemTurmas(form.school_id) : null;
    await carregar();
    if (proxima) abrirFormUre(proxima);
    else setForm(null);
  };

  const chaveSug = (s: Sugestao) => `${s.origemId}|${s.destinoId}`;
  const qtdDaSugestao = (s: Sugestao) => {
    const v = qtdEditada[chaveSug(s)];
    return v === undefined ? s.quantidade : Number(v);
  };

  const inserirRemanejamentos = async (linhas: { origem: string; destino: string; quantidade: number; km: number | null; sugerido: boolean }[]) => {
    const { error } = await db.from('planejamento_conjuntos_remanejamentos').insert(linhas.map(l => ({
      ano,
      origem_school_id: l.origem,
      destino_school_id: l.destino,
      quantidade: l.quantidade,
      distancia_km: l.km == null ? null : Math.round(l.km * 100) / 100,
      sugerido: l.sugerido,
      autorizado_por: userId,
    })));
    if (error) {
      console.error(error);
      toast.error('Não foi possível autorizar o remanejamento.');
      return false;
    }
    return true;
  };

  const autorizarSugestao = async (s: Sugestao) => {
    const qtd = qtdDaSugestao(s);
    if (!Number.isInteger(qtd) || qtd <= 0) return void toast.error('Quantidade inválida.');
    const disp = saldoPorId.get(s.origemId)?.saldoProjetado ?? 0;
    if (qtd > disp && !window.confirm(`A escola de origem ficaria com ${fmt(disp - qtd)} conjuntos de saldo (abaixo da necessidade). Autorizar mesmo assim?`)) return;
    setSalvando(chaveSug(s));
    const ok = await inserirRemanejamentos([{ origem: s.origemId, destino: s.destinoId, quantidade: qtd, km: s.distanciaKm, sugerido: true }]);
    setSalvando(null);
    if (ok) {
      toast.success('Remanejamento autorizado.');
      setQtdEditada({});
      carregar();
    }
  };

  const autorizarTodas = async () => {
    if (!sugestoes.length) return;
    const total = sugestoes.reduce((t, s) => t + s.quantidade, 0);
    if (!window.confirm(`Autorizar as ${sugestoes.length} sugestões (${fmt(total)} conjuntos) com as quantidades sugeridas?`)) return;
    setSalvando('todas');
    const ok = await inserirRemanejamentos(sugestoes.map(s => ({ origem: s.origemId, destino: s.destinoId, quantidade: s.quantidade, km: s.distanciaKm, sugerido: true })));
    setSalvando(null);
    if (ok) {
      toast.success('Sugestões autorizadas.');
      setQtdEditada({});
      carregar();
    }
  };

  const opcoesOrigemManual = useMemo(
    () => (manual?.destino ? doadorasProximas(saldos, manual.destino, reserva) : []),
    [saldos, manual?.destino, reserva],
  );

  const autorizarManual = async () => {
    if (!manual) return;
    const qtd = Number(manual.quantidade);
    if (!manual.destino || !manual.origem) return void toast.error('Selecione a escola de origem e a de destino.');
    if (!Number.isInteger(qtd) || qtd <= 0) return void toast.error('Informe uma quantidade válida.');
    const opcao = opcoesOrigemManual.find(o => o.saldo.escola.id === manual.origem);
    setSalvando('manual');
    const ok = await inserirRemanejamentos([{ origem: manual.origem, destino: manual.destino, quantidade: qtd, km: opcao?.km ?? null, sugerido: false }]);
    setSalvando(null);
    if (ok) {
      toast.success('Remanejamento autorizado.');
      setManual(null);
      carregar();
    }
  };

  const mudarStatus = async (r: Remanejamento, status: StatusRemanejamento) => {
    const msg = status === 'CANCELADO'
      ? 'Cancelar este remanejamento? Os conjuntos voltam a contar no saldo da escola de origem.'
      : 'Confirmar que os conjuntos foram entregues na escola de destino?';
    if (!window.confirm(msg)) return;
    setSalvando(r.id);
    const { error } = await db.from('planejamento_conjuntos_remanejamentos')
      .update({ status, concluido_em: status === 'CONCLUIDO' ? new Date().toISOString() : null })
      .eq('id', r.id);
    setSalvando(null);
    if (error) {
      console.error(error);
      return void toast.error('Não foi possível atualizar o remanejamento.');
    }
    toast.success(status === 'CONCLUIDO' ? 'Remanejamento concluído.' : 'Remanejamento cancelado.');
    carregar();
  };

  const exportarCsv = () => {
    const cab = ['Escola', 'Situação', 'Conjuntos prontos (escola)', 'Carteiras em reforma (FUNAP)', 'Cadeiras em reforma (FUNAP)', 'Maior turno (URE)', 'Turmas (URE)', 'Conjuntos por turma (URE)', 'Necessidade', 'Saldo inicial', 'Enviados', 'Recebidos', 'Saldo projetado', 'Escola atualizou em', 'URE atualizou em', 'Observações da escola'];
    const linhas = saldosFiltrados.map(s => {
      const rf = reforma.get(s.escola.id);
      return [
        s.escola.name, SITUACAO_INFO[s.situacao].label,
        s.escolaRespondeu ? s.prontos : '',
        statusFunap === 'ok' ? rf?.carteiras ?? 'Não respondeu' : '', statusFunap === 'ok' ? rf?.cadeiras ?? 'Não respondeu' : '',
        s.resposta?.maior_turno ? TURNO_LABEL[s.resposta.maior_turno] : '', s.resposta?.turmas_maior_turno ?? '', s.porTurma,
        s.ureRespondeu ? s.necessidade : '', s.completa ? s.saldo : '', s.enviados, s.recebidos,
        s.completa ? s.saldoProjetado : '',
        s.escolaRespondeu ? fmtData(s.resposta?.prontos_atualizado_em || s.resposta?.updated_at) : '',
        s.ureRespondeu ? fmtData(s.resposta?.turmas_atualizado_em || s.resposta?.updated_at) : '',
        s.resposta?.observacoes || '',
      ];
    });
    const csv = [cab, ...linhas]
      .map(l => l.map(c => `"${String(c).replace(/"/g, '""')}"`).join(';'))
      .join('\r\n');
    const blob = new Blob(['﻿' + csv], { type: 'text/csv;charset=utf-8' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `planejamento-conjuntos-${ano}.csv`;
    a.click();
    URL.revokeObjectURL(a.href);
  };

  // ---------------------------------------------------------------- render
  const anos = [anoPlanejamentoPadrao() - 1, anoPlanejamentoPadrao(), anoPlanejamentoPadrao() + 1];

  const cabecalho = (
    <div className="flex items-start justify-between flex-wrap gap-3">
      <div>
        <h1 className="text-2xl font-bold text-slate-800 flex items-center gap-2">
          <Armchair className="text-blue-600" size={28} />
          Planejamento de Conjuntos de Alunos
        </h1>
        <p className="text-slate-500 text-sm mt-1">
          1 conjunto = 1 cadeira + 1 carteira · {CONJUNTOS_POR_TURMA} conjuntos por turma do maior turno (padrão; a URE ajusta por escola)
        </p>
      </div>
      <div className="flex gap-2 flex-wrap items-center">
        <select value={ano} onChange={e => setAno(Number(e.target.value))} className={`${inputCls} w-auto font-bold`} aria-label="Ano letivo">
          {anos.map(a => <option key={a} value={a}>Ano letivo {a}</option>)}
        </select>
        <button onClick={() => { carregar(); carregarFunap(); }} className="flex items-center gap-2 px-3 py-2 text-slate-600 border border-slate-200 rounded-lg hover:bg-slate-50 text-sm">
          <RefreshCw size={16} className={loading ? 'animate-spin' : ''} /> Atualizar
        </button>
        {!isEscola && (
          <button onClick={exportarCsv} disabled={loading} className="flex items-center gap-2 px-3 py-2 text-blue-700 border border-blue-200 bg-blue-50 rounded-lg hover:bg-blue-100 text-sm font-medium disabled:opacity-60">
            <FileDown size={16} /> Exportar CSV
          </button>
        )}
      </div>
    </div>
  );

  const linhaRemanejamento = (r: Remanejamento, destaque?: string) => (
    <div key={r.id} className="flex flex-col md:flex-row md:items-center gap-2 md:gap-4 p-3 border-b border-slate-100 last:border-0">
      <div className="flex-1 min-w-0 flex items-center gap-2 flex-wrap text-sm">
        <span className={`font-semibold ${destaque === r.origem_school_id ? 'text-blue-700' : 'text-slate-700'}`}>{nomeEscola.get(r.origem_school_id) || '—'}</span>
        <ArrowRight size={14} className="text-slate-400 shrink-0" />
        <span className={`font-semibold ${destaque === r.destino_school_id ? 'text-blue-700' : 'text-slate-700'}`}>{nomeEscola.get(r.destino_school_id) || '—'}</span>
      </div>
      <div className="flex items-center gap-3 text-xs text-slate-500 flex-wrap">
        <span className="font-black text-slate-800 text-sm">{fmt(r.quantidade)} conj.</span>
        <span className="inline-flex items-center gap-1"><MapPin size={12} /> {formatarKm(r.distancia_km == null ? null : Number(r.distancia_km))}</span>
        <span className="inline-flex items-center gap-1"><Clock size={12} /> {fmtData(r.created_at)}</span>
        {!r.sugerido && <span className="text-slate-400">manual</span>}
        <Badge cls={STATUS_INFO[r.status].cls}>{STATUS_INFO[r.status].label}{r.status === 'CONCLUIDO' && r.concluido_em ? ` em ${fmtData(r.concluido_em)}` : ''}</Badge>
        {isAdmin && r.status === 'AUTORIZADO' && (
          <>
            <button onClick={() => mudarStatus(r, 'CONCLUIDO')} disabled={salvando === r.id} className="inline-flex items-center gap-1 px-2 py-1 rounded-md bg-emerald-600 text-white font-semibold hover:bg-emerald-700 disabled:opacity-60">
              <Check size={12} /> Entregue
            </button>
            <button onClick={() => mudarStatus(r, 'CANCELADO')} disabled={salvando === r.id} className="inline-flex items-center gap-1 px-2 py-1 rounded-md border border-slate-200 text-slate-600 font-semibold hover:bg-slate-50 disabled:opacity-60">
              <Ban size={12} /> Cancelar
            </button>
          </>
        )}
      </div>
    </div>
  );

  const respostaDoForm = form ? respostas.find(r => r.school_id === form.school_id) : undefined;
  const reformaDoForm = form ? reforma.get(form.school_id) : undefined;

  const avisoReformaFunap = form && (
    <div className="bg-amber-50 border border-amber-200 text-amber-800 rounded-xl p-3 text-xs flex gap-2">
      <AlertTriangle size={16} className="shrink-0" />
      <span>
        <b>Não conte os conjuntos separados para reforma</b> (FUNAP): não há garantia de que voltem a tempo do início do ano letivo.
        {' '}Eles vêm automaticamente do levantamento da página <b>Reforma FUNAP</b>
        {statusFunap === 'ok' && formatarItensReforma(reformaDoForm) ? <> — hoje: <b>{formatarItensReforma(reformaDoForm)}</b> (ciclo {reformaDoForm!.ciclo}).</> : '.'}
      </span>
    </div>
  );

  const modalForm = form && (
    <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4" onClick={() => setForm(null)}>
      <div className="bg-white rounded-2xl shadow-xl w-full max-w-lg max-h-[90vh] overflow-y-auto" onClick={e => e.stopPropagation()}>
        <div className="flex items-center justify-between p-5 border-b border-slate-100">
          <div>
            <h2 className="font-bold text-slate-800">{form.modo === 'ure' ? 'Maior turno e turmas' : 'Conjuntos prontos para uso'} — {ano}</h2>
            <p className="text-xs text-slate-500">{nomeEscola.get(form.school_id)}</p>
          </div>
          <button onClick={() => setForm(null)} className="p-1.5 rounded-lg hover:bg-slate-100 text-slate-500" aria-label="Fechar"><X size={18} /></button>
        </div>
        {form.modo === 'escola' ? (
          <div className="p-5 space-y-4">
            <label className="block">
              <span className="text-xs font-bold text-slate-600">Conjuntos prontos para uso</span>
              <input type="number" min={0} step={1} className={`${inputCls} mt-1`} value={form.conjuntos_prontos} onChange={e => setForm({ ...form, conjuntos_prontos: e.target.value })} placeholder="Ex.: 420" autoFocus />
              <span className="text-[11px] text-slate-400">Conte só os conjuntos completos (cadeira + carteira) em condição de uso hoje.</span>
            </label>
            {avisoReformaFunap}
            <label className="block">
              <span className="text-xs font-bold text-slate-600">Observações (opcional)</span>
              <textarea rows={2} className={`${inputCls} mt-1`} value={form.observacoes} onChange={e => setForm({ ...form, observacoes: e.target.value })} placeholder="Ex.: sala nova prevista para o 2º semestre" />
            </label>
          </div>
        ) : (
          <div className="p-5 space-y-4">
            <div>
              <span className="text-xs font-bold text-slate-600">Maior turno da escola</span>
              <div className="grid grid-cols-2 gap-2 mt-1">
                {TURNOS.map(t => (
                  <button key={t} type="button" onClick={() => setForm({ ...form, maior_turno: t })}
                    className={`px-3 py-2 rounded-lg border text-sm font-semibold text-left transition-all ${form.maior_turno === t ? 'border-blue-500 bg-blue-50 text-blue-700' : 'border-slate-200 text-slate-600 hover:bg-slate-50'}`}>
                    {TURNO_LABEL[t]}
                  </button>
                ))}
              </div>
              <span className="text-[11px] text-slate-400">O turno com mais turmas ao mesmo tempo em sala de aula.</span>
            </div>
            <label className="block">
              <span className="text-xs font-bold text-slate-600">Quantidade de turmas nesse turno</span>
              <input type="number" min={0} step={1} className={`${inputCls} mt-1`} value={form.turmas_maior_turno} onChange={e => setForm({ ...form, turmas_maior_turno: e.target.value })} placeholder="Ex.: 12" />
            </label>
            <label className="block">
              <span className="text-xs font-bold text-slate-600">Conjuntos por turma</span>
              <div className="flex gap-2 mt-1">
                <input type="number" min={1} max={200} step={1} className={inputCls} value={form.conjuntos_por_turma} onChange={e => setForm({ ...form, conjuntos_por_turma: e.target.value })} />
                {form.conjuntos_por_turma !== String(CONJUNTOS_POR_TURMA) && (
                  <button type="button" onClick={() => setForm({ ...form, conjuntos_por_turma: String(CONJUNTOS_POR_TURMA) })} className="px-3 py-2 text-xs font-semibold text-slate-600 border border-slate-200 rounded-lg hover:bg-slate-50 whitespace-nowrap">
                    Voltar ao padrão ({CONJUNTOS_POR_TURMA})
                  </button>
                )}
              </div>
              <span className="text-[11px] text-slate-400">Padrão {CONJUNTOS_POR_TURMA}. Ajuste quando a capacidade física das salas da escola for diferente.</span>
            </label>
            {form.turmas_maior_turno !== '' && (() => {
              const porTurmaForm = conjuntosPorTurma(Number(form.conjuntos_por_turma));
              const nec = necessidadeConjuntos(Number(form.turmas_maior_turno), porTurmaForm);
              const prontos = respostaDoForm?.conjuntos_prontos;
              const saldo = prontos == null ? null : prontos - nec;
              return (
                <div className={`rounded-xl p-3 text-sm border ${saldo == null ? 'bg-slate-50 border-slate-200 text-slate-700' : saldo < 0 ? 'bg-red-50 border-red-200 text-red-800' : saldo > 0 ? 'bg-emerald-50 border-emerald-200 text-emerald-800' : 'bg-blue-50 border-blue-200 text-blue-800'}`}>
                  Necessidade: <b>{fmt(nec)}</b> conjuntos ({form.turmas_maior_turno} turmas × {porTurmaForm}) ·{' '}
                  {saldo == null ? <>a escola ainda não informou os prontos</>
                    : saldo < 0 ? <>escola tem {fmt(prontos!)} prontos — faltam <b>{fmt(-saldo)}</b></>
                    : saldo > 0 ? <>escola tem {fmt(prontos!)} prontos — sobram <b>{fmt(saldo)}</b></>
                    : <>escola tem a quantidade exata</>}
                </div>
              );
            })()}
          </div>
        )}
        <div className="flex justify-end gap-2 p-5 border-t border-slate-100 flex-wrap">
          <button onClick={() => setForm(null)} className="px-4 py-2 text-sm text-slate-600 border border-slate-200 rounded-lg hover:bg-slate-50">Cancelar</button>
          {form.modo === 'ure' && (
            <button onClick={() => salvarResposta(true)} disabled={salvando === 'form'} className="flex items-center gap-2 px-4 py-2 text-blue-700 border border-blue-200 bg-blue-50 rounded-lg hover:bg-blue-100 text-sm font-medium disabled:opacity-60">
              <ArrowRight size={16} /> Salvar e próxima sem turmas
            </button>
          )}
          <button onClick={() => salvarResposta()} disabled={salvando === 'form'} className="flex items-center gap-2 px-4 py-2 bg-blue-600 text-white rounded-lg hover:bg-blue-700 text-sm font-medium disabled:opacity-60">
            {salvando === 'form' ? <Loader2 size={16} className="animate-spin" /> : <Check size={16} />} Salvar
          </button>
        </div>
      </div>
    </div>
  );

  if (loading && !escolas.length) {
    return <div className="p-10 flex justify-center"><Loader2 className="animate-spin text-blue-600" size={32} /></div>;
  }

  // ------------------------------------------------------- visão da escola
  if (isEscola) {
    const meu = userSchoolId ? saldoPorId.get(userSchoolId) : undefined;
    const meusRemanej = remanejamentos.filter(r => r.status !== 'CANCELADO');
    return (
      <div className="p-4 md:p-6 space-y-6 max-w-4xl mx-auto">
        {cabecalho}
        {!userSchoolId || !meu ? (
          <div className="bg-amber-50 border border-amber-200 text-amber-800 rounded-xl p-4 text-sm">Seu usuário não está vinculado a uma escola. Procure a URE.</div>
        ) : (
          <>
            <div className="bg-white rounded-2xl border border-slate-100 shadow-sm p-5 space-y-4">
              <div className="flex items-start justify-between gap-3 flex-wrap">
                <div>
                  <div className="text-xs font-bold uppercase text-slate-400 flex items-center gap-1"><School size={13} /> {meu.escola.name}</div>
                  <h2 className="font-bold text-slate-800 text-lg mt-1">Informações para {ano}</h2>
                </div>
                {!readOnly && (
                  <button onClick={() => abrirFormEscola(meu.escola.id)} className="flex items-center gap-2 px-4 py-2 bg-blue-600 text-white rounded-lg hover:bg-blue-700 text-sm font-medium">
                    {meu.escolaRespondeu ? <><Pencil size={16} /> Atualizar conjuntos prontos</> : <><Plus size={16} /> Informar agora</>}
                  </button>
                )}
              </div>
              {!meu.escolaRespondeu && (
                <div className="bg-amber-50 border border-amber-200 text-amber-800 rounded-xl p-4 text-sm flex gap-2">
                  <AlertTriangle size={18} className="shrink-0" />
                  <span>A URE precisa saber quantos conjuntos de alunos (cadeira + carteira) a escola tem <b>prontos para uso</b> para {ano}. Clique em <b>Informar agora</b>.</span>
                </div>
              )}
              <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
                <Kpi titulo="Prontos para uso" valor={meu.escolaRespondeu ? fmt(meu.prontos) : '—'} sub="informado pela escola" cor="text-slate-800" />
                <Kpi titulo="Em reforma (FUNAP)" valor={statusFunap === 'ok' ? (reforma.has(meu.escola.id) ? formatarItensReforma(reforma.get(meu.escola.id)) || '0' : 'Não respondido') : '…'}
                  sub={statusFunap === 'erro' ? 'não foi possível consultar' : 'não contam no saldo'} cor="text-amber-600" />
                <Kpi titulo="Maior turno" valor={meu.ureRespondeu ? String(meu.resposta!.turmas_maior_turno) : '—'}
                  sub={meu.ureRespondeu ? `turmas · ${meu.resposta!.maior_turno ? TURNO_LABEL[meu.resposta!.maior_turno] : ''} · ${meu.porTurma} por turma · informado pela URE` : 'aguardando a URE informar'} cor="text-slate-800" />
                <Kpi titulo="Saldo" valor={meu.completa ? fmtSaldo(meu.saldoProjetado) : '—'}
                  sub={meu.completa ? `necessidade ${fmt(meu.necessidade)}${meu.enviados || meu.recebidos ? ' · após remanejamentos' : ''}` : 'depende das duas respostas'}
                  cor={!meu.completa ? 'text-slate-400' : meu.saldoProjetado < 0 ? 'text-red-600' : meu.saldoProjetado > 0 ? 'text-emerald-600' : 'text-blue-600'} />
              </div>
              {meu.escolaRespondeu && (
                <p className="text-xs text-slate-400">Atualizado em {fmtData(meu.resposta?.prontos_atualizado_em || meu.resposta?.updated_at)}{meu.resposta?.observacoes ? ` · ${meu.resposta.observacoes}` : ''}</p>
              )}
            </div>
            <div className="bg-white rounded-2xl border border-slate-100 shadow-sm">
              <div className="p-4 border-b border-slate-100 font-bold text-slate-800 flex items-center gap-2"><Truck size={18} className="text-blue-600" /> Remanejamentos autorizados pela URE</div>
              {meusRemanej.length ? meusRemanej.map(r => linhaRemanejamento(r, userSchoolId)) : (
                <p className="p-4 text-sm text-slate-500">Nenhum remanejamento envolvendo a escola até o momento.</p>
              )}
            </div>
          </>
        )}
        {modalForm}
      </div>
    );
  }

  // ------------------------------------------------------- visão da rede
  const remanejAtivos = remanejamentos.filter(r => r.status !== 'CANCELADO');
  const deficitsManual = saldos.filter(s => s.situacao === 'DEFICIT').sort((a, b) => a.saldoProjetado - b.saldoProjetado);

  return (
    <div className="p-4 md:p-6 space-y-6 max-w-7xl mx-auto">
      {cabecalho}

      <div className="grid grid-cols-2 lg:grid-cols-5 gap-3">
        <Kpi titulo="Respostas" valor={`${resumo.completas}/${resumo.totalEscolas}`}
          sub={`escolas: ${resumo.responderam} · URE (turmas): ${resumo.turmasInformadas}`} cor="text-slate-800" />
        <Kpi titulo="Conjuntos prontos" valor={fmt(resumo.prontos)}
          sub={`necessidade: ${fmt(resumo.necessidade)}${statusFunap === 'ok' && (totalReforma.carteiras || totalReforma.cadeiras) ? ` · FUNAP: ${formatarItensReforma(totalReforma)} (fora do saldo)` : ''}`} cor="text-slate-800" />
        <Kpi titulo="Déficit" valor={fmt(resumo.deficitTotal)} sub={`${resumo.escolasDeficit} escolas`} cor="text-red-600" />
        <Kpi titulo="Sobra" valor={fmt(resumo.sobraTotal)} sub={`${resumo.escolasSobra} escolas`} cor="text-emerald-600" />
        <Kpi titulo="Saldo da rede" valor={fmtSaldo(resumo.saldoRede)} sub="sobra − déficit" cor={resumo.saldoRede < 0 ? 'text-red-600' : 'text-emerald-600'} />
      </div>

      {isAdmin && resumo.turmasInformadas < resumo.totalEscolas && (
        <div className="bg-violet-50 border border-violet-200 text-violet-800 rounded-xl p-3 text-sm flex gap-2 items-center flex-wrap">
          <Info size={18} className="shrink-0" />
          <span className="flex-1">Faltam <b>{resumo.totalEscolas - resumo.turmasInformadas}</b> escolas com maior turno/turmas informados pela URE — sem isso o saldo não é calculado.</span>
          <button onClick={() => { setAba('escolas'); setFiltro('SEM_TURMAS'); }} className="px-3 py-1.5 rounded-lg bg-violet-600 text-white text-xs font-bold hover:bg-violet-700">Ver pendentes</button>
        </div>
      )}

      {statusFunap === 'erro' && (
        <div className="bg-slate-50 border border-slate-200 text-slate-600 rounded-xl p-3 text-xs flex gap-2 items-center">
          <AlertTriangle size={16} className="shrink-0 text-amber-500" />
          <span className="flex-1">Não foi possível consultar o levantamento da FUNAP (itens em reforma). O restante da página funciona normalmente.</span>
          <button onClick={carregarFunap} className="underline font-semibold">Tentar de novo</button>
        </div>
      )}

      {resumo.completas > 0 && resumo.saldoRede < 0 && (
        <div className="bg-red-50 border border-red-200 text-red-800 rounded-xl p-3 text-sm flex gap-2">
          <AlertTriangle size={18} className="shrink-0" />
          <span>Mesmo remanejando toda a sobra, faltam <b>{fmt(-resumo.saldoRede)}</b> conjuntos na rede — será preciso aquisição ou reforma (ex.: FUNAP).</span>
        </div>
      )}

      <div className="flex items-center gap-1 bg-slate-100 p-1 rounded-lg w-fit">
        {([['escolas', 'Escolas'], ['remanejamento', `Sugestões e remanejamentos${sugestoes.length ? ` (${sugestoes.length})` : ''}`]] as [Aba, string][]).map(([id, label]) => (
          <button key={id} onClick={() => setAba(id)} className={`px-4 py-1.5 rounded-md text-sm font-bold transition-all ${aba === id ? 'bg-white text-slate-800 shadow-sm' : 'text-slate-500 hover:text-slate-700'}`}>{label}</button>
        ))}
      </div>

      {aba === 'escolas' && (
        <div className="bg-white rounded-xl border border-slate-100 shadow-sm">
          <div className="p-3 border-b border-slate-100 flex flex-col md:flex-row gap-3 md:items-center">
            <div className="relative flex-1">
              <Search size={16} className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
              <input value={busca} onChange={e => setBusca(e.target.value)} placeholder="Buscar escola..." className={`${inputCls} pl-9`} />
            </div>
            <div className="flex items-center gap-1 bg-slate-100 p-1 rounded-lg w-fit flex-wrap">
              {(['TODAS', 'DEFICIT', 'SOBRA', 'EQUILIBRADA', 'AGUARDANDO_URE', 'SEM_RESPOSTA', 'SEM_TURMAS'] as FiltroSituacao[]).map(f => (
                <button key={f} onClick={() => setFiltro(f)} className={`px-3 py-1.5 rounded-md text-xs font-bold transition-all ${filtro === f ? 'bg-white text-slate-800 shadow-sm' : 'text-slate-500 hover:text-slate-700'}`}>
                  {f === 'TODAS' ? 'Todas' : f === 'SEM_TURMAS' ? 'Sem turmas (URE)' : SITUACAO_INFO[f].label}
                </button>
              ))}
            </div>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="bg-slate-50 text-[11px] uppercase tracking-wide text-slate-500">
                <tr>
                  <th className="text-left p-3">Escola</th>
                  <th className="text-left p-3">Maior turno <span className="normal-case font-normal">(URE)</span></th>
                  <th className="text-right p-3">Prontos <span className="normal-case font-normal">(escola)</span></th>
                  <th className="text-right p-3">Necessidade</th>
                  <th className="text-right p-3">Saldo inicial</th>
                  <th className="text-right p-3">Remanej.</th>
                  <th className="text-right p-3">Saldo projetado</th>
                  <th className="text-left p-3">Situação</th>
                  {isAdmin && <th className="p-3" />}
                </tr>
              </thead>
              <tbody>
                {saldosFiltrados.map((s: SaldoEscola) => (
                  <tr key={s.escola.id} className="border-t border-slate-100 hover:bg-slate-50/60">
                    <td className="p-3">
                      <div className="font-semibold text-slate-700">{s.escola.name}</div>
                      {s.escolaRespondeu && <div className="text-[11px] text-slate-400">Escola atualizou em {fmtData(s.resposta?.prontos_atualizado_em || s.resposta?.updated_at)}{s.resposta?.observacoes ? ` · ${s.resposta.observacoes}` : ''}</div>}
                      {s.escola.latitude == null && <div className="text-[11px] text-amber-600">sem coordenadas — fica por último nas sugestões</div>}
                    </td>
                    <td className="p-3 text-slate-600 whitespace-nowrap">
                      {s.ureRespondeu ? <>
                          {s.resposta!.turmas_maior_turno} turmas · {s.resposta!.maior_turno ? TURNO_LABEL[s.resposta!.maior_turno] : ''}
                          {s.porTurma !== CONJUNTOS_POR_TURMA && <div className="text-[11px] font-semibold text-violet-700" title="Capacidade por turma definida pela URE">{s.porTurma} conj./turma</div>}
                        </>
                        : isAdmin ? <button onClick={() => abrirFormUre(s.escola.id)} className="text-xs font-bold text-violet-700 hover:underline">Informar turmas</button>
                        : <span className="text-slate-300">—</span>}
                    </td>
                    <td className="p-3 text-right font-semibold text-slate-700">
                      {s.escolaRespondeu ? fmt(s.prontos) : <span className="text-slate-300">—</span>}
                      {statusFunap === 'ok' && formatarItensReforma(reforma.get(s.escola.id)) && (
                        <div className="text-[11px] font-normal text-amber-600 whitespace-nowrap" title="Separados para reforma no levantamento da FUNAP — não entram no saldo">
                          FUNAP: {formatarItensReforma(reforma.get(s.escola.id))}
                        </div>
                      )}
                    </td>
                    <td className="p-3 text-right text-slate-600">{s.ureRespondeu ? fmt(s.necessidade) : '—'}</td>
                    <td className="p-3 text-right text-slate-600">{s.completa ? fmtSaldo(s.saldo) : '—'}</td>
                    <td className="p-3 text-right text-xs whitespace-nowrap">
                      {s.enviados > 0 && <div className="text-amber-700">−{fmt(s.enviados)} env.</div>}
                      {s.recebidos > 0 && <div className="text-blue-700">+{fmt(s.recebidos)} rec.</div>}
                      {!s.enviados && !s.recebidos && <span className="text-slate-300">—</span>}
                    </td>
                    <td className={`p-3 text-right font-black ${s.saldoProjetado < 0 ? 'text-red-600' : s.saldoProjetado > 0 ? 'text-emerald-600' : 'text-blue-600'}`}>{s.completa ? fmtSaldo(s.saldoProjetado) : '—'}</td>
                    <td className="p-3"><Badge cls={SITUACAO_INFO[s.situacao].cls}>{SITUACAO_INFO[s.situacao].label}</Badge></td>
                    {isAdmin && (
                      <td className="p-3 text-right">
                        <button onClick={() => abrirFormUre(s.escola.id)} className="p-1.5 rounded-lg hover:bg-slate-100 text-slate-500" title="Informar/editar maior turno e turmas"><Pencil size={15} /></button>
                      </td>
                    )}
                  </tr>
                ))}
                {!saldosFiltrados.length && (
                  <tr><td colSpan={9} className="p-6 text-center text-slate-400">Nenhuma escola encontrada.</td></tr>
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {aba === 'remanejamento' && (
        <div className="space-y-6">
          <div className="bg-white rounded-xl border border-slate-100 shadow-sm">
            <div className="p-4 border-b border-slate-100 flex flex-col md:flex-row md:items-center gap-3">
              <div className="flex-1">
                <h2 className="font-bold text-slate-800 flex items-center gap-2"><Lightbulb size={18} className="text-amber-500" /> Sugestões de remanejamento</h2>
                <p className="text-xs text-slate-500 mt-0.5 flex items-center gap-1"><Info size={12} /> Pareia escolas com sobra e em déficit pela menor distância (linha reta entre as coordenadas cadastradas).</p>
              </div>
              <label className="flex items-center gap-2 text-xs font-semibold text-slate-600">
                Reserva por escola doadora
                <input type="number" min={0} step={1} value={reserva} onChange={e => setReserva(Math.max(0, Number(e.target.value) || 0))} className={`${inputCls} w-24`} />
              </label>
              {isAdmin && sugestoes.length > 1 && (
                <button onClick={autorizarTodas} disabled={salvando === 'todas'} className="flex items-center gap-2 px-4 py-2 bg-blue-600 text-white rounded-lg hover:bg-blue-700 text-sm font-medium disabled:opacity-60">
                  {salvando === 'todas' ? <Loader2 size={16} className="animate-spin" /> : <CheckCircle2 size={16} />} Autorizar todas
                </button>
              )}
            </div>
            {sugestoes.length ? (
              <div>
                {sugestoes.map(s => {
                  const o = saldoPorId.get(s.origemId);
                  const d = saldoPorId.get(s.destinoId);
                  const k = chaveSug(s);
                  return (
                    <div key={k} className="flex flex-col lg:flex-row lg:items-center gap-3 p-3 border-b border-slate-100 last:border-0">
                      <div className="flex-1 min-w-0 grid grid-cols-[1fr_auto_1fr] items-center gap-2 text-sm">
                        <div className="min-w-0">
                          <div className="font-semibold text-slate-700 truncate">{o?.escola.name}</div>
                          <div className="text-[11px] text-emerald-600 flex items-center gap-1"><TrendingUp size={11} /> sobra {fmt(o?.saldoProjetado ?? 0)}</div>
                        </div>
                        <ArrowRight size={16} className="text-slate-400" />
                        <div className="min-w-0">
                          <div className="font-semibold text-slate-700 truncate">{d?.escola.name}</div>
                          <div className="text-[11px] text-red-600 flex items-center gap-1"><TrendingDown size={11} /> falta {fmt(-(d?.saldoProjetado ?? 0))}</div>
                        </div>
                      </div>
                      <div className="flex items-center gap-3 text-xs text-slate-500">
                        <span className="inline-flex items-center gap-1 whitespace-nowrap"><MapPin size={12} /> {formatarKm(s.distanciaKm)}</span>
                        {isAdmin ? (
                          <>
                            <input type="number" min={1} step={1} value={qtdEditada[k] ?? String(s.quantidade)} onChange={e => setQtdEditada(q => ({ ...q, [k]: e.target.value }))} className={`${inputCls} w-24 text-right font-bold`} aria-label="Quantidade" />
                            <button onClick={() => autorizarSugestao(s)} disabled={salvando === k} className="inline-flex items-center gap-1 px-3 py-2 rounded-lg bg-emerald-600 text-white font-semibold hover:bg-emerald-700 disabled:opacity-60 whitespace-nowrap">
                              {salvando === k ? <Loader2 size={14} className="animate-spin" /> : <Check size={14} />} Autorizar
                            </button>
                          </>
                        ) : (
                          <span className="font-black text-slate-800 text-sm">{fmt(s.quantidade)} conj.</span>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            ) : (
              <p className="p-4 text-sm text-slate-500">
                {resumo.escolasDeficit === 0 ? 'Nenhuma escola em déficit no momento.' : resumo.escolasSobra === 0 ? 'Não há escolas com sobra para remanejar.' : 'Sem sugestões com a reserva informada.'}
              </p>
            )}
          </div>

          {isAdmin && (
            <div className="bg-white rounded-xl border border-slate-100 shadow-sm p-4 space-y-3">
              <div className="flex items-center justify-between gap-3">
                <h2 className="font-bold text-slate-800 flex items-center gap-2"><Truck size={18} className="text-blue-600" /> Remanejamento manual</h2>
                {!manual && (
                  <button onClick={() => setManual({ destino: '', origem: '', quantidade: '' })} className="flex items-center gap-2 px-3 py-2 text-blue-700 border border-blue-200 bg-blue-50 rounded-lg hover:bg-blue-100 text-sm font-medium">
                    <Plus size={16} /> Novo
                  </button>
                )}
              </div>
              {manual && (
                <div className="grid md:grid-cols-[1fr_1fr_120px_auto] gap-3 items-end">
                  <label className="block">
                    <span className="text-xs font-bold text-slate-600">Escola que precisa (destino)</span>
                    <select className={`${inputCls} mt-1`} value={manual.destino} onChange={e => setManual({ destino: e.target.value, origem: '', quantidade: '' })}>
                      <option value="">Selecione…</option>
                      {deficitsManual.map(s => <option key={s.escola.id} value={s.escola.id}>{s.escola.name} (falta {fmt(-s.saldoProjetado)})</option>)}
                    </select>
                  </label>
                  <label className="block">
                    <span className="text-xs font-bold text-slate-600">Escola que envia (mais próximas primeiro)</span>
                    <select className={`${inputCls} mt-1`} value={manual.origem} disabled={!manual.destino}
                      onChange={e => {
                        const op = opcoesOrigemManual.find(o => o.saldo.escola.id === e.target.value);
                        const falta = -(saldoPorId.get(manual.destino)?.saldoProjetado ?? 0);
                        setManual({ ...manual, origem: e.target.value, quantidade: op ? String(Math.min(op.disponivel, falta)) : '' });
                      }}>
                      <option value="">Selecione…</option>
                      {opcoesOrigemManual.map(o => <option key={o.saldo.escola.id} value={o.saldo.escola.id}>{o.saldo.escola.name} — {formatarKm(o.km)} · sobra {fmt(o.disponivel)}</option>)}
                    </select>
                  </label>
                  <label className="block">
                    <span className="text-xs font-bold text-slate-600">Quantidade</span>
                    <input type="number" min={1} step={1} className={`${inputCls} mt-1`} value={manual.quantidade} onChange={e => setManual({ ...manual, quantidade: e.target.value })} />
                  </label>
                  <div className="flex gap-2">
                    <button onClick={() => setManual(null)} className="px-3 py-2 text-sm text-slate-600 border border-slate-200 rounded-lg hover:bg-slate-50">Cancelar</button>
                    <button onClick={autorizarManual} disabled={salvando === 'manual'} className="flex items-center gap-1 px-3 py-2 bg-emerald-600 text-white rounded-lg hover:bg-emerald-700 text-sm font-semibold disabled:opacity-60">
                      {salvando === 'manual' ? <Loader2 size={14} className="animate-spin" /> : <Check size={14} />} Autorizar
                    </button>
                  </div>
                </div>
              )}
            </div>
          )}

          <div className="bg-white rounded-xl border border-slate-100 shadow-sm">
            <div className="p-4 border-b border-slate-100 font-bold text-slate-800 flex items-center gap-2">
              <CheckCircle2 size={18} className="text-emerald-600" /> Remanejamentos autorizados ({remanejAtivos.length})
            </div>
            {remanejamentos.length ? remanejamentos.map(r => linhaRemanejamento(r)) : (
              <p className="p-4 text-sm text-slate-500">Nenhum remanejamento autorizado para {ano}.</p>
            )}
          </div>
        </div>
      )}

      {modalForm}
    </div>
  );
}
