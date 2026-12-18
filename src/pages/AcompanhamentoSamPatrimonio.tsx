import { Fragment, useEffect, useMemo, useState } from 'react';
import { supabase } from '../lib/supabase';
import { normalizeForMatch, matchSchool, type SheetSchool } from '../lib/obrasSheet';
import SamDivisoesPanel, { type DivisaoEscola, type DiagnosticoDivisoes } from '../components/SamDivisoesPanel';
import { gerarEvolucaoSamPdf } from '../lib/samEvolucaoPdf';
import {
  Loader2, RefreshCw, Search, ClipboardCheck, School, CalendarDays, AlertTriangle,
  TrendingUp, TrendingDown, Minus, ChevronDown, ChevronRight, CheckCircle2, Clock, Boxes, FileDown,
} from 'lucide-react';
import {
  ComposedChart, Bar, Line, BarChart, XAxis, YAxis, CartesianGrid, Tooltip, ResponsiveContainer, Legend,
} from 'recharts';

// Acompanhamento semanal do SAM Patrimônio. As escolas respondem um formulário
// (normalmente às quartas, mas pode ser em outro dia) com a situação de cada
// etapa do processo. Os dados vêm da Edge Function sam-patrimonio-semanal, que
// lê a planilha de respostas do OneDrive (link guardado só em secret).

type Status = 'C' | 'I' | 'NA' | '';
interface Resposta {
  id: string; escola: string; concluidoEm: string; data: string; valores: Status[];
  // Etapas cuja situação foi substituída pela validação da URE: índice → valor que a escola informou.
  originais?: Record<number, Status>;
}
interface Validacao {
  id: string; school_id: string; etapa: string; etapa_chave: string; status: Exclude<Status, ''>;
  observacao: string | null; validado_por_nome: string | null; validado_em: string;
}
interface Payload { etapas: string[]; respostas: Resposta[]; abas?: string[]; abasUa?: string[]; atualizadoEm: string }

const LOTE_ABAS = 10;   // abas de escola por chamada da edge function
const LOTES_PARALELOS = 4;

// Mensagem legível de erro de uma Edge Function (inclui o status HTTP).
async function erroDaFuncao(err: any): Promise<string> {
  const resp: Response | undefined = err?.context;
  const status = resp?.status;
  try { const b = await resp?.clone().json(); if (b?.error) return b.error; } catch { /* corpo não é JSON */ }
  if (status === 546) return 'A leitura da planilha excedeu o limite de processamento do servidor (HTTP 546).';
  if (status === 504) return 'A leitura da planilha demorou demais (HTTP 504). Tente novamente.';
  return status ? `${err?.message ?? 'Erro'} (HTTP ${status})` : (err?.message ?? String(err));
}

interface RespostaCalc extends Resposta {
  completas: number;
  aplicaveis: number;
  pct: number;
  etapaAtual: string | null; // primeira etapa aplicável ainda incompleta
}

type Situacao = 'em_dia' | 'atencao' | 'atrasada' | 'sem_resposta';

interface EscolaResumo {
  chave: string;
  nome: string;
  respostas: RespostaCalc[]; // ordem cronológica
  ultima: RespostaCalc | null;
  anterior: RespostaCalc | null;
  dias: number | null;
  situacao: Situacao;
  porSemana: (RespostaCalc | null)[]; // alinhado a `semanas`
}

const N_SEMANAS = 8;
const DIAS_SEMANA = ['dom', 'seg', 'ter', 'qua', 'qui', 'sex', 'sáb'];

const SITUACAO_INFO: Record<Situacao, { label: string; cls: string }> = {
  em_dia: { label: 'Em dia', cls: 'bg-emerald-50 text-emerald-700 border-emerald-200' },
  atencao: { label: '8–14 dias', cls: 'bg-amber-50 text-amber-700 border-amber-200' },
  atrasada: { label: '+14 dias', cls: 'bg-red-50 text-red-700 border-red-200' },
  sem_resposta: { label: 'Nunca respondeu', cls: 'bg-slate-100 text-slate-600 border-slate-200' },
};

const STATUS_CELL: Record<Status, { txt: string; cls: string }> = {
  C: { txt: 'Completo', cls: 'bg-emerald-100 text-emerald-800' },
  I: { txt: 'Incompleto', cls: 'bg-amber-100 text-amber-800' },
  NA: { txt: 'N/A', cls: 'bg-slate-100 text-slate-400' },
  '': { txt: '—', cls: 'bg-white text-slate-300' },
};

const pad = (n: number) => String(n).padStart(2, '0');
const isoLocal = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const dataLocal = (iso: string) => { const [y, m, d] = iso.slice(0, 10).split('-').map(Number); return new Date(y, m - 1, d); };
const segundaDa = (d: Date) => { const r = new Date(d); r.setDate(r.getDate() + (r.getDay() === 0 ? -6 : 1 - r.getDay())); return r; };
const fmtData = (iso: string) => iso ? `${iso.slice(8, 10)}/${iso.slice(5, 7)}/${iso.slice(0, 4)}` : '—';
const fmtCurta = (iso: string) => `${iso.slice(8, 10)}/${iso.slice(5, 7)}`;
const diaSemana = (iso: string) => DIAS_SEMANA[dataLocal(iso).getDay()];

const chaveEtapa = (s: string) =>
  s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toUpperCase().replace(/\s+/g, ' ').trim();
// timestamptz (UTC) → 'YYYY-MM-DDTHH:mm' no horário local, comparável com concluidoEm.
const localIso = (ts: string) => { const d = new Date(ts); return `${isoLocal(d)}T${pad(d.getHours())}:${pad(d.getMinutes())}`; };

// Aplica as validações da URE: cada uma vale a partir da resposta vigente no
// momento da validação (a última enviada antes dela) e para todas as seguintes.
function aplicarValidacoes(respostas: Resposta[], validacoes: Validacao[], etapas: string[]): Resposta[] {
  if (!validacoes.length) return respostas;
  const out = respostas.map(r => ({ ...r, valores: [...r.valores], originais: { ...(r.originais ?? {}) } }));
  for (const v of validacoes) {
    const i = etapas.findIndex(e => chaveEtapa(e) === v.etapa_chave);
    if (i < 0) continue;
    const quando = localIso(v.validado_em);
    let inicio = 0;
    out.forEach((r, k) => { if (r.concluidoEm <= quando) inicio = k; });
    for (let k = inicio; k < out.length; k++) {
      const r = out[k];
      if (r.valores[i] === v.status) continue;
      r.originais![i] = r.valores[i];
      r.valores[i] = v.status;
    }
  }
  return out;
}

function calcular(r: Resposta, etapas: string[]): RespostaCalc {
  const completas = r.valores.filter(v => v === 'C').length;
  const aplicaveis = r.valores.filter(v => v === 'C' || v === 'I').length;
  const iAtual = r.valores.findIndex(v => v === 'I');
  return {
    ...r,
    completas,
    aplicaveis,
    pct: aplicaveis ? Math.round((completas / aplicaveis) * 100) : 100,
    etapaAtual: iAtual >= 0 ? etapas[iAtual] ?? null : null,
  };
}

function corPct(p: number) {
  if (p >= 80) return 'bg-emerald-500';
  if (p >= 50) return 'bg-lime-500';
  if (p >= 25) return 'bg-amber-500';
  return 'bg-red-500';
}
function corCelulaPct(p: number) {
  if (p >= 80) return 'bg-emerald-100 text-emerald-800';
  if (p >= 50) return 'bg-lime-100 text-lime-800';
  if (p >= 25) return 'bg-amber-100 text-amber-800';
  return 'bg-red-100 text-red-800';
}

export default function AcompanhamentoSamPatrimonio() {
  const [dados, setDados] = useState<Payload | null>(null);
  const [schools, setSchools] = useState<(SheetSchool & { ua_code?: string | null })[]>([]);
  const [aba, setAba] = useState<'formulario' | 'divisoes'>('formulario');
  const [divisoes, setDivisoes] = useState<DivisaoEscola[]>([]);
  const [diagnostico, setDiagnostico] = useState<DiagnosticoDivisoes | undefined>(undefined);
  const [progressoDiv, setProgressoDiv] = useState<{ feitas: number; total: number } | null>(null);
  const [erroDiv, setErroDiv] = useState<string | null>(null);
  const [validacoes, setValidacoes] = useState<Validacao[]>([]);
  const [perfil, setPerfil] = useState<{ id: string; role: string; nome: string } | null>(null);
  const [salvandoVal, setSalvandoVal] = useState<string | null>(null);
  const podeValidar = perfil?.role === 'regional_admin';
  const [loading, setLoading] = useState(true);
  const [erro, setErro] = useState<string | null>(null);
  const [busca, setBusca] = useState('');
  const [filtroSituacao, setFiltroSituacao] = useState<Situacao | ''>('');
  const [ordem, setOrdem] = useState<'nome' | 'ultima' | 'pct'>('ultima');
  const [aberta, setAberta] = useState<string | null>(null);
  // school_manager vê só a própria escola (a edge function já filtra as respostas).
  const [minhaEscolaId, setMinhaEscolaId] = useState<string | null>(null);
  const ehEscola = minhaEscolaId !== null;

  const carregar = async (forcar = false) => {
    setLoading(true);
    setErro(null);
    try {
      const { data: { user } } = await supabase.auth.getUser();
      const [fn, sc, pf, vl] = await Promise.all([
        supabase.functions.invoke('sam-patrimonio-semanal', { body: { forcar, parte: 'formulario' } }),
        (supabase as any).from('schools').select('id, name, ua_code').order('name'),
        user ? (supabase as any).from('profiles').select('role, school_id, full_name').eq('id', user.id).single() : Promise.resolve({ data: null }),
        (supabase as any).from('sam_etapas_validacao').select('*'),
      ]);
      const perfil = pf?.data;
      setMinhaEscolaId(perfil?.role === 'school_manager' && perfil.school_id ? String(perfil.school_id) : null);
      setPerfil(user && perfil ? { id: user.id, role: String(perfil.role), nome: perfil.full_name || user.email || '' } : null);
      setValidacoes(vl?.data || []);
      if (fn.error) throw new Error(await erroDaFuncao(fn.error));
      if ((fn.data as any)?.error) throw new Error((fn.data as any).error);
      const payload = fn.data as Payload;
      setDados(payload);
      setSchools(sc?.data || []);
      carregarDivisoes(payload);
    } catch (e) {
      setErro(e instanceof Error ? e.message : String(e));
    } finally {
      setLoading(false);
    }
  };

  // Abas das escolas (inventário do SAM) em lotes: a planilha é grande demais
  // para uma única chamada da edge function.
  const carregarDivisoes = async (payload: Payload) => {
    const abasUa = payload.abasUa ?? [];
    const lotes: string[][] = [];
    for (let i = 0; i < abasUa.length; i += LOTE_ABAS) lotes.push(abasUa.slice(i, i + LOTE_ABAS));
    setDivisoes([]);
    setErroDiv(null);
    setDiagnostico({ abas: payload.abas ?? [], semColuna: [] });
    setProgressoDiv(lotes.length ? { feitas: 0, total: abasUa.length } : null);
    const erros: string[] = [];
    let proximo = 0;
    const trabalhador = async () => {
      while (proximo < lotes.length) {
        const lote = lotes[proximo++];
        const r = await supabase.functions.invoke('sam-patrimonio-semanal', { body: { parte: 'divisoes', abas: lote } });
        if ((r.error || (r.data as any)?.error) && lote.length > 1) {
          // Lote pesado demais: tenta de novo aba por aba.
          lotes.push(...lote.map(a => [a]));
          continue;
        }
        if (r.error || (r.data as any)?.error) {
          erros.push(`Aba ${lote[0]}: ${r.error ? await erroDaFuncao(r.error) : (r.data as any).error}`);
        } else {
          const d = r.data as { divisoes: DivisaoEscola[]; semColuna: DiagnosticoDivisoes['semColuna'] };
          setDivisoes(v => [...v, ...d.divisoes]);
          setDiagnostico(v => ({ abas: v?.abas ?? [], semColuna: [...(v?.semColuna ?? []), ...d.semColuna] }));
        }
        setProgressoDiv(p => (p ? { ...p, feitas: Math.min(p.total, p.feitas + lote.length) } : p));
      }
    };
    await Promise.all(Array.from({ length: Math.min(LOTES_PARALELOS, lotes.length) }, trabalhador));
    setProgressoDiv(null);
    if (erros.length) setErroDiv(erros.join(' · '));
  };

  useEffect(() => { carregar(); }, []);

  const etapas = dados?.etapas ?? [];
  const hoje = useMemo(() => { const d = new Date(); d.setHours(0, 0, 0, 0); return d; }, []);

  // Últimas N semanas (segunda a domingo), da mais antiga para a atual.
  const semanas = useMemo(() => {
    const seg = segundaDa(hoje);
    return Array.from({ length: N_SEMANAS }, (_, k) => {
      const ini = new Date(seg); ini.setDate(seg.getDate() - (N_SEMANAS - 1 - k) * 7);
      const fim = new Date(ini); fim.setDate(ini.getDate() + 6);
      return { ini: isoLocal(ini), fim: isoLocal(fim), label: fmtCurta(isoLocal(ini)) };
    });
  }, [hoje]);

  const escolas = useMemo<EscolaResumo[]>(() => {
    if (!dados) return [];
    const grupos = new Map<string, { nome: string; respostas: RespostaCalc[] }>();
    for (const r of dados.respostas) {
      const match = matchSchool(r.escola, schools);
      const chave = match ? `id:${match.id}` : `nm:${normalizeForMatch(r.escola)}`;
      if (!grupos.has(chave)) grupos.set(chave, { nome: match?.name ?? r.escola, respostas: [] });
      grupos.get(chave)!.respostas.push(r as RespostaCalc);
    }
    // Escolas cadastradas que nunca responderam.
    for (const s of schools) {
      if (ehEscola && String(s.id) !== minhaEscolaId) continue;
      if (!grupos.has(`id:${s.id}`)) grupos.set(`id:${s.id}`, { nome: s.name, respostas: [] });
    }

    return Array.from(grupos.entries()).map(([chave, g]) => {
      const ordenadas = g.respostas.sort((a, b) => a.concluidoEm.localeCompare(b.concluidoEm));
      const vals = chave.startsWith('id:') ? validacoes.filter(v => `id:${v.school_id}` === chave) : [];
      const respostas = aplicarValidacoes(ordenadas, vals, dados.etapas).map(r => calcular(r, dados.etapas));
      const ultima = respostas[respostas.length - 1] ?? null;
      const anterior = respostas[respostas.length - 2] ?? null;
      const dias = ultima ? Math.round((hoje.getTime() - dataLocal(ultima.concluidoEm).getTime()) / 86400000) : null;
      const situacao: Situacao = dias === null ? 'sem_resposta' : dias <= 7 ? 'em_dia' : dias <= 14 ? 'atencao' : 'atrasada';
      const porSemana = semanas.map(w => {
        const daSemana = respostas.filter(r => r.concluidoEm.slice(0, 10) >= w.ini && r.concluidoEm.slice(0, 10) <= w.fim);
        return daSemana[daSemana.length - 1] ?? null;
      });
      return { chave, nome: g.nome, respostas, ultima, anterior, dias, situacao, porSemana };
    });
  }, [dados, schools, semanas, hoje, ehEscola, minhaEscolaId, validacoes]);

  const comResposta = useMemo(() => escolas.filter(e => e.ultima), [escolas]);

  const kpis = useMemo(() => {
    const semanaAtual = semanas[semanas.length - 1];
    const naSemana = comResposta.filter(e => e.ultima!.concluidoEm.slice(0, 10) >= semanaAtual.ini).length;
    const media = comResposta.length ? Math.round(comResposta.reduce((s, e) => s + e.ultima!.pct, 0) / comResposta.length) : 0;
    return {
      responderam: comResposta.length,
      total: escolas.length,
      naSemana,
      atrasadas: escolas.filter(e => e.situacao === 'atrasada' || e.situacao === 'atencao').length,
      nunca: escolas.filter(e => e.situacao === 'sem_resposta').length,
      media,
      concluidas: comResposta.filter(e => e.ultima!.pct === 100).length,
    };
  }, [escolas, comResposta, semanas]);

  // Evolução da rede: por semana, nº de respostas e média de conclusão
  // considerando a última resposta de cada escola até o fim daquela semana.
  const evolucao = useMemo(() => semanas.map(w => {
    let soma = 0, n = 0, respostas = 0;
    for (const e of comResposta) {
      const ate = e.respostas.filter(r => r.concluidoEm.slice(0, 10) <= w.fim);
      if (ate.length) { soma += ate[ate.length - 1].pct; n++; }
      respostas += e.respostas.filter(r => r.concluidoEm.slice(0, 10) >= w.ini && r.concluidoEm.slice(0, 10) <= w.fim).length;
    }
    return { semana: w.label, respostas, media: n ? Math.round(soma / n) : null };
  }), [semanas, comResposta]);

  // Situação de cada etapa na última resposta de cada escola.
  const porEtapa = useMemo(() => etapas.map((et, i) => {
    const c = { etapa: et, Completo: 0, Incompleto: 0, 'Não se aplica': 0 };
    for (const e of comResposta) {
      const v = e.ultima!.valores[i];
      if (v === 'C') c.Completo++; else if (v === 'I') c.Incompleto++; else if (v === 'NA') c['Não se aplica']++;
    }
    return c;
  }), [etapas, comResposta]);

  const lista = useMemo(() => {
    const q = normalizeForMatch(busca);
    const l = escolas.filter(e =>
      (!q || normalizeForMatch(e.nome).includes(q)) && (!filtroSituacao || e.situacao === filtroSituacao));
    return l.sort((a, b) => {
      if (ordem === 'nome') return a.nome.localeCompare(b.nome);
      if (ordem === 'pct') return (a.ultima?.pct ?? -1) - (b.ultima?.pct ?? -1) || a.nome.localeCompare(b.nome);
      // 'ultima': quem está há mais tempo sem responder primeiro.
      return (b.dias ?? 9999) - (a.dias ?? 9999) || a.nome.localeCompare(b.nome);
    });
  }, [escolas, busca, filtroSituacao, ordem]);

  const minha = ehEscola ? escolas[0] ?? null : null;

  // Validação da URE (regional_admin) de uma etapa: '' remove a validação.
  const validarEtapa = async (schoolId: string, etapa: string, status: Status, observacao?: string | null) => {
    const etapa_chave = chaveEtapa(etapa);
    const k = `${schoolId}|${etapa_chave}`;
    setSalvandoVal(k);
    try {
      if (!status) {
        const { error } = await (supabase as any).from('sam_etapas_validacao').delete().eq('school_id', schoolId).eq('etapa_chave', etapa_chave);
        if (error) throw error;
        setValidacoes(vs => vs.filter(v => !(v.school_id === schoolId && v.etapa_chave === etapa_chave)));
      } else {
        const atual = validacoes.find(v => v.school_id === schoolId && v.etapa_chave === etapa_chave);
        const mudouStatus = !atual || atual.status !== status;
        const { data, error } = await (supabase as any).from('sam_etapas_validacao').upsert({
          school_id: schoolId, etapa, etapa_chave, status,
          observacao: observacao !== undefined ? observacao : atual?.observacao ?? null,
          validado_por: perfil?.id ?? null, validado_por_nome: perfil?.nome ?? null,
          // Só "reinicia" a data quando muda a situação; editar a observação não mexe no histórico.
          validado_em: mudouStatus ? new Date().toISOString() : atual!.validado_em,
        }, { onConflict: 'school_id,etapa_chave' }).select().single();
        if (error) throw error;
        setValidacoes(vs => [...vs.filter(v => v.id !== data.id && !(v.school_id === schoolId && v.etapa_chave === etapa_chave)), data]);
      }
    } catch (e) {
      alert(`Não foi possível salvar a validação: ${e instanceof Error ? e.message : (e as any)?.message ?? e}`);
    } finally {
      setSalvandoVal(null);
    }
  };

  // PDF de evolução da escola (para enviar por e-mail).
  const uaNorm = (s: unknown) => String(s ?? '').replace(/\D/g, '').replace(/^0+(?=\d)/, '');
  const gerarPdf = (e: EscolaResumo) => {
    const school = e.chave.startsWith('id:') ? schools.find(s => `id:${s.id}` === e.chave) : undefined;
    const ua = uaNorm(school?.ua_code);
    const divisao = ua ? divisoes.find(d => d.ua === ua) ?? null : null;
    gerarEvolucaoSamPdf({ escola: e.nome, ua: school?.ua_code ?? null, etapas, respostas: e.respostas, divisao });
  };
  useEffect(() => { if (minha?.ultima) setAberta(minha.chave); }, [minha?.chave, minha?.ultima]);

  if (loading && !dados) {
    return (
      <div className="flex items-center justify-center h-64 text-slate-500 gap-2">
        <Loader2 className="animate-spin" size={20} /> Carregando respostas do formulário…
      </div>
    );
  }

  return (
    <div className="p-4 md:p-6 space-y-6 max-w-7xl mx-auto">
      <div className="flex items-center justify-between flex-wrap gap-3">
        <div>
          <h1 className="text-2xl font-bold text-slate-800 flex items-center gap-2">
            <ClipboardCheck className="text-blue-600" size={28} />
            Acompanhamento SAM Patrimônio (Semanal)
          </h1>
          <p className="text-slate-500 text-sm mt-1">
            {ehEscola
              ? 'Evolução da sua escola nas etapas do processo, conforme o formulário semanal (normalmente às quartas)'
              : 'Etapa do processo em que cada escola está, conforme o formulário semanal (normalmente às quartas)'}
            {dados?.atualizadoEm && <> · lido em {new Date(dados.atualizadoEm).toLocaleString('pt-BR')}</>}
          </p>
        </div>
        <div className="flex items-center gap-2">
        {ehEscola && minha && (
          <button
            onClick={() => gerarPdf(minha)}
            className="flex items-center gap-2 px-3 py-2 text-white bg-blue-600 rounded-lg hover:bg-blue-700 transition-colors text-sm"
          >
            <FileDown size={16} /> PDF da evolução
          </button>
        )}
        <button
          onClick={() => carregar(true)}
          disabled={loading}
          className="flex items-center gap-2 px-3 py-2 text-slate-600 border border-slate-200 rounded-lg hover:bg-slate-50 transition-colors text-sm disabled:opacity-50"
        >
          <RefreshCw size={16} className={loading ? 'animate-spin' : ''} />
          Atualizar
        </button>
        </div>
      </div>

      {erro && (
        <div className="p-4 rounded-xl border border-red-200 bg-red-50 text-red-700 text-sm flex items-start gap-2">
          <AlertTriangle size={18} className="shrink-0 mt-0.5" /> {erro}
        </div>
      )}

      {dados && (
        <div className="flex gap-1 border-b border-slate-200">
          {([
            { id: 'formulario', label: 'Formulário semanal', icon: <ClipboardCheck size={16} /> },
            { id: 'divisoes', label: 'Alocação por divisão', icon: <Boxes size={16} /> },
          ] as const).map(t => (
            <button
              key={t.id}
              onClick={() => setAba(t.id)}
              className={`flex items-center gap-2 px-4 py-2 text-sm font-medium border-b-2 -mb-px transition-colors ${aba === t.id ? 'border-blue-600 text-blue-700' : 'border-transparent text-slate-500 hover:text-slate-700'}`}
            >
              {t.icon} {t.label}
            </button>
          ))}
        </div>
      )}

      {dados && aba === 'divisoes' && progressoDiv && (
        <div className="p-3 rounded-xl border border-blue-200 bg-blue-50 text-blue-700 text-sm flex items-center gap-2">
          <Loader2 size={16} className="animate-spin" /> Lendo as abas das escolas… {progressoDiv.feitas}/{progressoDiv.total}
        </div>
      )}
      {dados && aba === 'divisoes' && erroDiv && (
        <div className="p-3 rounded-xl border border-red-200 bg-red-50 text-red-700 text-sm flex items-start gap-2">
          <AlertTriangle size={16} className="shrink-0 mt-0.5" /> Algumas abas não puderam ser lidas: {erroDiv}
        </div>
      )}
      {dados && aba === 'divisoes' && (
        <SamDivisoesPanel
          divisoes={divisoes}
          schools={ehEscola ? schools.filter(s => String(s.id) === minhaEscolaId) : schools}
          ehEscola={ehEscola}
          diagnostico={diagnostico}
          lidoEm={dados.atualizadoEm}
          carregando={!!progressoDiv}
        />
      )}

      {dados && aba === 'formulario' && (
        <>
          <div className="grid grid-cols-2 md:grid-cols-5 gap-4">
            {(ehEscola ? [
              { label: 'Última resposta', value: minha?.ultima ? fmtData(minha.ultima.concluidoEm) : '—', icon: <CalendarDays size={20} className="text-emerald-600" />, bg: 'bg-emerald-50' },
              { label: 'Dias desde a última resposta', value: minha?.dias ?? '—', icon: <Clock size={20} className="text-amber-600" />, bg: 'bg-amber-50' },
              { label: 'Conclusão atual', value: minha?.ultima ? `${minha.ultima.pct}%` : '—', icon: <TrendingUp size={20} className="text-blue-600" />, bg: 'bg-blue-50' },
              { label: 'Etapas concluídas', value: minha?.ultima ? `${minha.ultima.completas}/${minha.ultima.aplicaveis}` : '—', icon: <CheckCircle2 size={20} className="text-teal-600" />, bg: 'bg-teal-50' },
              { label: 'Respostas enviadas', value: minha?.respostas.length ?? 0, icon: <School size={20} className="text-violet-600" />, bg: 'bg-violet-50' },
            ] : [
              { label: 'Escolas que já responderam', value: `${kpis.responderam}/${kpis.total}`, icon: <School size={20} className="text-violet-600" />, bg: 'bg-violet-50' },
              { label: 'Responderam nesta semana', value: kpis.naSemana, icon: <CalendarDays size={20} className="text-emerald-600" />, bg: 'bg-emerald-50' },
              { label: 'Sem resposta há +7 dias', value: kpis.atrasadas, icon: <Clock size={20} className="text-amber-600" />, bg: 'bg-amber-50' },
              { label: 'Conclusão média', value: `${kpis.media}%`, icon: <TrendingUp size={20} className="text-blue-600" />, bg: 'bg-blue-50' },
              { label: 'Todas etapas concluídas', value: kpis.concluidas, icon: <CheckCircle2 size={20} className="text-teal-600" />, bg: 'bg-teal-50' },
            ]).map(c => (
              <div key={c.label} className="bg-white rounded-xl border border-slate-100 shadow-sm p-4">
                <div className="flex items-center gap-3">
                  <div className={`p-2 rounded-lg ${c.bg}`}>{c.icon}</div>
                  <div>
                    <p className="text-2xl font-bold text-slate-800">{c.value}</p>
                    <p className="text-xs text-slate-500">{c.label}</p>
                  </div>
                </div>
              </div>
            ))}
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            <div className="bg-white rounded-xl border border-slate-100 shadow-sm p-4">
              <h2 className="font-semibold text-slate-700 mb-1">{ehEscola ? 'Evolução semanal da escola' : 'Evolução semanal da rede'}</h2>
              <p className="text-xs text-slate-400 mb-3">
                {ehEscola
                  ? 'Barras: respostas enviadas na semana · Linha: % de conclusão (última resposta até a semana)'
                  : 'Barras: respostas recebidas na semana · Linha: conclusão média (última resposta de cada escola até a semana)'}
              </p>
              <ResponsiveContainer width="100%" height={260}>
                <ComposedChart data={evolucao}>
                  <CartesianGrid strokeDasharray="3 3" stroke="#f1f5f9" />
                  <XAxis dataKey="semana" tick={{ fontSize: 11 }} />
                  <YAxis yAxisId="r" allowDecimals={false} tick={{ fontSize: 11 }} />
                  <YAxis yAxisId="p" orientation="right" domain={[0, 100]} unit="%" tick={{ fontSize: 11 }} />
                  <Tooltip formatter={(v: any, n: any) => (String(n).startsWith('Conclusão') ? `${v}%` : v)} labelFormatter={l => `Semana de ${l}`} />
                  <Legend wrapperStyle={{ fontSize: 12 }} />
                  <Bar yAxisId="r" dataKey="respostas" name="Respostas" fill="#93c5fd" radius={[4, 4, 0, 0]} />
                  <Line yAxisId="p" dataKey="media" name={ehEscola ? 'Conclusão' : 'Conclusão média'} stroke="#2563eb" strokeWidth={2} connectNulls dot={{ r: 3 }} />
                </ComposedChart>
              </ResponsiveContainer>
            </div>

            <div className="bg-white rounded-xl border border-slate-100 shadow-sm p-4">
              <h2 className="font-semibold text-slate-700 mb-1">Situação por etapa</h2>
              <p className="text-xs text-slate-400 mb-3">{ehEscola ? 'Última resposta da escola' : 'Última resposta de cada escola'}</p>
              <ResponsiveContainer width="100%" height={Math.max(260, etapas.length * 22)}>
                <BarChart data={porEtapa} layout="vertical" margin={{ left: 10 }}>
                  <CartesianGrid strokeDasharray="3 3" stroke="#f1f5f9" />
                  <XAxis type="number" allowDecimals={false} tick={{ fontSize: 11 }} />
                  <YAxis type="category" dataKey="etapa" width={190} tick={{ fontSize: 9 }} interval={0} />
                  <Tooltip />
                  <Legend wrapperStyle={{ fontSize: 12 }} />
                  <Bar dataKey="Completo" stackId="a" fill="#10b981" />
                  <Bar dataKey="Incompleto" stackId="a" fill="#f59e0b" />
                  <Bar dataKey="Não se aplica" stackId="a" fill="#cbd5e1" />
                </BarChart>
              </ResponsiveContainer>
            </div>
          </div>

          <div className="bg-white rounded-xl border border-slate-100 shadow-sm">
            <div className="p-4 border-b border-slate-100 flex flex-wrap gap-3 items-center">
              <h2 className="font-semibold text-slate-700 mr-auto">{ehEscola ? 'Sua escola' : 'Situação por escola'}</h2>
              {!ehEscola && (<>
              <div className="relative">
                <Search size={16} className="absolute left-2.5 top-1/2 -translate-y-1/2 text-slate-400" />
                <input
                  value={busca}
                  onChange={e => setBusca(e.target.value)}
                  placeholder="Buscar escola…"
                  className="pl-8 pr-3 py-2 border border-slate-200 rounded-lg text-sm w-56"
                />
              </div>
              <select value={filtroSituacao} onChange={e => setFiltroSituacao(e.target.value as Situacao | '')} className="px-3 py-2 border border-slate-200 rounded-lg text-sm">
                <option value="">Todas as situações</option>
                <option value="em_dia">Em dia (≤ 7 dias)</option>
                <option value="atencao">Sem resposta 8–14 dias</option>
                <option value="atrasada">Sem resposta +14 dias</option>
                <option value="sem_resposta">Nunca respondeu ({kpis.nunca})</option>
              </select>
              <select value={ordem} onChange={e => setOrdem(e.target.value as typeof ordem)} className="px-3 py-2 border border-slate-200 rounded-lg text-sm">
                <option value="ultima">Mais tempo sem responder</option>
                <option value="pct">Menor % de conclusão</option>
                <option value="nome">Nome</option>
              </select>
              </>)}
            </div>

            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead className="bg-slate-50 text-slate-500 text-xs uppercase">
                  <tr>
                    <th className="text-left px-4 py-2">Escola</th>
                    <th className="text-left px-3 py-2">Última resposta</th>
                    <th className="text-left px-3 py-2">Etapa atual</th>
                    <th className="text-left px-3 py-2 w-40">Conclusão</th>
                    <th className="text-center px-2 py-2">Variação</th>
                    {semanas.map(w => (
                      <th key={w.ini} className="text-center px-1 py-2 font-medium normal-case" title={`Semana de ${fmtData(w.ini)} a ${fmtData(w.fim)}`}>{w.label}</th>
                    ))}
                    <th className="text-center px-2 py-2">PDF</th>
                  </tr>
                </thead>
                <tbody>
                  {lista.map(e => {
                    const delta = e.ultima && e.anterior ? e.ultima.pct - e.anterior.pct : null;
                    const expandida = aberta === e.chave;
                    return (
                      <Fragment key={e.chave}>
                        <tr
                          className={`border-t border-slate-100 ${e.ultima ? 'cursor-pointer hover:bg-slate-50' : ''} ${expandida ? 'bg-blue-50/40' : ''}`}
                          onClick={() => e.ultima && setAberta(expandida ? null : e.chave)}
                        >
                          <td className="px-4 py-2.5 font-medium text-slate-700">
                            <div className="flex items-center gap-1.5">
                              {e.ultima ? (expandida ? <ChevronDown size={14} /> : <ChevronRight size={14} />) : <span className="w-3.5" />}
                              {e.nome}
                            </div>
                          </td>
                          <td className="px-3 py-2.5 whitespace-nowrap">
                            {e.ultima ? (
                              <div>
                                <span className="text-slate-700">{fmtData(e.ultima.concluidoEm)}</span>
                                <span className="text-slate-400 text-xs"> ({diaSemana(e.ultima.concluidoEm)})</span>
                              </div>
                            ) : null}
                            <span className={`inline-block mt-0.5 px-2 py-0.5 rounded-full text-[10px] font-semibold border ${SITUACAO_INFO[e.situacao].cls}`}>
                              {e.dias === null ? SITUACAO_INFO.sem_resposta.label : e.dias === 0 ? 'hoje' : `há ${e.dias} dia${e.dias > 1 ? 's' : ''}`}
                            </span>
                          </td>
                          <td className="px-3 py-2.5 text-xs text-slate-600 max-w-[220px]">
                            {e.ultima ? (e.ultima.etapaAtual ?? <span className="text-emerald-700 font-semibold">Todas concluídas</span>) : '—'}
                          </td>
                          <td className="px-3 py-2.5">
                            {e.ultima && (
                              <div className="flex items-center gap-2">
                                <div className="flex-1 h-2 bg-slate-100 rounded-full overflow-hidden">
                                  <div className={`h-full ${corPct(e.ultima.pct)}`} style={{ width: `${e.ultima.pct}%` }} />
                                </div>
                                <span className="text-xs font-semibold text-slate-700 w-16 text-right">
                                  {e.ultima.pct}% <span className="text-slate-400 font-normal">{e.ultima.completas}/{e.ultima.aplicaveis}</span>
                                </span>
                              </div>
                            )}
                          </td>
                          <td className="px-2 py-2.5 text-center">
                            {delta === null ? <span className="text-slate-300">—</span> : delta > 0 ? (
                              <span className="inline-flex items-center gap-0.5 text-emerald-600 text-xs font-semibold"><TrendingUp size={14} />+{delta}</span>
                            ) : delta < 0 ? (
                              <span className="inline-flex items-center gap-0.5 text-red-600 text-xs font-semibold"><TrendingDown size={14} />{delta}</span>
                            ) : (
                              <span className="inline-flex items-center text-slate-400"><Minus size={14} /></span>
                            )}
                          </td>
                          {e.porSemana.map((r, i) => (
                            <td key={semanas[i].ini} className="px-1 py-2.5 text-center">
                              {r ? (
                                <span
                                  className={`inline-block min-w-[38px] px-1 py-0.5 rounded text-[11px] font-semibold ${corCelulaPct(r.pct)}`}
                                  title={`Respondeu em ${fmtData(r.concluidoEm)} (${diaSemana(r.concluidoEm)}) · ${r.completas}/${r.aplicaveis} etapas`}
                                >
                                  {r.pct}%
                                </span>
                              ) : (
                                <span className="inline-block min-w-[38px] py-0.5 rounded text-[11px] text-slate-300 bg-slate-50" title="Não respondeu nesta semana">—</span>
                              )}
                            </td>
                          ))}
                          <td className="px-2 py-2.5 text-center">
                            <button
                              onClick={ev => { ev.stopPropagation(); gerarPdf(e); }}
                              title="Gerar PDF da evolução da escola (para enviar por e-mail)"
                              className="p-1.5 rounded-lg text-blue-600 hover:bg-blue-50"
                            >
                              <FileDown size={16} />
                            </button>
                          </td>
                        </tr>
                        {expandida && (
                          <tr className="bg-slate-50/60">
                            <td colSpan={6 + semanas.length} className="px-4 py-3">
                              <p className="text-xs text-slate-500 mb-2">Histórico de respostas da escola ({e.respostas.length})</p>
                              <div className="overflow-x-auto">
                                <table className="text-[11px] border-separate border-spacing-0.5">
                                  <thead>
                                    <tr>
                                      <th className="text-left px-2 py-1 text-slate-500 font-medium">Etapa</th>
                                      {e.respostas.map(r => (
                                        <th key={r.id} className="px-2 py-1 text-slate-500 font-medium whitespace-nowrap">
                                          {fmtCurta(r.concluidoEm)} <span className="text-slate-400">({diaSemana(r.concluidoEm)})</span>
                                        </th>
                                      ))}
                                      <th className="px-2 py-1 text-slate-500 font-medium whitespace-nowrap text-left">Validação URE</th>
                                    </tr>
                                  </thead>
                                  <tbody>
                                    {etapas.map((et, i) => {
                                      const schoolId = e.chave.startsWith('id:') ? e.chave.slice(3) : null;
                                      const val = schoolId ? validacoes.find(v => v.school_id === schoolId && v.etapa_chave === chaveEtapa(et)) : undefined;
                                      const salvando = salvandoVal === `${schoolId}|${chaveEtapa(et)}`;
                                      return (
                                      <tr key={et}>
                                        <td className="px-2 py-1 text-slate-600 whitespace-nowrap">{et}</td>
                                        {e.respostas.map(r => {
                                          const s = STATUS_CELL[r.valores[i] ?? ''];
                                          const orig = r.originais?.[i];
                                          return (
                                            <td
                                              key={r.id}
                                              className={`px-2 py-1 text-center rounded ${s.cls} ${orig !== undefined ? 'ring-2 ring-inset ring-blue-400' : ''}`}
                                              title={orig !== undefined ? `Escola informou: ${STATUS_CELL[orig].txt} · validado pela URE${val?.validado_por_nome ? ` (${val.validado_por_nome})` : ''}` : undefined}
                                            >
                                              {s.txt}{orig !== undefined && <span className="ml-0.5 text-blue-600 font-bold">✓</span>}
                                            </td>
                                          );
                                        })}
                                        <td className="px-2 py-1 whitespace-nowrap" onClick={ev => ev.stopPropagation()}>
                                          {podeValidar && schoolId ? (
                                            <div className="flex items-center gap-1">
                                              <select
                                                value={val?.status ?? ''}
                                                disabled={salvando}
                                                onChange={ev => validarEtapa(schoolId, et, ev.target.value as Status)}
                                                className={`border rounded px-1 py-0.5 text-[11px] ${val ? 'border-blue-400 bg-blue-50 text-blue-800 font-semibold' : 'border-slate-200 text-slate-500'}`}
                                                title={val ? `Validado por ${val.validado_por_nome ?? '—'} em ${new Date(val.validado_em).toLocaleString('pt-BR')}` : 'Validar a situação desta etapa (prevalece sobre a resposta da escola)'}
                                              >
                                                <option value="">Conforme a escola</option>
                                                <option value="C">Completo (URE)</option>
                                                <option value="I">Incompleto (URE)</option>
                                                <option value="NA">Não se aplica (URE)</option>
                                              </select>
                                              {val && (
                                                <input
                                                  key={`${val.id}-${val.observacao ?? ''}`}
                                                  defaultValue={val.observacao ?? ''}
                                                  placeholder="Observação…"
                                                  disabled={salvando}
                                                  onBlur={ev => { if (ev.target.value.trim() !== (val.observacao ?? '')) validarEtapa(schoolId, et, val.status, ev.target.value.trim() || null); }}
                                                  className="border border-slate-200 rounded px-1 py-0.5 text-[11px] w-40"
                                                />
                                              )}
                                              {salvando && <Loader2 size={12} className="animate-spin text-slate-400" />}
                                            </div>
                                          ) : val ? (
                                            <span
                                              className="inline-block px-1.5 py-0.5 rounded bg-blue-50 text-blue-800 font-semibold border border-blue-200"
                                              title={`${val.validado_por_nome ?? 'URE'} em ${new Date(val.validado_em).toLocaleString('pt-BR')}${val.observacao ? ` · ${val.observacao}` : ''}`}
                                            >
                                              {STATUS_CELL[val.status].txt} (URE){val.observacao ? ` · ${val.observacao}` : ''}
                                            </span>
                                          ) : <span className="text-slate-300">—</span>}
                                        </td>
                                      </tr>
                                      );
                                    })}
                                    <tr>
                                      <td className="px-2 py-1 font-semibold text-slate-700">Conclusão</td>
                                      {e.respostas.map(r => (
                                        <td key={r.id} className="px-2 py-1 text-center font-semibold text-slate-700">{r.pct}%</td>
                                      ))}
                                      <td />
                                    </tr>
                                  </tbody>
                                </table>
                              </div>
                            </td>
                          </tr>
                        )}
                      </Fragment>
                    );
                  })}
                  {!lista.length && (
                    <tr><td colSpan={6 + semanas.length} className="px-4 py-8 text-center text-slate-400">Nenhuma escola encontrada.</td></tr>
                  )}
                </tbody>
              </table>
            </div>
            <p className="px-4 py-3 text-xs text-slate-400 border-t border-slate-100">
              Conclusão = etapas completas ÷ etapas aplicáveis (exclui "Não se aplica"). Etapa atual = primeira etapa ainda incompleta, na ordem do formulário.
              Semanas de segunda a domingo; se a escola respondeu mais de uma vez na semana, vale a última resposta.
              Células com ✓ foram validadas pela URE: a validação prevalece sobre a resposta da escola a partir da resposta vigente na data da validação.
            </p>
          </div>
        </>
      )}
    </div>
  );
}
