import { useEffect, useMemo, useState, type ReactNode } from 'react';
import Papa from 'papaparse';
import { supabase } from '../lib/supabase';
import { fetchObrasSheet, normalizeStatus } from '../lib/obrasSheet';
import { fetchManejoFromSheet, normalizeName, matchNames, determinarStatus } from '../lib/manejoArboreo';
import {
  Waves, Ticket, Phone, Mail, HardHat, ClipboardCheck, ShieldCheck, Package,
  ShieldAlert, ArrowRightLeft, Truck, Award, Flame, TreeDeciduous, Calendar,
  AlertTriangle, CheckCircle2, ChevronRight, Loader2, LayoutGrid, RefreshCw,
} from 'lucide-react';

// Resumo geral da unidade para o gestor escolar (school_manager).
// Tudo é lido com a sessão do próprio usuário (RLS do Supabase) e as planilhas
// externas vêm apenas de variáveis de ambiente — nenhum endereço, chave ou
// identificador sensível fica no código.

type Tom = 'ok' | 'atencao' | 'critico' | 'neutro';

interface Tile {
  key: string;
  titulo: string;
  icon: ReactNode;
  valor: string;
  legenda: string;
  detalhes: string[];
  tom: Tom;
  page?: string;
  erro?: boolean;
}

interface Alerta {
  texto: string;
  tom: 'atencao' | 'critico';
  page?: string;
}

interface Evento {
  id: string;
  title: string;
  date: string;
  time: string | null;
}

export interface PendenciaAguaEscola {
  months: { year: number; month: number; missingDays: number }[];
  totalMissingDays: number;
}

interface Props {
  schoolId: string;
  schoolName: string;
  hasElevator: boolean;
  fdeCode: string | null;
  pendenciaAgua: PendenciaAguaEscola | null;
  loadingPendenciaAgua: boolean;
  onNavigate?: (page: string) => void;
}

// Fiscalização de Serviços Terceirizados ainda em homologação com a equipe da URE:
// fica fora do resumo do gestor até ser liberada. Basta trocar para true.
const MOSTRAR_FISCALIZACAO = false;

const AVCB_CSV_URL = import.meta.env.VITE_AVCB_SHEET_CSV_URL as string | undefined;
const MESES = ['Jan', 'Fev', 'Mar', 'Abr', 'Mai', 'Jun', 'Jul', 'Ago', 'Set', 'Out', 'Nov', 'Dez'];
const TICKET_ABERTO = ['ABERTO', 'EM_ANDAMENTO', 'AGUARDANDO_ESCOLA'];

const hojeYMD = () => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};

const fmtData = (iso: string | null | undefined) => {
  if (!iso) return '—';
  const [y, m, d] = iso.split('T')[0].split('-');
  if (!y || !m || !d) return iso;
  return `${d}/${m}/${y}`;
};

const diasAte = (iso: string | null | undefined): number | null => {
  if (!iso) return null;
  const alvo = new Date(iso.split('T')[0] + 'T00:00:00');
  if (isNaN(alvo.getTime())) return null;
  const hoje = new Date(); hoje.setHours(0, 0, 0, 0);
  return Math.ceil((alvo.getTime() - hoje.getTime()) / 86400000);
};

const plural = (n: number, s: string, p: string) => `${n} ${n === 1 ? s : p}`;

const normCampo = (v: unknown) => String(v ?? '').toLowerCase().normalize('NFD')
  .replace(/[̀-ͯ]/g, '').replace(/_/g, '').replace(/\s+/g, '').trim();
const soDigitos = (v: unknown) => String(v ?? '').replace(/\D/g, '');

function carregarAvcb(fdeCode: string): Promise<Record<string, string> | null> {
  return new Promise((resolve, reject) => {
    if (!AVCB_CSV_URL) { resolve(null); return; }
    Papa.parse(AVCB_CSV_URL, {
      download: true, header: true, skipEmptyLines: true, transformHeader: normCampo,
      complete: (res) => {
        const alvo = soDigitos(fdeCode);
        const linha = (res.data as Record<string, string>[]).find(r =>
          soDigitos(r.codigofde || r.codigo || r.fde || r.codigoescola || r.codigodaescola) === alvo);
        resolve(linha || null);
      },
      error: (e) => reject(e),
    });
  });
}

export function ResumoEscola({
  schoolId, schoolName, hasElevator, fdeCode, pendenciaAgua, loadingPendenciaAgua, onNavigate,
}: Props) {
  const [tiles, setTiles] = useState<Tile[]>([]);
  const [eventos, setEventos] = useState<Evento[]>([]);
  const [loading, setLoading] = useState(true);
  const [atualizadoEm, setAtualizadoEm] = useState<Date | null>(null);

  useEffect(() => { carregar(); /* eslint-disable-next-line react-hooks/exhaustive-deps */ }, [schoolId]);

  async function carregar() {
    setLoading(true);
    const sb = supabase as any;
    const agora = new Date();
    const ano = agora.getFullYear();
    const inicioMes = new Date(ano, agora.getMonth(), 1).toISOString().split('T')[0];
    const inicioAno = new Date(ano, 0, 1).toISOString();
    const hoje = hojeYMD();

    const [
      agua, isencao, chamados, chamadosElev, demandas, fisc, zel, processos, furtos,
      remanOfertados, remanInteresse, ocorrencias, selos, manejoDb, agenda, obras, manejoSheet, avcb,
    ] = await Promise.allSettled([
      sb.from('consumo_agua').select('date, consumption_diff, limit_exceeded').eq('school_id', schoolId).gte('date', inicioMes),
      sb.from('school_water_exemptions').select('start_date, end_date').eq('school_id', schoolId).is('end_date', null),
      sb.from('internal_tickets').select('status').eq('school_id', schoolId).in('status', TICKET_ABERTO),
      hasElevator
        ? sb.from('chamados_telefonicos').select('status').eq('escola_id', schoolId).neq('status', 'CONCLUIDO')
        : Promise.resolve({ data: [] }),
      sb.from('demands').select('title, deadline, status').eq('school_id', schoolId).eq('status', 'PENDENTE').order('deadline', { ascending: true }),
      MOSTRAR_FISCALIZACAO
        ? sb.from('monitoring_submissions').select('rating, is_completed, is_dispensed').eq('school_id', schoolId)
        : Promise.resolve({ data: [] }),
      sb.from('zeladorias').select('ocupada, ate').eq('school_id', schoolId).maybeSingle(),
      sb.from('asset_processes').select('status').eq('school_id', schoolId).neq('status', 'CONCLUÍDO'),
      sb.from('processos_furtos').select('situacao').eq('escola_id', schoolId).neq('situacao', 'Concluído'),
      sb.from('inventory_items').select('id', { count: 'exact', head: true }).eq('school_id', schoolId).eq('status', 'DISPONÍVEL'),
      sb.from('inventory_items').select('id', { count: 'exact', head: true }).eq('interested_school_id', schoolId).eq('status', 'INTERESSE_SOLICITADO'),
      sb.from('occurrences').select('type, created_at').eq('school_id', schoolId).gte('created_at', inicioAno).order('created_at', { ascending: false }),
      sb.from('selos_escolas').select('id', { count: 'exact', head: true }).eq('school_id', schoolId).eq('ano', ano),
      sb.from('manejo_arboreo').select('validade_autorizacao, nao_se_aplica').eq('escola_id', schoolId).maybeSingle(),
      sb.from('meetings').select('id, title, date, time').eq('school_id', schoolId).gte('date', hoje)
        .order('date', { ascending: true }).order('time', { ascending: true }).limit(5),
      fetchObrasSheet([{ id: schoolId, name: schoolName }]),
      fetchManejoFromSheet(),
      fdeCode ? carregarAvcb(fdeCode) : Promise.resolve(null),
    ]);

    // Extrai `data` (ou `count`) de uma consulta; null quando falhou.
    const dados = (r: PromiseSettledResult<any>): any => {
      if (r.status !== 'fulfilled' || r.value?.error) return null;
      return r.value?.data ?? null;
    };
    const contagem = (r: PromiseSettledResult<any>): number | null => {
      if (r.status !== 'fulfilled' || r.value?.error) return null;
      return r.value?.count ?? 0;
    };
    const falhou = (r: PromiseSettledResult<any>) => r.status === 'rejected' || !!(r as any).value?.error;

    const lista: Tile[] = [];

    // ── Água ──
    {
      const logs: any[] = dados(agua) || [];
      const media = logs.length ? logs.reduce((a, c) => a + (Number(c.consumption_diff) || 0), 0) / logs.length : 0;
      const excedidos = logs.filter(l => l.limit_exceeded).length;
      const isenta = (dados(isencao) || []).length > 0;
      const detalhes = [
        `${plural(logs.length, 'registro', 'registros')} neste mês`,
        excedidos > 0 ? `${plural(excedidos, 'dia', 'dias')} acima do limite` : 'Nenhum dia acima do limite',
      ];
      if (isenta) detalhes.push('Dispensa de registro ativa');
      lista.push({
        key: 'agua', titulo: 'Consumo de Água', icon: <Waves size={18} />, page: 'consumo',
        valor: `${media.toFixed(1)} m³`, legenda: 'Média diária no mês', detalhes,
        tom: excedidos > 0 ? 'atencao' : 'ok', erro: falhou(agua),
      });
    }

    // ── Chamados internos ──
    {
      const t: any[] = dados(chamados) || [];
      const aguardando = t.filter(x => x.status === 'AGUARDANDO_ESCOLA').length;
      lista.push({
        key: 'chamados', titulo: 'Central de Chamados', icon: <Ticket size={18} />, page: 'chamados',
        valor: String(t.length), legenda: 'Chamados em aberto',
        detalhes: [
          `${t.filter(x => x.status === 'ABERTO').length} aberto(s) · ${t.filter(x => x.status === 'EM_ANDAMENTO').length} em andamento`,
          aguardando > 0 ? `${aguardando} aguardando resposta da escola` : 'Nenhum aguardando a escola',
        ],
        tom: aguardando > 0 ? 'critico' : t.length > 0 ? 'atencao' : 'ok', erro: falhou(chamados),
      });
    }

    // ── Chamado de elevador ──
    if (hasElevator) {
      const t: any[] = dados(chamadosElev) || [];
      lista.push({
        key: 'elevador', titulo: 'Chamado Elevador', icon: <Phone size={18} />, page: 'chamados-telefonicos',
        valor: String(t.length), legenda: 'Chamados não concluídos',
        detalhes: [t.length ? `${t.filter(x => x.status === 'EM_ANDAMENTO').length} em andamento` : 'Elevador sem chamados pendentes'],
        tom: t.length > 0 ? 'atencao' : 'ok', erro: falhou(chamadosElev),
      });
    }

    // ── Demandas / e-mails ──
    {
      const d: any[] = dados(demandas) || [];
      const atrasadas = d.filter(x => x.deadline && x.deadline < hoje);
      const proxima = d.find(x => x.deadline && x.deadline >= hoje);
      lista.push({
        key: 'demandas', titulo: 'Demandas / E-mails', icon: <Mail size={18} />, page: 'demandas',
        valor: String(d.length), legenda: 'Demandas pendentes',
        detalhes: [
          atrasadas.length ? `${plural(atrasadas.length, 'demanda atrasada', 'demandas atrasadas')}` : 'Nenhuma demanda atrasada',
          proxima ? `Próximo prazo: ${fmtData(proxima.deadline)}` : 'Sem prazos próximos',
        ],
        tom: atrasadas.length ? 'critico' : d.length ? 'atencao' : 'ok', erro: falhou(demandas),
      });
    }

    // ── Obras (planilha via env var) ──
    {
      const rows = obras.status === 'fulfilled' ? obras.value.filter(r => r.matchedSchoolId === schoolId) : [];
      const andamento = rows.filter(r => normalizeStatus(r.status) === 'EM ANDAMENTO');
      const paralisadas = rows.filter(r => normalizeStatus(r.status) === 'PARALISADO');
      const detalhes = andamento.slice(0, 2).map(r => `${r.obra}${r.previsaoTermino ? ` · prev. ${r.previsaoTermino}` : ''}`);
      if (paralisadas.length) detalhes.push(`${plural(paralisadas.length, 'obra paralisada', 'obras paralisadas')}`);
      if (!detalhes.length) detalhes.push(rows.length ? `${rows.length} obra(s) registradas, nenhuma em andamento` : 'Nenhuma obra registrada');
      lista.push({
        key: 'obras', titulo: 'Obras e Reformas', icon: <HardHat size={18} />, page: 'obras',
        valor: String(andamento.length), legenda: 'Em andamento', detalhes,
        tom: paralisadas.length ? 'atencao' : 'neutro', erro: obras.status === 'rejected',
      });
    }

    // ── Fiscalização de terceirizados (oculta enquanto em homologação) ──
    if (MOSTRAR_FISCALIZACAO) {
      const f: any[] = dados(fisc) || [];
      const pendentes = f.filter(x => !x.is_completed && !x.is_dispensed).length;
      const avaliadas = f.filter(x => x.is_completed && x.rating != null);
      const nota = avaliadas.length ? avaliadas.reduce((a, c) => a + Number(c.rating), 0) / avaliadas.length : null;
      lista.push({
        key: 'fiscalizacao', titulo: 'Fiscalização de Terceirizados', icon: <ClipboardCheck size={18} />, page: 'fiscalizacao',
        valor: String(pendentes), legenda: 'Fiscalizações pendentes',
        detalhes: [nota != null ? `Nota média dos serviços: ${nota.toFixed(1)}` : 'Sem avaliações concluídas', `${plural(avaliadas.length, 'avaliação concluída', 'avaliações concluídas')}`],
        tom: pendentes > 0 ? 'critico' : 'ok', erro: falhou(fisc),
      });
    }

    // ── Zeladoria (sem dados pessoais do zelador) ──
    {
      const z = dados(zel);
      const ocupada = String(z?.ocupada || '').trim();
      const semZeladoria = !z || /n[aã]o possui/i.test(ocupada);
      const dias = diasAte(z?.ate);
      let tom: Tom = 'neutro';
      const detalhes: string[] = [];
      if (!semZeladoria && z?.ate) {
        detalhes.push(`Autorização até ${fmtData(z.ate)}`);
        if (dias != null && dias < 0) tom = 'critico';
        else if (dias != null && dias <= 90) tom = 'atencao';
        else tom = 'ok';
        if (dias != null) detalhes.push(dias < 0 ? `Vencida há ${Math.abs(dias)} dia(s)` : `Vence em ${dias} dia(s)`);
      } else if (!semZeladoria) {
        detalhes.push('Sem data de validade cadastrada');
      }
      lista.push({
        key: 'zeladoria', titulo: 'Zeladoria', icon: <ShieldCheck size={18} />, page: 'zeladoria',
        valor: semZeladoria ? 'Não possui' : (ocupada || 'Cadastrada'), legenda: 'Situação da zeladoria',
        detalhes: detalhes.length ? detalhes : ['Unidade sem zeladoria'], tom, erro: falhou(zel),
      });
    }

    // ── Processos de patrimônio ──
    {
      const p: any[] = dados(processos) || [];
      const devolvidos = p.filter(x => x.status === 'CORREÇÃO').length;
      lista.push({
        key: 'patrimonio', titulo: 'Processos de Patrimônio', icon: <Package size={18} />, page: 'patrimonio',
        valor: String(p.length), legenda: 'Processos em aberto',
        detalhes: [devolvidos ? `${plural(devolvidos, 'processo devolvido', 'processos devolvidos')} à escola p/ correção` : 'Nenhum processo devolvido à escola'],
        tom: devolvidos ? 'critico' : p.length ? 'neutro' : 'ok', erro: falhou(processos),
      });
    }

    // ── Furtos / sinistros ──
    {
      const f: any[] = dados(furtos) || [];
      lista.push({
        key: 'furtos', titulo: 'Furtos e Sinistros', icon: <ShieldAlert size={18} />, page: 'educacao-patrimonial',
        valor: String(f.length), legenda: 'Ocorrências em apuração',
        detalhes: [f.length ? `${f.filter(x => x.situacao === 'Em Análise').length} em análise · ${f.filter(x => x.situacao === 'Em Apuração').length} em apuração` : 'Nenhuma ocorrência em aberto'],
        tom: f.length ? 'atencao' : 'ok', erro: falhou(furtos),
      });
    }

    // ── Remanejamento ──
    {
      const ofertados = contagem(remanOfertados) ?? 0;
      const interesse = contagem(remanInteresse) ?? 0;
      lista.push({
        key: 'remanejamento', titulo: 'Remanejamento', icon: <ArrowRightLeft size={18} />, page: 'remanejamento',
        valor: String(ofertados), legenda: 'Itens ofertados pela escola',
        detalhes: [interesse ? `${plural(interesse, 'pedido', 'pedidos')} de interesse da escola em análise` : 'Nenhum pedido de interesse em análise'],
        tom: 'neutro', erro: falhou(remanOfertados),
      });
    }

    // ── Emergências no ano ──
    {
      const o: any[] = dados(ocorrencias) || [];
      const pipas = o.filter(x => x.type === 'WATER_TRUCK');
      const energia = o.filter(x => x.type === 'POWER_OUTAGE');
      const ultima = o.find(x => x.type === 'WATER_TRUCK' || x.type === 'POWER_OUTAGE');
      lista.push({
        key: 'emergencias', titulo: 'Emergências no Ano', icon: <Truck size={18} />,
        valor: String(pipas.length + energia.length), legenda: 'Pipa + falta de energia',
        detalhes: [
          `${plural(pipas.length, 'caminhão pipa', 'caminhões pipa')} · ${plural(energia.length, 'falta de energia', 'faltas de energia')}`,
          ultima ? `Último acionamento: ${fmtData(ultima.created_at)}` : 'Nenhum acionamento em ' + ano,
        ],
        tom: 'neutro', erro: falhou(ocorrencias),
      });
    }

    // ── AVCB (planilha via env var) ──
    if (AVCB_CSV_URL) {
      const linha = avcb.status === 'fulfilled' ? avcb.value : null;
      let valor = 'Sem informação';
      let tom: Tom = 'neutro';
      const detalhes: string[] = [];
      if (linha) {
        const validade = linha.validade && linha.validade !== '-' ? linha.validade : '';
        if (validade) {
          valor = `Até ${validade}`;
          const [d, m, y] = validade.split('/');
          const dias = y ? diasAte(`${y}-${m}-${d}`) : null;
          if (dias != null) {
            tom = dias < 0 ? 'critico' : dias <= 90 ? 'atencao' : 'ok';
            detalhes.push(dias < 0 ? `Vencido há ${Math.abs(dias)} dia(s)` : `Vence em ${dias} dia(s)`);
          }
        } else {
          valor = linha.statuscontr || linha.status || linha.fase || 'Em andamento';
        }
      } else {
        detalhes.push(fdeCode ? 'Escola não localizada na planilha de AVCB' : 'Código FDE não cadastrado');
      }
      lista.push({
        key: 'avcb', titulo: 'AVCB', icon: <Flame size={18} />, valor, legenda: 'Auto de Vistoria do Bombeiro',
        detalhes, tom, erro: avcb.status === 'rejected',
      });
    }

    // ── Manejo arbóreo (planilha + banco) ──
    {
      let status: ReturnType<typeof determinarStatus> | null = null;
      let validade: string | null = null;
      if (manejoSheet.status === 'fulfilled') {
        const alvo = normalizeName(schoolName);
        let linha;
        for (const [chave, row] of manejoSheet.value) { if (matchNames(alvo, chave)) { linha = row; break; } }
        if (linha) {
          validade = linha.naoSeAplica ? null : linha.validadeISO;
          status = determinarStatus({ naoSeAplica: linha.naoSeAplica, validadeAutorizacao: validade, daPlanilha: true });
        }
      }
      if (!status) {
        const m = dados(manejoDb);
        validade = m?.validade_autorizacao ?? null;
        status = determinarStatus({ naoSeAplica: !!m?.nao_se_aplica, validadeAutorizacao: validade, daPlanilha: false });
      }
      const rotulos: Record<string, string> = {
        VALIDO: 'Válido', VENCIDO: 'Vencido', NAO_RESPONDIDO: 'Não respondido', NAO_SE_APLICA: 'Não se aplica', PENDENTE: 'Pendente',
      };
      lista.push({
        key: 'manejo', titulo: 'Manejo Arbóreo', icon: <TreeDeciduous size={18} />, page: 'manejo',
        valor: rotulos[status], legenda: 'Autorização de poda/remoção',
        detalhes: [validade ? `Validade: ${fmtData(validade)}` : status === 'NAO_SE_APLICA' ? 'Escola sem árvores' : 'Sem validade informada'],
        tom: status === 'VALIDO' || status === 'NAO_SE_APLICA' ? 'ok' : status === 'VENCIDO' ? 'critico' : 'atencao',
      });
    }

    // ── Selos de excelência ──
    {
      const n = contagem(selos) ?? 0;
      lista.push({
        key: 'selos', titulo: 'Selos de Excelência', icon: <Award size={18} />, page: 'selos-excelencia',
        valor: String(n), legenda: `Selos conquistados em ${ano}`,
        detalhes: [n ? 'Parabéns pela conquista!' : 'Veja os critérios para conquistar'], tom: n ? 'ok' : 'neutro', erro: falhou(selos),
      });
    }

    setTiles(lista);
    setEventos(dados(agenda) || []);
    setAtualizadoEm(new Date());
    setLoading(false);
  }

  // Pendência de registro de água vem do Dashboard (mesma RPC de Pendências Semanais).
  const tilesComAgua = useMemo(() => tiles.map(t => {
    if (t.key !== 'agua' || !pendenciaAgua || pendenciaAgua.totalMissingDays === 0) return t;
    const meses = pendenciaAgua.months.map(m => MESES[m.month - 1]).join(', ');
    return {
      ...t, tom: 'critico' as Tom,
      detalhes: [...t.detalhes, `${plural(pendenciaAgua.totalMissingDays, 'dia', 'dias')} sem registro (${meses})`],
    };
  }), [tiles, pendenciaAgua]);

  const alertas = useMemo<Alerta[]>(() => {
    const out: Alerta[] = [];
    for (const t of tilesComAgua) {
      if (t.tom !== 'critico' && t.tom !== 'atencao') continue;
      const motivo = t.detalhes.find(d => /atrasad|aguardando|vencid|vence em|sem registro|pendente|devolvid|acima do limite|paralisad|não respondido/i.test(d))
        || `${t.valor} · ${t.legenda}`;
      out.push({ texto: `${t.titulo}: ${motivo}`, tom: t.tom, page: t.page });
    }
    return out.sort((a, b) => (a.tom === b.tom ? 0 : a.tom === 'critico' ? -1 : 1));
  }, [tilesComAgua]);

  return (
    <div className="bg-white rounded-3xl border border-slate-200 shadow-sm overflow-hidden">
      <div className="px-6 py-4 border-b border-slate-100 flex items-center justify-between gap-3">
        <div className="flex items-center gap-3 min-w-0">
          <div className="p-2 bg-indigo-50 rounded-xl text-indigo-600 shrink-0"><LayoutGrid size={18} /></div>
          <div className="min-w-0">
            <h2 className="text-base font-extrabold text-slate-800 leading-none">Resumo Geral da Escola</h2>
            <p className="text-[10px] text-slate-400 font-bold uppercase tracking-widest mt-1 truncate">
              Tudo o que o sistema tem sobre a sua unidade
              {atualizadoEm && !loading && <> · atualizado às {atualizadoEm.toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })}</>}
            </p>
          </div>
        </div>
        <button
          onClick={carregar}
          disabled={loading}
          className="flex items-center gap-1.5 text-xs font-bold text-indigo-600 bg-indigo-50 hover:bg-indigo-100 disabled:opacity-50 px-3 py-2 rounded-xl transition-all shrink-0"
        >
          <RefreshCw size={13} className={loading ? 'animate-spin' : ''} /> Atualizar
        </button>
      </div>

      <div className="p-5 sm:p-6 space-y-5">
        {/* Pontos de atenção */}
        {loading || loadingPendenciaAgua ? (
          <div className="flex items-center gap-2 text-xs font-semibold text-slate-400">
            <Loader2 size={14} className="animate-spin" /> Analisando as informações da escola…
          </div>
        ) : alertas.length === 0 ? (
          <div className="flex items-center gap-3 bg-emerald-50 border border-emerald-100 rounded-2xl px-4 py-3">
            <CheckCircle2 size={18} className="text-emerald-600 shrink-0" />
            <p className="text-sm font-bold text-emerald-800">Nenhuma pendência encontrada. Sua escola está em dia!</p>
          </div>
        ) : (
          <div className="bg-amber-50/60 border border-amber-100 rounded-2xl p-4">
            <p className="text-[10px] font-black text-amber-700 uppercase tracking-widest mb-2.5 flex items-center gap-1.5">
              <AlertTriangle size={12} /> {plural(alertas.length, 'ponto de atenção', 'pontos de atenção')}
            </p>
            <div className="flex flex-wrap gap-2">
              {alertas.map(a => (
                <button
                  key={a.texto}
                  onClick={() => a.page && onNavigate?.(a.page)}
                  disabled={!a.page}
                  className={`flex items-center gap-1.5 text-left text-xs font-semibold px-3 py-2 rounded-xl border transition-all ${a.tom === 'critico'
                    ? 'bg-red-50 border-red-200 text-red-700 hover:bg-red-100'
                    : 'bg-white border-amber-200 text-amber-800 hover:bg-amber-100'} disabled:cursor-default`}
                >
                  <span className={`w-2 h-2 rounded-full shrink-0 ${a.tom === 'critico' ? 'bg-red-500' : 'bg-amber-400'}`} />
                  {a.texto}
                  {a.page && <ChevronRight size={12} className="shrink-0 opacity-60" />}
                </button>
              ))}
            </div>
          </div>
        )}

        {/* Módulos */}
        <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-3 gap-3">
          {loading
            ? Array.from({ length: 9 }).map((_, i) => <div key={i} className="h-32 rounded-2xl bg-slate-50 border border-slate-100 animate-pulse" />)
            : tilesComAgua.map(t => <ModuloCard key={t.key} tile={t} onNavigate={onNavigate} />)}
        </div>

        {/* Agenda da escola */}
        {!loading && (
          <div className="border-t border-slate-100 pt-4">
            <p className="text-[10px] font-bold text-slate-400 uppercase tracking-widest mb-2.5 flex items-center gap-1.5">
              <Calendar size={12} /> Próximos compromissos da escola
            </p>
            {eventos.length === 0 ? (
              <p className="text-xs font-medium text-slate-400">Nenhum compromisso agendado para a sua escola.</p>
            ) : (
              <div className="flex flex-wrap gap-2">
                {eventos.map(e => (
                  <div key={e.id} className="flex items-center gap-2 bg-slate-50 border border-slate-100 rounded-xl px-3 py-2">
                    <span className="text-[10px] font-black text-indigo-600 uppercase">{fmtData(e.date).slice(0, 5)}{e.time ? ` · ${e.time.slice(0, 5)}` : ''}</span>
                    <span className="text-xs font-semibold text-slate-700">{e.title}</span>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
}

const TOM_ESTILO: Record<Tom, { borda: string; ponto: string; icone: string; rotulo: string }> = {
  critico: { borda: 'border-red-200 bg-red-50/40', ponto: 'bg-red-500', icone: 'bg-red-100 text-red-600', rotulo: 'Ação necessária' },
  atencao: { borda: 'border-amber-200 bg-amber-50/40', ponto: 'bg-amber-400', icone: 'bg-amber-100 text-amber-600', rotulo: 'Atenção' },
  ok: { borda: 'border-emerald-100 bg-white', ponto: 'bg-emerald-500', icone: 'bg-emerald-50 text-emerald-600', rotulo: 'Em dia' },
  neutro: { borda: 'border-slate-100 bg-white', ponto: 'bg-slate-300', icone: 'bg-slate-100 text-slate-600', rotulo: 'Informativo' },
};

function ModuloCard({ tile, onNavigate }: { tile: Tile; onNavigate?: (page: string) => void }) {
  const s = TOM_ESTILO[tile.erro ? 'neutro' : tile.tom];
  const clicavel = !!tile.page && !!onNavigate;
  return (
    <button
      type="button"
      onClick={() => clicavel && onNavigate!(tile.page!)}
      disabled={!clicavel}
      className={`group text-left rounded-2xl border p-4 transition-all ${s.borda} ${clicavel ? 'hover:shadow-md hover:-translate-y-0.5 cursor-pointer' : 'cursor-default'}`}
    >
      <div className="flex items-start justify-between gap-2">
        <div className="flex items-center gap-2.5 min-w-0">
          <div className={`p-2 rounded-xl shrink-0 ${s.icone}`}>{tile.icon}</div>
          <p className="text-xs font-extrabold text-slate-700 leading-tight">{tile.titulo}</p>
        </div>
        <span className="flex items-center gap-1 text-[9px] font-black uppercase tracking-wider text-slate-400 shrink-0">
          <span className={`w-2 h-2 rounded-full ${s.ponto}`} /> {tile.erro ? 'Indisponível' : s.rotulo}
        </span>
      </div>
      <div className="mt-3 flex items-baseline gap-2">
        <span className="text-xl font-black text-slate-800 leading-none truncate">{tile.erro ? '—' : tile.valor}</span>
        <span className="text-[10px] font-bold text-slate-400 uppercase tracking-wide truncate">{tile.legenda}</span>
      </div>
      {!tile.erro && (
        <ul className="mt-2 space-y-0.5">
          {tile.detalhes.slice(0, 3).map(d => (
            <li key={d} className="text-[11px] font-medium text-slate-500 leading-snug truncate" title={d}>• {d}</li>
          ))}
        </ul>
      )}
      {clicavel && (
        <p className="mt-2.5 text-[10px] font-bold text-indigo-500 uppercase tracking-wider flex items-center gap-1 opacity-70 group-hover:opacity-100">
          Abrir módulo <ChevronRight size={11} className="group-hover:translate-x-0.5 transition-transform" />
        </p>
      )}
    </button>
  );
}
