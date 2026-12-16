import React, { useState, useEffect, useMemo, useRef } from 'react';
import { supabase } from '../lib/supabase';
import { resolveViewRole } from '../lib/roles';
import jsPDF from 'jspdf';
import autoTable from 'jspdf-autotable';
import html2canvas from 'html2canvas';
import * as XLSX from 'xlsx';
import { addTimbradoAllPages, TIMBRADO_HEADER_H, TIMBRADO_FOOTER_H } from '../lib/pdfTimbrado';
import {
  Wrench, Clock, RefreshCw, Save, CheckCircle2, AlertTriangle, History,
  FileDown, FileSpreadsheet, Image as ImageIcon, Upload, Truck, Calendar,
  Users, X, Loader2, Search, ExternalLink, FileCheck, ClipboardList, Send,
  ThumbsUp, Ban, Undo2, Package, Pencil, Plus, Layers, Trash2, RotateCcw, PackageCheck, GitCompare,
} from 'lucide-react';
import {
  BarChart, Bar, PieChart, Pie, XAxis, YAxis, CartesianGrid, Tooltip, ResponsiveContainer, Cell, Legend,
} from 'recharts';

// A URE deste sistema atende só a diretoria de Guarulhos Sul (não há campo
// "diretoria" na tabela schools) — mesmo valor fixo usado no timbrado (ver
// src/lib/pdfTimbrado.ts).
const DIRETORIA = 'GUARULHOS SUL';

// Reaproveita o bucket público "inventory" (já usado em Remanejamento.tsx)
// para não precisar criar bucket/política novos só para estas 2 imagens.
const REFORMA_BUCKET = 'inventory';
const CJA05_IMAGE_PATH = 'reforma-funap/cja-05.jpg';
const CJA06_IMAGE_PATH = 'reforma-funap/cja-06.jpg';

interface Janela {
  id: string;
  data_inicio: string;
  data_fim: string;
  ativo: string;
  autor_nome: string;
  data_registro: string;
  ciclo?: string;
}

interface Resposta {
  id: string;
  escola_id: string;
  escola_nome: string;
  cie_code: string;
  cja05_carteiras: string;
  cja05_cadeiras: string;
  cja06_carteiras: string;
  cja06_cadeiras: string;
  respondente_nome: string;
  data_resposta: string;
  data_ultima_edicao: string;
  editado_por_nome: string;
  confirmado: string;
  confirmado_por: string;
  confirmado_em: string;
  termo_texto: string;
  // Ciclo de levantamento ("1", "2", ...). Cada ciclo tem uma resposta por escola.
  ciclo: string;
  // JSON com o pendente do ciclo anterior no momento da resposta (base de comparação).
  pendente_anterior: string;
}

interface Ciclo {
  id: string;
  numero: string;
  descricao: string;
  autor_nome: string;
  data_registro: string;
}

// O que faltava atender da escola no último ciclo em que ela respondeu.
interface PendenteAnterior {
  ciclo: string;
  resposta_id: string;
  solicitado: Record<string, number>;
  atendido: Record<string, number>;
  pendente: Record<string, number>;
}

// Decisão de atendimento de uma escola em um lote (aba Reforma_FUNAP_Atendimentos).
// A mesma escola pode ter um atendimento por lote — ex.: parcial no Lote 1 e o
// restante no Lote 2 —, cada um com sua logística e envio à SECOMSE.
interface Atendimento {
  id: string;
  resposta_id: string;
  escola_id: string;
  escola_nome: string;
  lote: string;
  atendimento: string;
  atendimento_motivo: string;
  atendimento_por: string;
  atendimento_em: string;
  atend_cja05_carteiras: string;
  atend_cja05_cadeiras: string;
  atend_cja06_carteiras: string;
  atend_cja06_cadeiras: string;
  transporte: string;
  data_prevista_transporte: string;
  quantidade_viagens: string;
  logistica_atualizada_por: string;
  logistica_atualizada_em: string;
  secomse_enviado_em: string;
  secomse_registrado_por: string;
  // A escola acusa que o transporte levou e trouxe os itens (data do atendimento).
  recebimento_data: string;
  recebimento_obs: string;
  recebimento_por: string;
  recebimento_em: string;
}

interface HistoricoItem {
  id: string;
  resposta_id: string;
  escola_id: string;
  escola_nome: string;
  acao: string;
  dados_antes: string;
  dados_depois: string;
  autor_nome: string;
  data_hora: string;
}

interface Capacidade {
  id: string;
  lote: string;
  ciclo: string;
  cja05_carteiras: string;
  cja05_cadeiras: string;
  cja06_carteiras: string;
  cja06_cadeiras: string;
  observacao: string;
  autor_nome: string;
  data_registro: string;
}

interface EscolaOption {
  id: string;
  name: string;
  cie_code: string | null;
  address: string | null;
}

type Tab = 'preencher' | 'respostas' | 'janela' | 'relatorio';
type FiltroAtendimento = 'todos' | 'ATENDIDA' | 'NAO_ATENDIDA' | 'A_DECIDIR' | 'A_DECIDIR_NUNCA' | 'A_DECIDIR_PARCIAL';
// Situação da escola em um lote — COMPLETA = já recebeu tudo em outros lotes.
type SituacaoLote = 'ATENDIDA' | 'NAO_ATENDIDA' | 'A_DECIDIR' | 'COMPLETA';

type CampoQtd = 'cja05_carteiras' | 'cja05_cadeiras' | 'cja06_carteiras' | 'cja06_cadeiras';
const CAMPOS_QTD: CampoQtd[] = ['cja05_carteiras', 'cja05_cadeiras', 'cja06_carteiras', 'cja06_cadeiras'];

// Total de itens (carteiras + cadeiras, CJA-05 + CJA-06) informados pela escola.
const totalItens = (r: Resposta) =>
  Number(r.cja05_carteiras || 0) + Number(r.cja05_cadeiras || 0) +
  Number(r.cja06_carteiras || 0) + Number(r.cja06_cadeiras || 0);

// Quantidade que a Regional informou que a FUNAP vai atender, por item, no lote.
const qtdAtendida = (a: Atendimento, campo: CampoQtd) =>
  a.atendimento === 'ATENDIDA' ? Number(a[`atend_${campo}`] || 0) : 0;

// Total que a FUNAP vai atender no lote (pode ser menor que o solicitado = parcial).
const totalAtendido = (a: Atendimento) => CAMPOS_QTD.reduce((acc, c) => acc + qtdAtendida(a, c), 0);

type AtendimentoModal = {
  resposta: Resposta;
  lote: number;
  tipo: 'ATENDIDA' | 'NAO_ATENDIDA';
  motivo: string;
  qtd: Record<CampoQtd, string>;
};

// Regional respondendo o levantamento no lugar da escola.
type RespostaRegionalModal = {
  escola: EscolaOption;
  resposta: Resposta | null;
  qtd: Record<CampoQtd, string>;
  carregando: boolean;
  // Ciclo de onde veio o preenchimento inicial (o que faltou atender).
  cicloBase: string | null;
};

const CAMPO_LABEL: Record<string, string> = {
  cja05_carteiras: 'Carteiras CJA-05',
  cja05_cadeiras: 'Cadeiras CJA-05',
  cja06_carteiras: 'Carteiras CJA-06',
  cja06_cadeiras: 'Cadeiras CJA-06',
  transporte: 'Transporte',
  data_prevista_transporte: 'Data Prevista do Transporte',
  quantidade_viagens: 'Qtd. Viagens',
  atendimento: 'Atendimento',
  atendimento_motivo: 'Motivo',
};

const ATENDIMENTO_LABEL: Record<string, string> = {
  ATENDIDA: 'Será atendida',
  NAO_ATENDIDA: 'Não será atendida',
  '': 'A decidir',
};

const FORM_INITIAL = { cja05_carteiras: '', cja05_cadeiras: '', cja06_carteiras: '', cja06_cadeiras: '' };

const TABS: { id: Tab; label: string; icon: React.ReactNode; roles: string[] }[] = [
  { id: 'preencher', label: 'Preencher', icon: <Wrench size={16} />, roles: ['school_manager'] },
  { id: 'respostas', label: 'Respostas', icon: <Users size={16} />, roles: ['regional_admin', 'supervisor', 'dirigente'] },
  { id: 'janela', label: 'Prazo e Ciclos', icon: <Calendar size={16} />, roles: ['regional_admin'] },
  { id: 'relatorio', label: 'Relatório FUNAP', icon: <FileDown size={16} />, roles: ['regional_admin'] },
];

function toDatetimeLocal(iso: string): string {
  if (!iso) return '';
  const d = new Date(iso);
  if (isNaN(d.getTime())) return '';
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

function formatDate(d?: string | null): string {
  if (!d) return '-';
  // Data pura (AAAA-MM-DD, vinda do <input type="date">): new Date() a lê como
  // meia-noite UTC, que no fuso de Brasília cai no dia anterior — formata direto.
  const soData = /^(\d{4})-(\d{2})-(\d{2})$/.exec(d);
  if (soData) return `${soData[3]}/${soData[2]}/${soData[1]}`;
  const parsed = new Date(d);
  if (isNaN(parsed.getTime())) return d;
  return parsed.toLocaleDateString('pt-BR');
}

function formatDateTime(d?: string | null): string {
  if (!d) return '-';
  const parsed = new Date(d);
  if (isNaN(parsed.getTime())) return d;
  return parsed.toLocaleString('pt-BR');
}

// O cadastro de escolas nem sempre inclui a cidade no endereço (todas as
// escolas são de Guarulhos, única URE atendida por este sistema) — completa
// só quando ainda não está escrito, pra não duplicar.
function formatEndereco(address?: string | null): string {
  if (!address) return '-';
  // schools.address vem separado por tabulação (logradouro⇥número⇥bairro). O
  // jsPDF não quebra linha em \t e cortava o endereço no PDF — vira texto normal.
  const partes = address.split(/\t+/).map(p => p.replace(/\s+/g, ' ').trim()).filter(Boolean);
  const texto = partes.length === 3
    ? `${partes[0]}, ${partes[1]} - ${partes[2]}`
    : partes.join(', ');
  return /guarulhos/i.test(texto) ? texto : `${texto}, Guarulhos - SP`;
}

const MESES = [
  'janeiro', 'fevereiro', 'março', 'abril', 'maio', 'junho',
  'julho', 'agosto', 'setembro', 'outubro', 'novembro', 'dezembro',
];

const UNIDADES = ['zero', 'um', 'dois', 'três', 'quatro', 'cinco', 'seis', 'sete', 'oito', 'nove'];
const DEZ_A_DEZENOVE = ['dez', 'onze', 'doze', 'treze', 'quatorze', 'quinze', 'dezesseis', 'dezessete', 'dezoito', 'dezenove'];
const DEZENAS = ['', 'dez', 'vinte', 'trinta', 'quarenta', 'cinquenta', 'sessenta', 'setenta', 'oitenta', 'noventa'];
const CENTENAS = ['', 'cento', 'duzentos', 'trezentos', 'quatrocentos', 'quinhentos', 'seiscentos', 'setecentos', 'oitocentos', 'novecentos'];

// Conversor de número para extenso em português — cobre a faixa usada num
// levantamento de mobiliário por escola (até milhares), sem pretender ser
// gramaticalmente perfeito em todos os casos extremos.
function numeroPorExtenso(n: number): string {
  if (n === 0) return 'zero';

  const tresDigitos = (num: number): string => {
    if (num === 0) return '';
    if (num === 100) return 'cem';
    const c = Math.floor(num / 100);
    const resto = num % 100;
    const partes: string[] = [];
    if (c > 0) partes.push(CENTENAS[c]);
    if (resto > 0) {
      if (resto < 10) partes.push(UNIDADES[resto]);
      else if (resto < 20) partes.push(DEZ_A_DEZENOVE[resto - 10]);
      else {
        const d = Math.floor(resto / 10);
        const u = resto % 10;
        partes.push(u > 0 ? `${DEZENAS[d]} e ${UNIDADES[u]}` : DEZENAS[d]);
      }
    }
    return partes.join(' e ');
  };

  const milhar = Math.floor(n / 1000);
  const resto = n % 1000;
  const parteMil = milhar > 0 ? (milhar === 1 ? 'mil' : `${tresDigitos(milhar)} mil`) : '';
  const parteResto = resto > 0 ? tresDigitos(resto) : '';

  if (!parteMil) return parteResto;
  if (!parteResto) return parteMil;
  const juntarComE = resto < 100 || resto % 100 === 0;
  return juntarComE ? `${parteMil} e ${parteResto}` : `${parteMil} ${parteResto}`;
}

function montarTextoTermo(params: {
  quantidade: number;
  escolaNome: string;
  cieCode: string;
  nomeDiretor: string;
  data: Date;
}): string {
  const { quantidade, escolaNome, cieCode, nomeDiretor, data } = params;
  const quantidadeExtenso = numeroPorExtenso(quantidade);
  const dia = String(data.getDate()).padStart(2, '0');
  const mes = MESES[data.getMonth()];
  const ano = data.getFullYear();

  return `TERMO DE CONFERÊNCIA DE MOBILIÁRIO ESCOLAR

Escola: ${escolaNome}   |   CIE: ${cieCode || '-'}

A direção da unidade escolar acima identificada, no âmbito do preenchimento do formulário da Fundação de Amparo ao Trabalhador Preso (FUNAP) referente à reforma de conjuntos de aluno (mesa e cadeira), DECLARA, para os devidos fins, que:

1. Foi realizada a conferência física, item a item, de todos os conjuntos de aluno relacionados para reforma;

2. A quantidade total informada no formulário — Quantidade de conjuntos para reforma: ${quantidade} (${quantidadeExtenso}) unidades. — corresponde à quantidade real e necessária de conjuntos que efetivamente demandam reforma, não havendo divergência entre o quantitativo declarado e o quantitativo fisicamente conferido;

3. Foram desconsiderados e excluídos da relação todos os itens cuja ferragem (estrutura metálica, pés, parafusos, dobradiças e demais componentes metálicos) apresente dano, quebra, deformação ou sinais de ferrugem/oxidação, de modo que os conjuntos relacionados para reforma não possuem ferragem danificada ou enferrujada;

4. A escola está ciente de que a quantidade de conjuntos ora conferida e declarada deverá permanecer separada e identificada em local apropriado, aguardando a retirada pela FUNAP (ou empresa/setor responsável) para fins de reforma, responsabilizando-se pela guarda e integridade dos itens até a efetiva retirada.

Por ser verdade, firma-se o presente Termo de Conferência, para que produza os efeitos legais e administrativos junto à FUNAP.

Guarulhos, ${dia} de ${mes} de ${ano}.


${nomeDiretor}
Diretor(a) — ${escolaNome}`;
}

export default function ReformaFunap() {
  const [userRole, setUserRole] = useState('');
  const [userName, setUserName] = useState('');
  const [userSchoolId, setUserSchoolId] = useState<string | null>(null);

  const [escolas, setEscolas] = useState<EscolaOption[]>([]);
  const [janela, setJanela] = useState<Janela | null>(null);
  const [janelas, setJanelas] = useState<Janela[]>([]);
  const [respostas, setRespostas] = useState<Resposta[]>([]);
  const [historico, setHistorico] = useState<HistoricoItem[]>([]);

  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [now, setNow] = useState(new Date());

  const [activeTab, setActiveTab] = useState<Tab>('preencher');
  const [searchTerm, setSearchTerm] = useState('');
  const [filtroAtendimento, setFiltroAtendimento] = useState<FiltroAtendimento>('todos');
  const [savingAtendimentoId, setSavingAtendimentoId] = useState<string | null>(null);
  const [atendimentoModal, setAtendimentoModal] = useState<AtendimentoModal | null>(null);
  const [atendimentos, setAtendimentos] = useState<Atendimento[]>([]);
  // Capacidade vigente por lote ("1", "2", ...) — cada saldo novo da FUNAP abre um lote.
  const [capacidades, setCapacidades] = useState<Record<string, Capacidade>>({});
  const [capacidadeHistorico, setCapacidadeHistorico] = useState<Capacidade[]>([]);
  const [capacidadeModal, setCapacidadeModal] = useState<{ lote: number; qtd: Record<CampoQtd, string>; observacao: string } | null>(null);
  // Lote em montagem na aba Respostas (null = o último aberto).
  const [loteSelecionado, setLoteSelecionado] = useState<number | null>(null);
  // Lote exibido/exportado no Relatório FUNAP (null = todos, separados por lote).
  const [loteRelatorio, setLoteRelatorio] = useState<number | null>(null);
  const [savingCapacidade, setSavingCapacidade] = useState(false);
  const [excluindoLote, setExcluindoLote] = useState(false);

  // ── Ciclos de levantamento ────────────────────────────────────────────
  const [ciclos, setCiclos] = useState<Ciclo[]>([]);
  const [cicloAtual, setCicloAtual] = useState(1);
  // Ciclo exibido na aba Respostas (null = o vigente).
  const [cicloSelecionado, setCicloSelecionado] = useState<number | null>(null);
  const [novoCicloModal, setNovoCicloModal] = useState<{ descricao: string; data_inicio: string; data_fim: string } | null>(null);
  const [savingCiclo, setSavingCiclo] = useState(false);
  // Escola: pendente do ciclo anterior (ponto de partida do formulário).
  const [pendenteAnterior, setPendenteAnterior] = useState<PendenteAnterior | null>(null);
  // Escola: confirmação de recebimento (transporte levou e trouxe os itens).
  const [recebimentoModal, setRecebimentoModal] = useState<{ atendimento: Atendimento; data: string; obs: string; declaracao: boolean } | null>(null);
  const [savingRecebimento, setSavingRecebimento] = useState(false);

  const [respostaRegionalModal, setRespostaRegionalModal] = useState<RespostaRegionalModal | null>(null);
  const [savingRespostaRegional, setSavingRespostaRegional] = useState(false);

  const [form, setForm] = useState(FORM_INITIAL);
  const [janelaForm, setJanelaForm] = useState({ data_inicio: '', data_fim: '', ativo: true });

  const [selectedEscolaId, setSelectedEscolaId] = useState<string | null>(null);
  const [loadingHistorico, setLoadingHistorico] = useState(false);

  const [logisticaEdits, setLogisticaEdits] = useState<Record<string, { transporte: string; data_prevista_transporte: string; quantidade_viagens: string }>>({});
  const [savingLogisticaId, setSavingLogisticaId] = useState<string | null>(null);
  // Escola com o campo de data/hora de envio à SECOMSE aberto para edição.
  const [envioSecomseEdit, setEnvioSecomseEdit] = useState<{ id: string; valor: string } | null>(null);
  const [savingEnvioId, setSavingEnvioId] = useState<string | null>(null);

  const [cja05ImgOk, setCja05ImgOk] = useState(true);
  const [cja06ImgOk, setCja06ImgOk] = useState(true);
  const [uploadingImg, setUploadingImg] = useState<'cja05' | 'cja06' | null>(null);
  const [imgVersion, setImgVersion] = useState(Date.now());

  const [exportingPdf, setExportingPdf] = useState(false);
  const [planilhaUrl, setPlanilhaUrl] = useState<string | null>(null);
  const [showTermoModal, setShowTermoModal] = useState(false);
  const [confirming, setConfirming] = useState(false);

  // ── Relatório Mensal (PDF) ────────────────────────────────────────────
  const [showRelatorioModal, setShowRelatorioModal] = useState(false);
  const [relatorioMes, setRelatorioMes] = useState(() => {
    const d = new Date();
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
  });
  const [gerandoRelatorioPdf, setGerandoRelatorioPdf] = useState(false);
  const [exportandoLevantamento, setExportandoLevantamento] = useState<'pdf' | 'word' | null>(null);
  const relatorioRef = useRef<HTMLDivElement>(null);

  const isAdmin = userRole === 'regional_admin';
  const isSchoolManager = userRole === 'school_manager';
  const isReadOnlyViewer = ['supervisor', 'dirigente'].includes(userRole);
  const hasAccess = isAdmin || isSchoolManager || isReadOnlyViewer;

  const cja05Url = `${supabase.storage.from(REFORMA_BUCKET).getPublicUrl(CJA05_IMAGE_PATH).data.publicUrl}?v=${imgVersion}`;
  const cja06Url = `${supabase.storage.from(REFORMA_BUCKET).getPublicUrl(CJA06_IMAGE_PATH).data.publicUrl}?v=${imgVersion}`;

  const visibleTabs = useMemo(() => TABS.filter(t => t.roles.includes(userRole)), [userRole]);

  useEffect(() => {
    fetchUser();
    fetchEscolas();
  }, []);

  useEffect(() => {
    if (!userRole) return;
    fetchJanela();
    fetchRespostas();
    fetchCiclos();
    if (isAdmin) { fetchJanelas(); fetchLinkPlanilha(); }
    if (isAdmin || isReadOnlyViewer) fetchCapacidade();
    fetchAtendimentos();
    if (isSchoolManager) fetchPendenteAnterior();
    if (isSchoolManager) setActiveTab('preencher');
    else if (isAdmin || isReadOnlyViewer) setActiveTab('respostas');
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [userRole]);

  useEffect(() => {
    const interval = setInterval(() => setNow(new Date()), 1000);
    return () => clearInterval(interval);
  }, []);

  useEffect(() => {
    if (!userRole) return;
    const interval = setInterval(fetchJanela, 60000);
    return () => clearInterval(interval);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [userRole]);

  useEffect(() => {
    if (!janela) return;
    setJanelaForm({
      data_inicio: toDatetimeLocal(janela.data_inicio),
      data_fim: toDatetimeLocal(janela.data_fim),
      ativo: janela.ativo === 'TRUE',
    });
  }, [janela]);

  // Formulário da escola: a resposta do ciclo vigente; se ainda não respondeu
  // neste ciclo, já vem com o que falta atender do ciclo anterior (editável).
  useEffect(() => {
    if (!userSchoolId) return;
    const minhaResposta = respostas.find(r => r.escola_id === userSchoolId && Number(r.ciclo || 1) === cicloAtual);
    if (minhaResposta) {
      setForm({
        cja05_carteiras: minhaResposta.cja05_carteiras || '',
        cja05_cadeiras: minhaResposta.cja05_cadeiras || '',
        cja06_carteiras: minhaResposta.cja06_carteiras || '',
        cja06_cadeiras: minhaResposta.cja06_cadeiras || '',
      });
    } else if (pendenteAnterior) {
      setForm(Object.fromEntries(CAMPOS_QTD.map(c => [c, String(pendenteAnterior.pendente[c] ?? 0)])) as typeof FORM_INITIAL);
    } else {
      setForm(FORM_INITIAL);
    }
  }, [respostas, userSchoolId, cicloAtual, pendenteAnterior]);

  async function invoke(action: string, payload: Record<string, unknown> = {}) {
    const { data, error } = await supabase.functions.invoke('reforma-funap', {
      body: { action, ...payload },
    });
    if (error) {
      let message = error.message;
      const context = (error as any).context;
      if (context && typeof context.json === 'function') {
        try {
          const body = await context.clone().json();
          if (body?.error) message = body.error;
        } catch { /* corpo não é JSON, mantém mensagem padrão */ }
      }
      throw new Error(message);
    }
    if (data?.error) throw new Error(data.error);
    return data;
  }

  const fetchUser = async () => {
    try {
      const { data: { user } } = await supabase.auth.getUser();
      if (user) {
        const { data: profile } = await (supabase as any)
          .from('profiles')
          .select('full_name, role, school_id')
          .eq('id', user.id)
          .single();
        setUserName(profile?.full_name || user.email || 'Usuário');
        setUserRole(resolveViewRole(profile?.role || ''));
        setUserSchoolId(profile?.school_id || null);
      }
    } catch (e) {
      console.error(e);
    } finally {
      setLoading(false);
    }
  };

  const fetchEscolas = async () => {
    try {
      const { data } = await supabase.from('schools').select('id, name, cie_code, address').order('name');
      if (data) setEscolas(data as EscolaOption[]);
    } catch (e) {
      console.error(e);
    }
  };

  const fetchJanela = async () => {
    try {
      const data = await invoke('obter_janela');
      setJanela(data?.janela || null);
      if (data?.ciclo_atual) setCicloAtual(Number(data.ciclo_atual) || 1);
    } catch (e) {
      console.error('Erro ao carregar prazo:', e);
    }
  };

  const fetchJanelas = async () => {
    try {
      const data = await invoke('listar_janelas');
      setJanelas(Array.isArray(data) ? data : []);
    } catch (e) {
      console.error('Erro ao carregar histórico de prazos:', e);
    }
  };

  const fetchCiclos = async () => {
    try {
      const data = await invoke('listar_ciclos');
      setCiclos(Array.isArray(data?.ciclos) ? data.ciclos : []);
      if (data?.atual) setCicloAtual(Number(data.atual) || 1);
    } catch (e) {
      console.error('Erro ao carregar ciclos:', e);
    }
  };

  const fetchPendenteAnterior = async () => {
    try {
      const data = await invoke('obter_pendente_anterior');
      setPendenteAnterior(data?.pendente || null);
    } catch (e) {
      console.error('Erro ao carregar pendente do ciclo anterior:', e);
    }
  };

  const handleNovoCiclo = async () => {
    if (!novoCicloModal) return;
    if (!novoCicloModal.data_inicio || !novoCicloModal.data_fim) {
      alert('Informe o início e o fim do prazo de preenchimento.');
      return;
    }
    if (!confirm(`Iniciar o Ciclo ${cicloAtual + 1}? Todas as escolas terão que responder o formulário de novo. As respostas dos ciclos anteriores ficam guardadas para comparação.`)) return;
    setSavingCiclo(true);
    try {
      await invoke('novo_ciclo', {
        descricao: novoCicloModal.descricao,
        data_inicio: new Date(novoCicloModal.data_inicio).toISOString(),
        data_fim: new Date(novoCicloModal.data_fim).toISOString(),
      });
      await Promise.all([fetchCiclos(), fetchJanela(), fetchJanelas()]);
      setCicloSelecionado(null);
      setLoteSelecionado(null);
      setNovoCicloModal(null);
      alert('Novo ciclo iniciado. As escolas já podem responder dentro do prazo definido.');
    } catch (e: any) {
      alert('Erro ao iniciar o ciclo: ' + e.message);
    } finally {
      setSavingCiclo(false);
    }
  };

  const handleExcluirLote = async (lote: number) => {
    const doLote = atendimentos.filter(a => Number(a.lote) === lote);
    const atendidas = doLote.filter(a => a.atendimento === 'ATENDIDA').length;
    const msg = `Excluir o Lote ${lote}?\n\n`
      + `A capacidade cadastrada e as decisões de ${doLote.length} escola(s) neste lote`
      + `${atendidas ? ` (${atendidas} marcada(s) como atendida(s))` : ''} deixam de valer. `
      + 'Os registros ficam guardados na planilha como excluídos.';
    if (!confirm(msg)) return;
    const motivo = prompt('Motivo da exclusão (opcional):', 'Lote cadastrado por engano') ?? '';
    setExcluindoLote(true);
    try {
      await invoke('excluir_lote', { lote, motivo });
      await Promise.all([fetchCapacidade(), fetchAtendimentos()]);
      setLoteSelecionado(null);
      setLoteRelatorio(null);
      alert(`Lote ${lote} excluído.`);
    } catch (e: any) {
      alert('Erro ao excluir o lote: ' + e.message);
    } finally {
      setExcluindoLote(false);
    }
  };

  const handleConfirmarRecebimento = async () => {
    if (!recebimentoModal) return;
    setSavingRecebimento(true);
    try {
      await invoke('confirmar_recebimento', {
        atendimento_id: recebimentoModal.atendimento.id,
        data_atendimento: recebimentoModal.data,
        observacao: recebimentoModal.obs,
        declaracao: recebimentoModal.declaracao,
      });
      await fetchAtendimentos();
      setRecebimentoModal(null);
      alert('Atendimento confirmado. Obrigado!');
    } catch (e: any) {
      alert('Erro ao confirmar o atendimento: ' + e.message);
    } finally {
      setSavingRecebimento(false);
    }
  };

  const handleDesfazerRecebimento = async (a: Atendimento) => {
    if (!confirm(`Desfazer a confirmação de recebimento de "${a.escola_nome}" no Lote ${a.lote}?`)) return;
    setSavingEnvioId(a.id);
    try {
      await invoke('confirmar_recebimento', { atendimento_id: a.id, desfazer: true });
      await fetchAtendimentos();
    } catch (e: any) {
      alert('Erro ao desfazer: ' + e.message);
    } finally {
      setSavingEnvioId(null);
    }
  };

  const fetchLinkPlanilha = async () => {
    try {
      const data = await invoke('obter_link_planilha');
      setPlanilhaUrl(data?.url || null);
    } catch (e) {
      console.error('Erro ao obter link da planilha:', e);
    }
  };

  const fetchCapacidade = async () => {
    try {
      const data = await invoke('obter_capacidade');
      setCapacidades(data?.capacidades && typeof data.capacidades === 'object' ? data.capacidades : {});
      setCapacidadeHistorico(Array.isArray(data?.historico) ? data.historico : []);
    } catch (e) {
      console.error('Erro ao carregar capacidade FUNAP:', e);
    }
  };

  const fetchAtendimentos = async () => {
    try {
      const data = await invoke('listar_atendimentos');
      setAtendimentos(Array.isArray(data) ? data : []);
    } catch (e) {
      console.error('Erro ao carregar atendimentos FUNAP:', e);
    }
  };

  // Editar a capacidade de um lote existente ou abrir o próximo (campos vazios).
  const abrirModalCapacidade = (lote: number) => {
    const atual = capacidades[String(lote)];
    setCapacidadeModal({
      lote,
      qtd: Object.fromEntries(CAMPOS_QTD.map(c => [c, atual?.[c] || ''])) as Record<CampoQtd, string>,
      observacao: '',
    });
  };

  const handleSalvarCapacidade = async () => {
    if (!capacidadeModal) return;
    setSavingCapacidade(true);
    try {
      await invoke('definir_capacidade', {
        lote: capacidadeModal.lote,
        ...Object.fromEntries(CAMPOS_QTD.map(c => [c, Number(capacidadeModal.qtd[c] || 0)])),
        observacao: capacidadeModal.observacao,
      });
      await fetchCapacidade();
      setLoteSelecionado(capacidadeModal.lote);
      setCapacidadeModal(null);
    } catch (e: any) {
      alert('Erro ao salvar capacidade: ' + e.message);
    } finally {
      setSavingCapacidade(false);
    }
  };

  const fetchRespostas = async () => {
    try {
      const data = await invoke('listar_respostas');
      setRespostas(Array.isArray(data) ? data : []);
    } catch (e) {
      console.error('Erro ao carregar respostas:', e);
    }
  };

  const fetchHistorico = async (escolaId: string) => {
    setLoadingHistorico(true);
    try {
      const data = await invoke('listar_historico', { escola_id: escolaId });
      setHistorico(Array.isArray(data) ? data : []);
    } catch (e) {
      console.error('Erro ao carregar histórico:', e);
      setHistorico([]);
    } finally {
      setLoadingHistorico(false);
    }
  };

  const statusJanela = useMemo(() => {
    if (!janela) return { fase: 'sem_janela' as const };
    if (janela.ativo !== 'TRUE') return { fase: 'inativo' as const };
    const inicio = new Date(janela.data_inicio);
    const fim = new Date(janela.data_fim);
    if (isNaN(inicio.getTime()) || isNaN(fim.getTime())) return { fase: 'sem_janela' as const };
    if (now < inicio) return { fase: 'aguardando' as const, alvo: inicio };
    if (now > fim) return { fase: 'encerrado' as const, alvo: fim };
    return { fase: 'aberto' as const, alvo: fim };
  }, [janela, now]);

  const formatCountdown = (target: Date) => {
    const diffMs = Math.max(0, target.getTime() - now.getTime());
    const totalSeconds = Math.floor(diffMs / 1000);
    const days = Math.floor(totalSeconds / 86400);
    const hours = Math.floor((totalSeconds % 86400) / 3600);
    const minutes = Math.floor((totalSeconds % 3600) / 60);
    const seconds = totalSeconds % 60;
    const pad = (n: number) => String(n).padStart(2, '0');
    return days > 0 ? `${days}d ${pad(hours)}:${pad(minutes)}:${pad(seconds)}` : `${pad(hours)}:${pad(minutes)}:${pad(seconds)}`;
  };

  const handleSalvarResposta = async () => {
    const total = CAMPOS_QTD.reduce((acc, c) => acc + Number(form[c] || 0), 0);
    if (!confirm(
      `Você vai informar ${total} item(ns) para reforma.

`
      + 'Confirme: esse número é SOMENTE de carteiras e cadeiras que PRECISAM DE REFORMA, '
      + 'e não o total que a escola possui?',
    )) return;
    setSaving(true);
    try {
      await invoke('salvar_resposta', {
        cja05_carteiras: Number(form.cja05_carteiras || 0),
        cja05_cadeiras: Number(form.cja05_cadeiras || 0),
        cja06_carteiras: Number(form.cja06_carteiras || 0),
        cja06_cadeiras: Number(form.cja06_cadeiras || 0),
      });
      await fetchRespostas();
      alert('Resposta salva com sucesso!');
    } catch (e: any) {
      alert('Erro ao salvar: ' + e.message);
    } finally {
      setSaving(false);
    }
  };

  // Regional responde (ou corrige) pela escola no ciclo vigente. Sem resposta
  // ainda, o formulário parte do que faltou atender no ciclo anterior.
  const abrirRespostaRegional = async (escola: EscolaOption, resposta: Resposta | null) => {
    const buscarPendente = !resposta && cicloAtual > 1;
    setRespostaRegionalModal({
      escola,
      resposta,
      qtd: Object.fromEntries(CAMPOS_QTD.map(c => [c, resposta?.[c] || ''])) as Record<CampoQtd, string>,
      carregando: buscarPendente,
      cicloBase: null,
    });
    if (!buscarPendente) return;
    let pendente: PendenteAnterior | null = null;
    try {
      const data = await invoke('obter_pendente_anterior', { escola_id: escola.id });
      pendente = data?.pendente || null;
    } catch (e) {
      console.error('Erro ao carregar pendente do ciclo anterior:', e);
    }
    setRespostaRegionalModal(m => (!m || m.escola.id !== escola.id || !m.carregando) ? m : {
      ...m,
      carregando: false,
      cicloBase: pendente ? String(pendente.ciclo) : null,
      qtd: pendente
        ? Object.fromEntries(CAMPOS_QTD.map(c => [c, String(pendente!.pendente[c] ?? 0)])) as Record<CampoQtd, string>
        : m.qtd,
    });
  };

  const handleSalvarRespostaRegional = async () => {
    if (!respostaRegionalModal) return;
    const { escola, resposta, qtd } = respostaRegionalModal;
    const total = CAMPOS_QTD.reduce((acc, c) => acc + Number(qtd[c] || 0), 0);
    if (total === 0 && !confirm(`Registrar que "${escola.name}" não tem nenhum item a reformar?`)) return;
    setSavingRespostaRegional(true);
    try {
      await invoke('salvar_resposta', {
        escola_id: escola.id,
        resposta_id: resposta?.id || '',
        ...Object.fromEntries(CAMPOS_QTD.map(c => [c, Number(qtd[c] || 0)])),
      });
      await fetchRespostas();
      setRespostaRegionalModal(null);
    } catch (e: any) {
      alert('Erro ao salvar: ' + e.message);
    } finally {
      setSavingRespostaRegional(false);
    }
  };

  const handleConfirmarResposta = async (termoTexto: string) => {
    setConfirming(true);
    try {
      await invoke('confirmar_resposta', { termo_texto: termoTexto });
      await fetchRespostas();
      setShowTermoModal(false);
      alert('Quantidade confirmada com sucesso! Não é mais possível alterá-la.');
    } catch (e: any) {
      alert('Erro ao confirmar: ' + e.message);
    } finally {
      setConfirming(false);
    }
  };

  const handleDefinirJanela = async () => {
    if (!janelaForm.data_inicio || !janelaForm.data_fim) {
      alert('Informe as datas de início e fim.');
      return;
    }
    setSaving(true);
    try {
      await invoke('definir_janela', {
        data_inicio: new Date(janelaForm.data_inicio).toISOString(),
        data_fim: new Date(janelaForm.data_fim).toISOString(),
        ativo: janelaForm.ativo,
      });
      await Promise.all([fetchJanela(), fetchJanelas()]);
      alert('Prazo de preenchimento configurado com sucesso!');
    } catch (e: any) {
      alert('Erro ao configurar prazo: ' + e.message);
    } finally {
      setSaving(false);
    }
  };

  // Logística e envio à SECOMSE são por atendimento (escola × lote).
  const getLogisticaEdit = (a: Atendimento) => logisticaEdits[a.id] || {
    transporte: a.transporte,
    data_prevista_transporte: a.data_prevista_transporte,
    quantidade_viagens: a.quantidade_viagens,
  };

  const setLogisticaField = (a: Atendimento, field: 'transporte' | 'data_prevista_transporte' | 'quantidade_viagens', value: string) => {
    setLogisticaEdits(prev => ({ ...prev, [a.id]: { ...getLogisticaEdit(a), [field]: value } }));
  };

  const handleDefinirEnvioSecomse = async (a: Atendimento, enviadoEmLocal: string) => {
    setSavingEnvioId(a.id);
    try {
      await invoke('definir_envio_secomse', {
        atendimento_id: a.id,
        enviado_em: enviadoEmLocal ? new Date(enviadoEmLocal).toISOString() : '',
      });
      await fetchAtendimentos();
      setEnvioSecomseEdit(null);
    } catch (e: any) {
      alert('Erro ao registrar envio à SECOMSE: ' + e.message);
    } finally {
      setSavingEnvioId(null);
    }
  };

  const handleSalvarLogistica = async (a: Atendimento) => {
    const edit = getLogisticaEdit(a);
    setSavingLogisticaId(a.id);
    try {
      await invoke('atualizar_logistica', {
        atendimento_id: a.id,
        transporte: edit.transporte === 'SIM',
        data_prevista_transporte: edit.data_prevista_transporte,
        quantidade_viagens: edit.quantidade_viagens,
      });
      await fetchAtendimentos();
    } catch (e: any) {
      alert('Erro ao salvar logística: ' + e.message);
    } finally {
      setSavingLogisticaId(null);
    }
  };

  const abrirModalAtendimento = (resposta: Resposta, tipo: 'ATENDIDA' | 'NAO_ATENDIDA') => {
    const atual = atendimentoNoLote(resposta.id, loteAtual);
    const jaAtendida = atual?.atendimento === 'ATENDIDA';
    // Novo atendimento já sugere o máximo possível: o que falta, limitado ao saldo do lote.
    const qtd = Object.fromEntries(CAMPOS_QTD.map(c => [
      c, jaAtendida ? (atual[`atend_${c}`] || '0') : String(maximoAtendivel(resposta, c)),
    ])) as Record<CampoQtd, string>;
    setAtendimentoModal({
      resposta,
      lote: loteAtual,
      tipo,
      motivo: atual?.atendimento === tipo ? atual.atendimento_motivo || '' : '',
      qtd,
    });
  };

  const handleDefinirAtendimento = async (
    resposta: Resposta,
    lote: number,
    atendimento: 'ATENDIDA' | 'NAO_ATENDIDA' | '',
    motivo = '',
    quantidades?: Record<CampoQtd, number>,
  ) => {
    setSavingAtendimentoId(resposta.id);
    try {
      await invoke('definir_atendimento', { id: resposta.id, lote, atendimento, motivo, quantidades });
      await fetchAtendimentos();
      setAtendimentoModal(null);
    } catch (e: any) {
      alert('Erro ao registrar atendimento: ' + e.message);
    } finally {
      setSavingAtendimentoId(null);
    }
  };

  const compressImage = (file: File): Promise<Blob> => new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.readAsDataURL(file);
    reader.onload = (event) => {
      const img = new Image();
      img.src = event.target?.result as string;
      img.onload = () => {
        const canvas = document.createElement('canvas');
        const MAX_SIZE = 900;
        let width = img.width;
        let height = img.height;
        if (width > height) { if (width > MAX_SIZE) { height *= MAX_SIZE / width; width = MAX_SIZE; } }
        else { if (height > MAX_SIZE) { width *= MAX_SIZE / height; height = MAX_SIZE; } }
        canvas.width = width; canvas.height = height;
        canvas.getContext('2d')?.drawImage(img, 0, 0, width, height);
        canvas.toBlob(blob => blob ? resolve(blob) : reject(new Error('Falha ao processar imagem')), 'image/jpeg', 0.8);
      };
    };
  });

  const handleUploadImagem = async (e: React.ChangeEvent<HTMLInputElement>, conjunto: 'cja05' | 'cja06') => {
    const file = e.target.files?.[0];
    if (!file) return;
    setUploadingImg(conjunto);
    try {
      const blob = await compressImage(file);
      const path = conjunto === 'cja05' ? CJA05_IMAGE_PATH : CJA06_IMAGE_PATH;
      const { error } = await supabase.storage.from(REFORMA_BUCKET).upload(path, blob, { upsert: true, contentType: 'image/jpeg' });
      if (error) throw error;
      if (conjunto === 'cja05') setCja05ImgOk(true); else setCja06ImgOk(true);
      setImgVersion(Date.now());
    } catch (err: any) {
      alert('Erro no upload: ' + err.message);
    } finally {
      setUploadingImg(null);
      e.target.value = '';
    }
  };

  // Ciclo exibido nas abas da Regional; as contas da aba Respostas são do ciclo.
  const cicloView = cicloSelecionado ?? cicloAtual;
  const numerosCiclos = useMemo(
    () => Array.from({ length: Math.max(cicloAtual, ...ciclos.map(c => Number(c.numero) || 1)) }, (_, i) => i + 1),
    [ciclos, cicloAtual]
  );
  const respostasDoCiclo = useMemo(
    () => respostas.filter(r => Number(r.ciclo || 1) === cicloView),
    [respostas, cicloView]
  );

  const respostasPorEscola = useMemo(() => {
    const map = new Map(respostasDoCiclo.map(r => [r.escola_id, r]));
    return escolas.map(e => ({ escola: e, resposta: map.get(e.id) || null }));
  }, [escolas, respostasDoCiclo]);

  const escolaById = useMemo(() => new Map(escolas.map(e => [e.id, e])), [escolas]);
  const respostaById = useMemo(() => new Map(respostas.map(r => [r.id, r])), [respostas]);

  // ── Lotes de atendimento ───────────────────────────────────────────────
  // Cada saldo novo informado pela FUNAP abre um lote. Lotes abertos: os que
  // têm capacidade cadastrada (ou atendimento) — sempre existe ao menos o Lote 1.
  const ultimoLote = useMemo(() => Math.max(
    1,
    ...Object.keys(capacidades).map(Number),
    ...atendimentos.map(a => Number(a.lote) || 1),
  ), [capacidades, atendimentos]);
  // Cada lote pertence ao ciclo em que foi aberto (sem capacidade = Ciclo 1).
  const cicloDoLote = (l: number) => Number(capacidades[String(l)]?.ciclo || 1);
  const lotesDoCiclo = useMemo(
    () => Array.from({ length: ultimoLote }, (_, i) => i + 1).filter(l => cicloDoLote(l) === cicloView),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [ultimoLote, capacidades, cicloView]
  );
  // 0 = o ciclo ainda não tem lote aberto.
  const loteAtual = loteSelecionado && lotesDoCiclo.includes(loteSelecionado)
    ? loteSelecionado
    : (lotesDoCiclo[lotesDoCiclo.length - 1] ?? 0);
  const semLote = loteAtual === 0;
  const capacidadeAtual = capacidades[String(loteAtual)] || null;
  // O próximo lote só abre depois que o último tem capacidade cadastrada, e
  // sempre no ciclo vigente.
  const podeAbrirNovoLote = !!capacidades[String(ultimoLote)] && cicloView === cicloAtual;
  const podeExcluirLote = !semLote && loteAtual === ultimoLote && loteAtual > 1;
  // Há lote anterior no mesmo ciclo — só aí faz sentido "atendida em parte antes".
  const temLoteAnteriorNoCiclo = !semLote && loteAtual > lotesDoCiclo[0];
  const rotuloLote = semLote ? 'sem lote aberto' : `Lote ${loteAtual}`;

  const atendimentosPorResposta = useMemo(() => {
    const map = new Map<string, Atendimento[]>();
    atendimentos.forEach(a => map.set(a.resposta_id, [...(map.get(a.resposta_id) || []), a]));
    map.forEach(lista => lista.sort((a, b) => Number(a.lote) - Number(b.lote)));
    return map;
  }, [atendimentos]);

  const atendimentoNoLote = (respostaId: string, lote: number) =>
    atendimentosPorResposta.get(respostaId)?.find(a => Number(a.lote) === lote) || null;

  // O que falta atender da escola no lote: solicitado − atendido nos outros lotes.
  const restanteNoLote = (resposta: Resposta, campo: CampoQtd, lote: number) => {
    const foraDoLote = (atendimentosPorResposta.get(resposta.id) || [])
      .filter(a => Number(a.lote) !== lote)
      .reduce((acc, a) => acc + qtdAtendida(a, campo), 0);
    return Math.max(0, Number(resposta[campo] || 0) - foraDoLote);
  };
  const totalRestanteNoLote = (resposta: Resposta, lote: number) =>
    CAMPOS_QTD.reduce((acc, c) => acc + restanteNoLote(resposta, c, lote), 0);
  const totalAtendidoEscola = (resposta: Resposta) =>
    (atendimentosPorResposta.get(resposta.id) || []).reduce((acc, a) => acc + totalAtendido(a), 0);

  const situacaoNoLote = (resposta: Resposta, lote: number): SituacaoLote => {
    const a = atendimentoNoLote(resposta.id, lote);
    if (a?.atendimento === 'ATENDIDA' || a?.atendimento === 'NAO_ATENDIDA') return a.atendimento;
    return totalRestanteNoLote(resposta, lote) === 0 ? 'COMPLETA' : 'A_DECIDIR';
  };

  // Já recebeu algo em um lote anterior (atendida em parte) — para priorizar,
  // no lote novo, as escolas que ainda não receberam nada.
  const atendidaEmLoteAnterior = (resposta: Resposta, lote: number) =>
    (atendimentosPorResposta.get(resposta.id) || [])
      .some(a => Number(a.lote) < lote && a.atendimento === 'ATENDIDA' && totalAtendido(a) > 0);

  const respostasFiltradas = useMemo(
    () => respostasPorEscola.filter(({ escola, resposta }) => {
      if (!escola.name.toLowerCase().includes(searchTerm.toLowerCase())) return false;
      if (filtroAtendimento === 'todos') return true;
      // Só entram no filtro de atendimento as escolas com algo a reformar.
      if (!resposta || totalItens(resposta) === 0) return false;
      const situacao = situacaoNoLote(resposta, loteAtual);
      if (filtroAtendimento === 'A_DECIDIR_NUNCA') return situacao === 'A_DECIDIR' && !atendidaEmLoteAnterior(resposta, loteAtual);
      if (filtroAtendimento === 'A_DECIDIR_PARCIAL') return situacao === 'A_DECIDIR' && atendidaEmLoteAnterior(resposta, loteAtual);
      return situacao === filtroAtendimento;
    }).sort((a, b) => {
      // Em "a decidir", as que nunca foram atendidas vêm primeiro (prioridade).
      if (filtroAtendimento !== 'A_DECIDIR' || !a.resposta || !b.resposta) return 0;
      return Number(atendidaEmLoteAnterior(a.resposta, loteAtual)) - Number(atendidaEmLoteAnterior(b.resposta, loteAtual));
    }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [respostasPorEscola, searchTerm, filtroAtendimento, atendimentosPorResposta, loteAtual]
  );

  const totalRespondido = respostasDoCiclo.length;
  const totalPendente = Math.max(0, escolas.length - totalRespondido);

  const atendidoNoLote = (lote: number, campo: CampoQtd) =>
    atendimentos.filter(a => Number(a.lote) === lote).reduce((acc, a) => acc + qtdAtendida(a, campo), 0);

  // Saldo do lote em montagem por item: capacidade do lote − soma do atendido nele.
  const saldoFunap = useMemo(() => {
    if (!capacidadeAtual) return null;
    return Object.fromEntries(CAMPOS_QTD.map(c => {
      const total = Number(capacidadeAtual[c] || 0);
      const atendido = atendidoNoLote(loteAtual, c);
      return [c, { capacidade: total, atendido, saldo: total - atendido }];
    })) as Record<CampoQtd, { capacidade: number; atendido: number; saldo: number }>;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [capacidadeAtual, atendimentos, loteAtual]);

  // Saldo disponível para esta escola no lote: o saldo do lote + o que ela mesma
  // já ocupa nele (ao editar, a quantidade atual dela volta para o saldo).
  const saldoDisponivelPara = (resposta: Resposta, campo: CampoQtd) => {
    if (!saldoFunap) return Infinity;
    const atual = atendimentoNoLote(resposta.id, loteAtual);
    const proprio = atual ? qtdAtendida(atual, campo) : 0;
    return Math.max(0, saldoFunap[campo].saldo + proprio);
  };

  const maximoAtendivel = (resposta: Resposta, campo: CampoQtd) =>
    Math.min(restanteNoLote(resposta, campo, loteAtual), saldoDisponivelPara(resposta, campo));

  const contagemAtendimento = useMemo(() => {
    const comItens = respostasDoCiclo.filter(r => totalItens(r) > 0);
    const situacoes = comItens.map(r => situacaoNoLote(r, loteAtual));
    const aDecidirParcial = comItens.filter(r => situacaoNoLote(r, loteAtual) === 'A_DECIDIR' && atendidaEmLoteAnterior(r, loteAtual)).length;
    const aDecidir = situacoes.filter(s => s === 'A_DECIDIR').length;
    return {
      atendidas: situacoes.filter(s => s === 'ATENDIDA').length,
      naoAtendidas: situacoes.filter(s => s === 'NAO_ATENDIDA').length,
      aDecidir,
      aDecidirParcial,
      aDecidirNunca: aDecidir - aDecidirParcial,
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [respostasDoCiclo, atendimentosPorResposta, loteAtual]);

  // Logística e relatório FUNAP só com os atendimentos marcados como atendidos
  // — "a decidir" e "não será atendida" ficam de fora —, separados por lote.
  const atendimentosAtendidos = useMemo(
    () => atendimentos
      .filter(a => a.atendimento === 'ATENDIDA' && totalAtendido(a) > 0)
      .sort((a, b) => Number(a.lote) - Number(b.lote) || a.escola_nome.localeCompare(b.escola_nome)),
    [atendimentos]
  );
  const lotesComAtendimento = useMemo(
    () => [...new Set(atendimentosAtendidos.map(a => Number(a.lote)))],
    [atendimentosAtendidos]
  );
  const atendimentosRelatorio = useMemo(
    () => loteRelatorio ? atendimentosAtendidos.filter(a => Number(a.lote) === loteRelatorio) : atendimentosAtendidos,
    [atendimentosAtendidos, loteRelatorio]
  );
  const lotesRelatorio = loteRelatorio ? [loteRelatorio] : lotesComAtendimento;

  const linhasRelatorio = useMemo(() => {
    type Linha = {
      lote: number; diretoria: string; cie: string; escola: string; endereco: string; codigoBem: string;
      carteiras: string; cadeiras: string; transporte: string;
      dataPrevista: string; quantidadeViagens: string; recebimento: string;
    };
    const linhas: Linha[] = [];
    atendimentosRelatorio.forEach(a => {
      const lote = Number(a.lote);
      const cie = respostaById.get(a.resposta_id)?.cie_code || escolaById.get(a.escola_id)?.cie_code || '-';
      const transporteLabel = a.transporte === 'SIM' ? 'SIM' : a.transporte === 'NAO' ? 'NÃO' : '-';
      const dataPrevista = a.data_prevista_transporte ? formatDate(a.data_prevista_transporte) : '-';
      const viagens = a.quantidade_viagens || '-';
      const endereco = formatEndereco(escolaById.get(a.escola_id)?.address);
      const recebimento = a.recebimento_data ? formatDate(a.recebimento_data) : '-';
      const cja05Carteiras = qtdAtendida(a, 'cja05_carteiras');
      const cja05Cadeiras = qtdAtendida(a, 'cja05_cadeiras');
      if (cja05Carteiras > 0 || cja05Cadeiras > 0) {
        linhas.push({
          lote, diretoria: DIRETORIA, cie, escola: a.escola_nome, endereco, codigoBem: 'CJA-05',
          carteiras: String(cja05Carteiras), cadeiras: String(cja05Cadeiras),
          transporte: transporteLabel, dataPrevista, quantidadeViagens: viagens, recebimento,
        });
      }
      const cja06Carteiras = qtdAtendida(a, 'cja06_carteiras');
      const cja06Cadeiras = qtdAtendida(a, 'cja06_cadeiras');
      if (cja06Carteiras > 0 || cja06Cadeiras > 0) {
        linhas.push({
          lote, diretoria: DIRETORIA, cie, escola: a.escola_nome, endereco, codigoBem: 'CJA-06',
          carteiras: String(cja06Carteiras), cadeiras: String(cja06Cadeiras),
          transporte: transporteLabel, dataPrevista, quantidadeViagens: viagens, recebimento,
        });
      }
    });
    // atendimentosRelatorio já vem ordenado por lote e escola.
    return linhas;
  }, [atendimentosRelatorio, respostaById, escolaById]);

  // ── Comparativo entre ciclos ───────────────────────────────────────────
  // Por ciclo: escolas que responderam, itens solicitados, decididos como
  // atendidos (em algum lote), já recebidos (escola confirmou) e pendentes.
  const comparativoCiclos = useMemo(() => numerosCiclos.map(n => {
    const doCiclo = respostas.filter(r => Number(r.ciclo || 1) === n);
    const ids = new Set(doCiclo.map(r => r.id));
    const atends = atendimentos.filter(a => ids.has(a.resposta_id) && a.atendimento === 'ATENDIDA');
    const solicitado = doCiclo.reduce((acc, r) => acc + totalItens(r), 0);
    const atendido = atends.reduce((acc, a) => acc + totalAtendido(a), 0);
    const recebido = atends.filter(a => a.recebimento_data).reduce((acc, a) => acc + totalAtendido(a), 0);
    return {
      ciclo: n,
      descricao: ciclos.find(c => Number(c.numero) === n)?.descricao || '',
      respondidas: doCiclo.length,
      confirmadas: doCiclo.filter(r => r.confirmado === 'TRUE').length,
      solicitado, atendido, recebido,
      pendente: Math.max(0, solicitado - atendido),
    };
  }), [numerosCiclos, respostas, atendimentos, ciclos]);

  // Resposta da mesma escola no ciclo anterior ao exibido (para comparar).
  const respostaCicloAnterior = (escolaId: string) => {
    for (let n = cicloView - 1; n >= 1; n--) {
      const r = respostas.find(x => x.escola_id === escolaId && Number(x.ciclo || 1) === n);
      if (r) return r;
    }
    return null;
  };

  // ── Relatório Mensal ────────────────────────────────────────────────────
  // Formulário de levantamento (não é um processo com etapas): "no mês" mede
  // quando a escola respondeu (data_resposta) e quando confirmou o Termo de
  // Conferência (confirmado_em — a resposta vira definitiva/travada nesse
  // momento, o equivalente mais próximo de uma "conclusão"). O restante é
  // sempre a fotografia atual (respondido/confirmado/pendente).
  const opcoesMesRelatorio = useMemo(() => {
    const opts: { key: string; label: string }[] = [];
    const base = new Date();
    for (let i = 0; i < 12; i++) {
      const d = new Date(base.getFullYear(), base.getMonth() - i, 1);
      const key = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
      opts.push({ key, label: d.toLocaleDateString('pt-BR', { month: 'long', year: 'numeric' }) });
    }
    return opts;
  }, []);

  const mesLabelRelatorio = (mesStr: string) => {
    const [ano, mesNum] = mesStr.split('-').map(Number);
    if (!ano || !mesNum) return mesStr;
    return new Date(ano, mesNum - 1, 1).toLocaleDateString('pt-BR', { month: 'long', year: 'numeric' });
  };

  const totalConfirmado = useMemo(() => respostasDoCiclo.filter(r => r.confirmado === 'TRUE').length, [respostasDoCiclo]);
  const totalRespondidoNaoConfirmado = totalRespondido - totalConfirmado;

  const situacaoChartData = useMemo(() => [
    { name: 'Confirmado', quantidade: totalConfirmado, color: '#10b981' },
    { name: 'Respondido (não confirmado)', quantidade: totalRespondidoNaoConfirmado, color: '#3b82f6' },
    { name: 'Pendente', quantidade: totalPendente, color: '#f59e0b' },
  ].filter(d => d.quantidade > 0), [totalConfirmado, totalRespondidoNaoConfirmado, totalPendente]);

  const totaisMobiliario = useMemo(() => respostasDoCiclo.reduce((acc, r) => {
    acc.carteiras += Number(r.cja05_carteiras || 0) + Number(r.cja06_carteiras || 0);
    acc.cadeiras += Number(r.cja05_cadeiras || 0) + Number(r.cja06_cadeiras || 0);
    return acc;
  }, { carteiras: 0, cadeiras: 0 }), [respostasDoCiclo]);

  const relatorioMetrics = useMemo(() => {
    const mes = relatorioMes;
    const respostasNoMes = respostasDoCiclo.filter(r => r.data_resposta?.startsWith(mes)).length;
    const confirmacoesNoMes = respostasDoCiclo.filter(r => r.confirmado === 'TRUE' && r.confirmado_em?.startsWith(mes)).length;

    const [anoSel, mesSelNum] = mes.split('-').map(Number);
    const tendencia = [];
    for (let i = 5; i >= 0; i--) {
      const d = new Date(anoSel, (mesSelNum - 1) - i, 1);
      const key = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
      const label = d.toLocaleDateString('pt-BR', { month: 'short', year: '2-digit' });
      const recebidas = respostasDoCiclo.filter(r => r.data_resposta?.startsWith(key)).length;
      const confirmadas = respostasDoCiclo.filter(r => r.confirmado === 'TRUE' && r.confirmado_em?.startsWith(key)).length;
      tendencia.push({ mes: label, Respostas: recebidas, Confirmações: confirmadas });
    }

    return { respostasNoMes, confirmacoesNoMes, tendencia };
  }, [relatorioMes, respostasDoCiclo]);

  // Relatório Mensal em PDF: mesma técnica já usada nas demais páginas
  // (html2canvas do bloco de cards + gráficos Recharts renderizado no modal + addImage).
  const gerarRelatorioMensalPdf = async () => {
    if (!relatorioRef.current) return;
    setGerandoRelatorioPdf(true);
    try {
      await new Promise(r => setTimeout(r, 400));
      const canvas = await html2canvas(relatorioRef.current, {
        scale: 2,
        useCORS: true,
        backgroundColor: '#ffffff',
      });
      const imgData = canvas.toDataURL('image/png');

      const doc = new jsPDF();
      const pdfWidth = doc.internal.pageSize.getWidth();
      const pdfHeight = doc.internal.pageSize.getHeight();
      const margin = 14;
      const currentY = 40;

      let printWidth = pdfWidth - margin * 2;
      let printHeight = (canvas.height * printWidth) / canvas.width;
      const maxHeight = pdfHeight - currentY - margin;
      if (printHeight > maxHeight) {
        const ratio = maxHeight / printHeight;
        printHeight = maxHeight;
        printWidth *= ratio;
      }
      doc.addImage(imgData, 'PNG', margin, currentY, printWidth, printHeight);

      addTimbradoAllPages(doc);
      doc.save(`Relatorio_Mensal_Reforma_FUNAP_${relatorioMes}.pdf`);
      setShowRelatorioModal(false);
    } catch (err) {
      console.error(err);
      alert('Houve um erro ao gerar o PDF. Tente novamente.');
    } finally {
      setGerandoRelatorioPdf(false);
    }
  };

  const sufixoArquivoLote = loteRelatorio ? `_Lote${loteRelatorio}` : '';

  // Relatório separado por lote de atendimento: um título + tabela por lote.
  const handleExportarPdf = () => {
    setExportingPdf(true);
    try {
      const doc = new jsPDF('landscape');
      const pageH = doc.internal.pageSize.getHeight();
      let currentY = TIMBRADO_HEADER_H + 6;
      doc.setFontSize(13);
      doc.setTextColor(15, 118, 110);
      doc.text('Levantamento de Reforma FUNAP — Carteiras e Cadeiras (CJA-05 / CJA-06)', 14, currentY);
      currentY += 6;
      doc.setFontSize(9);
      doc.setTextColor(100);
      doc.text(`Gerado em: ${new Date().toLocaleString('pt-BR')}`, 14, currentY);
      currentY += 8;

      lotesRelatorio.forEach(lote => {
        const linhasLote = linhasRelatorio.filter(l => l.lote === lote);
        if (linhasLote.length === 0) return;
        if (currentY > pageH - TIMBRADO_FOOTER_H - 30) {
          doc.addPage();
          currentY = TIMBRADO_HEADER_H + 6;
        }
        const escolasLote = new Set(linhasLote.map(l => l.escola)).size;
        const itensLote = linhasLote.reduce((acc, l) => acc + Number(l.carteiras) + Number(l.cadeiras), 0);
        doc.setFontSize(11);
        doc.setTextColor(15, 118, 110);
        doc.text(`Lote ${lote} de atendimento — ${escolasLote} escola(s), ${itensLote} item(ns)`, 14, currentY);
        currentY += 3;

        autoTable(doc, {
          startY: currentY,
          head: [['Diretoria', 'CIE', 'Escola', 'Endereço', 'Código do Bem', 'Carteiras', 'Cadeiras', 'Transporte', 'Data Prevista', 'Qtd. Viagens']],
          body: linhasLote.map(l => [l.diretoria, l.cie, l.escola, l.endereco, l.codigoBem, l.carteiras, l.cadeiras, l.transporte, l.dataPrevista, l.quantidadeViagens]),
          theme: 'grid',
          headStyles: { fillColor: [13, 148, 136], textColor: 255, fontStyle: 'bold' },
          styles: { fontSize: 7.5, cellPadding: 2.5 },
          columnStyles: { 3: { cellWidth: 65 } },
          alternateRowStyles: { fillColor: [248, 250, 252] },
          margin: { top: TIMBRADO_HEADER_H + 6, bottom: TIMBRADO_FOOTER_H + 6 },
        });
        currentY = (doc as any).lastAutoTable.finalY + 10;
      });

      addTimbradoAllPages(doc);
      doc.save(`Reforma_FUNAP${sufixoArquivoLote}_${new Date().toISOString().split('T')[0]}.pdf`);
    } catch (e) {
      console.error(e);
      alert('Erro ao gerar o PDF.');
    } finally {
      setExportingPdf(false);
    }
  };

  // Levantamento do ciclo exibido (PDF/Word) para enviar a outro setor: só as
  // escolas que responderam com algo a reformar (quem respondeu 0 fica de fora),
  // com a quantidade solicitada — não depende de lote.
  const respostasComItens = respostasDoCiclo.filter(r => totalItens(r) > 0);
  const handleExportarLevantamento = async (formato: 'pdf' | 'word') => {
    setExportandoLevantamento(formato);
    try {
      const linhas = [...respostasComItens]
        .sort((a, b) => a.escola_nome.localeCompare(b.escola_nome, 'pt-BR'))
        .flatMap(r => {
          const escola = escolaById.get(r.escola_id);
          // Logística só existe depois que a escola entra em algum lote.
          const atendidos = (atendimentosPorResposta.get(r.id) || []).filter(a => totalAtendido(a) > 0);
          const juntar = (valores: string[]) => [...new Set(valores.filter(Boolean))].join(' / ') || '-';
          const base = {
            diretoria: DIRETORIA,
            cie: r.cie_code || escola?.cie_code || '-',
            escola: r.escola_nome,
            endereco: formatEndereco(escola?.address),
            transporte: juntar(atendidos.map(a => a.transporte === 'NAO' ? 'NÃO' : a.transporte)),
            dataPrevista: juntar(atendidos.map(a => a.data_prevista_transporte && formatDate(a.data_prevista_transporte))),
            quantidadeViagens: juntar(atendidos.map(a => a.quantidade_viagens)),
          };
          const itens = [
            { codigoBem: 'CJA-05', carteiras: Number(r.cja05_carteiras || 0), cadeiras: Number(r.cja05_cadeiras || 0) },
            { codigoBem: 'CJA-06', carteiras: Number(r.cja06_carteiras || 0), cadeiras: Number(r.cja06_cadeiras || 0) },
          ].filter(i => i.carteiras > 0 || i.cadeiras > 0);
          return itens.map(i => ({ ...base, ...i }));
        });
      const dados = { ciclo: cicloView, totalEscolas: respostasComItens.length, linhas };
      const { baixarPdfLevantamento, baixarWordLevantamento } = await import('../lib/levantamentoFunapExport');
      if (formato === 'pdf') baixarPdfLevantamento(dados);
      else await baixarWordLevantamento(dados);
    } catch (e) {
      console.error(e);
      alert('Erro ao gerar o arquivo do levantamento.');
    } finally {
      setExportandoLevantamento(null);
    }
  };

  // Uma aba da planilha por lote de atendimento.
  const handleExportarExcel = () => {
    const wb = XLSX.utils.book_new();
    lotesRelatorio.forEach(lote => {
      const linhasLote = linhasRelatorio.filter(l => l.lote === lote);
      if (linhasLote.length === 0) return;
      const ws = XLSX.utils.json_to_sheet(linhasLote.map(l => ({
        'LOTE': l.lote,
        'DIRETORIA': l.diretoria,
        'CIE': l.cie,
        'ESCOLA': l.escola,
        'ENDEREÇO': l.endereco,
        'CÓDIGO DO BEM': l.codigoBem,
        'CARTEIRAS': l.carteiras,
        'CADEIRAS': l.cadeiras,
        'TRANSPORTE': l.transporte,
        'DATA PREVISTA PARA TRANSPORTE': l.dataPrevista,
        'QUANTIDADE VIAGENS': l.quantidadeViagens,
        'ATENDIMENTO CONFIRMADO PELA ESCOLA': l.recebimento,
      })));
      XLSX.utils.book_append_sheet(wb, ws, `Lote ${lote}`);
    });
    XLSX.writeFile(wb, `Reforma_FUNAP${sufixoArquivoLote}_${new Date().toISOString().split('T')[0]}.xlsx`);
  };

  const handleBaixarTermoPdf = (texto: string, escolaNome: string) => {
    const doc = new jsPDF('portrait');
    const margin = 16;
    const pageW = doc.internal.pageSize.getWidth();
    let y = TIMBRADO_HEADER_H + 10;
    doc.setFontSize(10);
    doc.setTextColor(20, 20, 20);
    const linhas = texto.split('\n');
    linhas.forEach(linha => {
      const wrapped = doc.splitTextToSize(linha || ' ', pageW - margin * 2);
      wrapped.forEach((w: string) => {
        if (y > doc.internal.pageSize.getHeight() - TIMBRADO_FOOTER_H - 10) {
          doc.addPage();
          y = TIMBRADO_HEADER_H + 10;
        }
        doc.text(w, margin, y);
        y += 5.5;
      });
    });
    addTimbradoAllPages(doc);
    doc.save(`Termo_Conferencia_FUNAP_${escolaNome.replace(/\s+/g, '_')}.pdf`);
  };

  const renderHistoricoItem = (item: HistoricoItem) => {
    let antes: Record<string, string> = {};
    let depois: Record<string, string> = {};
    try { antes = JSON.parse(item.dados_antes || '{}'); } catch { /* ignora */ }
    try { depois = JSON.parse(item.dados_depois || '{}'); } catch { /* ignora */ }

    // Registros anteriores aos ciclos não têm "ciclo" — eram todos do Ciclo 1.
    const noCiclo = ` (Ciclo ${depois.ciclo || antes.ciclo || 1})`;
    if (item.acao === 'criacao') {
      const resumo = Object.entries(depois).filter(([k]) => k !== 'ciclo').map(([k, v]) => `${CAMPO_LABEL[k] || k}: ${v}`).join(', ');
      return `Preencheu${noCiclo} — ${resumo}`;
    }
    // Registros anteriores aos lotes não têm "lote" — eram todos do Lote 1.
    const noLote = ['secomse', 'atendimento', 'logistica', 'recebimento', 'exclusao_lote'].includes(item.acao) ? ` (Lote ${depois.lote || 1})` : '';
    if (item.acao === 'recebimento') {
      return depois.recebimento_data
        ? `Escola confirmou o atendimento${noLote}: o transporte levou e trouxe os itens em ${formatDate(depois.recebimento_data)}${depois.recebimento_obs ? ` — obs.: ${depois.recebimento_obs}` : ''}`
        : `Desfez a confirmação de recebimento${noLote}`;
    }
    if (item.acao === 'exclusao_lote') {
      return `Lote excluído${noLote} — a decisão "${ATENDIMENTO_LABEL[antes.atendimento ?? ''] ?? antes.atendimento}" deixou de valer${depois.motivo ? ` — motivo: ${depois.motivo}` : ''}`;
    }
    if (item.acao === 'secomse') {
      return depois.secomse_enviado_em
        ? `Registrou o envio à SECOMSE (contratação do transporte)${noLote} em ${formatDateTime(depois.secomse_enviado_em)}`
        : `Desfez o registro de envio à SECOMSE${noLote}`;
    }
    if (item.acao === 'atendimento') {
      const situacao = ATENDIMENTO_LABEL[depois.atendimento ?? ''] ?? depois.atendimento;
      if (depois.atendimento === 'NAO_ATENDIDA') {
        return `Marcou como "${situacao}"${noLote} — motivo: ${depois.atendimento_motivo || '-'}`;
      }
      if (depois.atendimento === 'ATENDIDA') {
        const qtds = `CJA-05: ${depois.atend_cja05_carteiras || 0} cart. / ${depois.atend_cja05_cadeiras || 0} cad.; `
          + `CJA-06: ${depois.atend_cja06_carteiras || 0} cart. / ${depois.atend_cja06_cadeiras || 0} cad.`;
        return `Marcou como "${situacao}"${noLote} — ${qtds}${depois.atendimento_motivo ? ` — obs.: ${depois.atendimento_motivo}` : ''}`;
      }
      return `Marcou como "${situacao}"${noLote}`;
    }
    if (item.acao === 'confirmacao') {
      return `Confirmou o Termo de Conferência${noCiclo} — a quantidade informada não pode mais ser alterada.`;
    }
    const mudancas = Object.keys(depois)
      .filter(k => k !== 'lote' && k !== 'ciclo' && antes[k] !== depois[k])
      .map(k => `${CAMPO_LABEL[k] || k}: ${antes[k] ?? '-'} → ${depois[k] ?? '-'}`);
    const prefixo = item.acao === 'logistica' ? `Atualizou a logística${noLote}` : `Editou a resposta${noCiclo}`;
    return mudancas.length > 0 ? `${prefixo} — ${mudancas.join('; ')}` : `${prefixo} sem alterar os valores.`;
  };

  // Escola: a resposta do ciclo vigente (as anteriores ficam só para consulta).
  const minhaResposta = respostas.find(r => r.escola_id === userSchoolId && Number(r.ciclo || 1) === cicloAtual) || null;
  const minhasRespostasAnteriores = respostas
    .filter(r => r.escola_id === userSchoolId && Number(r.ciclo || 1) < cicloAtual)
    .sort((a, b) => Number(b.ciclo || 1) - Number(a.ciclo || 1));
  // Escola: lotes em que foi selecionada (a função só devolve os dela, ATENDIDA).
  const meusAtendimentos = isSchoolManager
    ? [...atendimentos].sort((a, b) => Number(b.lote) - Number(a.lote))
    : [];
  const hojeLocal = toDatetimeLocal(new Date().toISOString()).slice(0, 10);
  const confirmado = minhaResposta?.confirmado === 'TRUE';
  const quantidadeTotalMinhaResposta = minhaResposta
    ? Number(minhaResposta.cja05_carteiras || 0) + Number(minhaResposta.cja05_cadeiras || 0)
      + Number(minhaResposta.cja06_carteiras || 0) + Number(minhaResposta.cja06_cadeiras || 0)
    : 0;

  const abrirModalConfirmacao = () => setShowTermoModal(true);

  const textoTermoPreview = minhaResposta && !confirmado
    ? montarTextoTermo({
        quantidade: quantidadeTotalMinhaResposta,
        escolaNome: minhaResposta.escola_nome,
        cieCode: minhaResposta.cie_code,
        nomeDiretor: userName,
        data: new Date(),
      })
    : '';

  if (loading) {
    return (
      <div className="p-6 flex items-center justify-center">
        <Loader2 className="animate-spin text-teal-600" size={28} />
      </div>
    );
  }

  return (
    <div className="p-4 md:p-6 space-y-6 max-w-7xl mx-auto">
      {/* Header */}
      <div className="flex items-center justify-between flex-wrap gap-3">
        <div>
          <h1 className="text-2xl font-bold text-slate-800 flex items-center gap-2">
            <Wrench className="text-teal-600" size={28} />
            Reforma FUNAP — Carteiras e Cadeiras
          </h1>
          <p className="text-slate-500 text-sm mt-1">
            Levantamento de itens dos conjuntos de aluno CJA-05 (verde) e CJA-06 (azul) que precisam de reforma
          </p>
        </div>
        <div className="flex gap-2 flex-wrap">
          <button
            onClick={() => {
              fetchJanela(); fetchRespostas(); fetchCiclos(); fetchAtendimentos();
              if (isAdmin) { fetchJanelas(); fetchLinkPlanilha(); }
              if (isAdmin || isReadOnlyViewer) fetchCapacidade();
              if (isSchoolManager) fetchPendenteAnterior();
            }}
            className="flex items-center gap-2 px-3 py-2 text-slate-600 border border-slate-200 rounded-lg hover:bg-slate-50 transition-colors text-sm"
          >
            <RefreshCw size={16} />
            Atualizar
          </button>
          {isAdmin && planilhaUrl && (
            <a
              href={planilhaUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="flex items-center gap-2 px-3 py-2 text-emerald-700 border border-emerald-200 bg-emerald-50 rounded-lg hover:bg-emerald-100 transition-colors text-sm font-medium"
            >
              <ExternalLink size={16} />
              Abrir Planilha
            </a>
          )}
        </div>
      </div>

      {!hasAccess && (
        <div className="bg-white rounded-xl border border-slate-100 shadow-sm p-6 text-center text-slate-400 text-sm">
          <Wrench size={36} className="mx-auto mb-2 opacity-30" />
          Seu perfil não tem acesso a este módulo.
        </div>
      )}

      {hasAccess && (
        <>
          {/* Cronômetro / status do prazo */}
          <div className={`rounded-xl border shadow-sm p-4 flex items-center justify-between flex-wrap gap-3 ${
            statusJanela.fase === 'aberto' ? 'bg-teal-50 border-teal-200'
              : statusJanela.fase === 'encerrado' ? 'bg-slate-100 border-slate-200'
              : 'bg-amber-50 border-amber-200'
          }`}>
            <div className="flex items-center gap-3">
              <Clock className={
                statusJanela.fase === 'aberto' ? 'text-teal-600' : statusJanela.fase === 'encerrado' ? 'text-slate-400' : 'text-amber-600'
              } size={24} />
              <div>
                {statusJanela.fase === 'sem_janela' && (
                  <p className="text-sm font-semibold text-slate-600">Nenhum prazo de preenchimento configurado ainda.</p>
                )}
                {statusJanela.fase === 'inativo' && (
                  <p className="text-sm font-semibold text-slate-600">O prazo de preenchimento está desativado no momento.</p>
                )}
                {statusJanela.fase === 'aguardando' && (
                  <>
                    <p className="text-sm font-semibold text-amber-700">Formulário abre em {formatCountdown(statusJanela.alvo!)}</p>
                    <p className="text-xs text-amber-600">Abertura: {formatDateTime(janela?.data_inicio)}</p>
                  </>
                )}
                {statusJanela.fase === 'aberto' && (
                  <>
                    <p className="text-sm font-semibold text-teal-700">Tempo restante para responder: {formatCountdown(statusJanela.alvo!)}</p>
                    <p className="text-xs text-teal-600">Encerra em: {formatDateTime(janela?.data_fim)}</p>
                  </>
                )}
                {statusJanela.fase === 'encerrado' && (
                  <>
                    <p className="text-sm font-semibold text-slate-600">Formulário encerrado</p>
                    <p className="text-xs text-slate-500">Prazo terminou em: {formatDateTime(janela?.data_fim)}</p>
                  </>
                )}
              </div>
            </div>
            {isAdmin && statusJanela.fase !== 'aberto' && (
              <button
                onClick={() => setActiveTab('janela')}
                className="text-xs font-medium text-teal-700 border border-teal-200 bg-white px-3 py-1.5 rounded-lg hover:bg-teal-50"
              >
                Configurar prazo
              </button>
            )}
          </div>

          {/* Cartões de referência visual */}
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            {([
              { id: 'cja05' as const, label: 'CJA-05 (Verde)', color: 'border-emerald-300 bg-emerald-50', url: cja05Url, ok: cja05ImgOk, setOk: setCja05ImgOk },
              { id: 'cja06' as const, label: 'CJA-06 (Azul)', color: 'border-blue-300 bg-blue-50', url: cja06Url, ok: cja06ImgOk, setOk: setCja06ImgOk },
            ]).map(card => (
              <div key={card.id} className={`rounded-xl border-2 ${card.color} p-4 flex items-center gap-4`}>
                <div className="w-24 h-24 rounded-lg bg-white border border-slate-200 flex items-center justify-center overflow-hidden shrink-0">
                  {card.ok ? (
                    <img
                      src={card.url}
                      alt={card.label}
                      className="w-full h-full object-contain"
                      onError={() => card.setOk(false)}
                    />
                  ) : (
                    <ImageIcon className="text-slate-300" size={32} />
                  )}
                </div>
                <div className="flex-1">
                  <p className="font-bold text-slate-800">{card.label}</p>
                  <p className="text-xs text-slate-500 mt-0.5">Conjunto de aluno — carteira e cadeira</p>
                  {isAdmin && (
                    <label className="inline-flex items-center gap-1.5 mt-2 text-xs font-medium text-slate-600 border border-slate-300 bg-white px-2.5 py-1 rounded-lg cursor-pointer hover:bg-slate-50">
                      {uploadingImg === card.id ? <Loader2 size={13} className="animate-spin" /> : <Upload size={13} />}
                      {uploadingImg === card.id ? 'Enviando...' : 'Trocar imagem'}
                      <input
                        type="file"
                        accept="image/*"
                        className="hidden"
                        disabled={uploadingImg !== null}
                        onChange={(e) => handleUploadImagem(e, card.id)}
                      />
                    </label>
                  )}
                </div>
              </div>
            ))}
          </div>

          {/* Tabs */}
          <div className="flex gap-1 border-b border-slate-200 overflow-x-auto">
            {visibleTabs.map(t => (
              <button
                key={t.id}
                onClick={() => setActiveTab(t.id)}
                className={`flex items-center gap-2 px-4 py-2.5 text-sm font-medium whitespace-nowrap border-b-2 transition-colors ${
                  activeTab === t.id ? 'border-teal-600 text-teal-700' : 'border-transparent text-slate-500 hover:text-slate-700'
                }`}
              >
                {t.icon}
                {t.label}
              </button>
            ))}
          </div>

          {/* Aba: Preencher */}
          {activeTab === 'preencher' && isSchoolManager && (
            <div className="space-y-4">
            {meusAtendimentos.length > 0 && (
              <div className="bg-white rounded-xl border border-teal-200 shadow-sm p-5 space-y-3">
                <div>
                  <p className="font-bold text-slate-800 text-sm flex items-center gap-2">
                    <Truck size={16} className="text-teal-600" /> Atendimentos FUNAP da sua escola
                  </p>
                  <p className="text-xs text-slate-500 mt-0.5">
                    Sua escola foi selecionada para reforma nos lotes abaixo. Depois que o transporte levar e trazer
                    os itens, confirme o atendimento informando a data.
                  </p>
                </div>
                <div className="space-y-2">
                  {meusAtendimentos.map(a => (
                    <div key={a.id} className={`rounded-lg border p-3 flex items-start justify-between gap-3 flex-wrap ${
                      a.recebimento_data ? 'border-emerald-200 bg-emerald-50/50' : 'border-amber-200 bg-amber-50/50'
                    }`}>
                      <div className="text-xs text-slate-600 space-y-0.5">
                        <p className="text-sm font-bold text-slate-800">Lote {a.lote} — {totalAtendido(a)} item(ns)</p>
                        <p>CJA-05: {a.atend_cja05_carteiras || 0} carteira(s) / {a.atend_cja05_cadeiras || 0} cadeira(s) · CJA-06: {a.atend_cja06_carteiras || 0} carteira(s) / {a.atend_cja06_cadeiras || 0} cadeira(s)</p>
                        {a.data_prevista_transporte && <p>Data prevista do transporte: <strong>{formatDate(a.data_prevista_transporte)}</strong></p>}
                        {a.recebimento_data && (
                          <p className="text-emerald-700">
                            <CheckCircle2 size={12} className="inline mr-1" />
                            Atendimento confirmado em <strong>{formatDate(a.recebimento_data)}</strong> por {a.recebimento_por}
                            {a.recebimento_obs && ` — ${a.recebimento_obs}`}
                          </p>
                        )}
                      </div>
                      {!a.recebimento_data && (
                        <button
                          onClick={() => setRecebimentoModal({ atendimento: a, data: '', obs: '', declaracao: false })}
                          className="flex items-center gap-1.5 px-3 py-2 bg-teal-600 text-white rounded-lg text-xs font-medium hover:bg-teal-700"
                        >
                          <PackageCheck size={14} /> Confirmar atendimento
                        </button>
                      )}
                    </div>
                  ))}
                </div>
              </div>
            )}

            <div className="bg-white rounded-xl border border-slate-100 shadow-sm p-5 space-y-5">
              {/* No 1º ciclo algumas escolas informaram o total de itens que possuem. */}
              <div className="bg-amber-50 border-2 border-amber-300 rounded-lg p-4 text-sm text-amber-900 flex items-start gap-3">
                <AlertTriangle size={22} className="shrink-0 mt-0.5 text-amber-600" />
                <div className="space-y-1">
                  <p className="font-bold">Informe somente os itens que PRECISAM DE REFORMA.</p>
                  <p>
                    Não é a quantidade total de carteiras e cadeiras que a escola possui. Conte apenas as que estão
                    danificadas e precisam ser reformadas pela FUNAP. Se nenhuma precisa de reforma, informe 0.
                  </p>
                  <p className="text-xs text-amber-800">
                    Exemplo: a escola tem 400 carteiras CJA-05 e 35 estão quebradas → informe <strong>35</strong>, não 400.
                  </p>
                </div>
              </div>
              {cicloAtual > 1 && (
                <div className="bg-indigo-50 border border-indigo-200 rounded-lg p-3 text-xs text-indigo-800 flex items-start gap-2">
                  <RotateCcw size={16} className="shrink-0 mt-0.5" />
                  <span>
                    <strong>Ciclo {cicloAtual} do levantamento.</strong> Responda de novo com a quantidade atual de itens a reformar.
                    {!minhaResposta && pendenteAnterior && (
                      <> O formulário já vem com o que ainda <strong>falta atender do Ciclo {pendenteAnterior.ciclo}</strong> ({' '}
                        {CAMPOS_QTD.reduce((acc, c) => acc + (pendenteAnterior.pendente[c] || 0), 0)} item(ns) de{' '}
                        {CAMPOS_QTD.reduce((acc, c) => acc + (pendenteAnterior.solicitado[c] || 0), 0)} solicitados) — confira e ajuste se precisar.</>
                    )}
                    {' '}Esta resposta vale só para o Ciclo {cicloAtual}; as respostas dos ciclos anteriores não são alteradas.
                  </span>
                </div>
              )}

              <div className="bg-red-50 border border-red-200 rounded-lg p-3 text-xs text-red-700 flex items-start gap-2">
                <AlertTriangle size={16} className="shrink-0 mt-0.5" />
                <span>
                  <strong>Atenção:</strong> a FUNAP não realiza reforma de conjuntos com a ferragem danificada ou enferrujada.
                  Se a ferragem da carteira ou da cadeira estiver nessa condição, <strong>não inclua esse item na contagem abaixo</strong> —
                  separe-o para cadastro como inservível.
                </span>
              </div>

              {minhaResposta && (
                <div className="bg-slate-50 border border-slate-200 rounded-lg p-3 text-xs text-slate-600 flex items-center gap-2">
                  <CheckCircle2 size={16} className="text-teal-600 shrink-0" />
                  Respondido por <strong>{minhaResposta.respondente_nome}</strong> em {formatDateTime(minhaResposta.data_resposta)}.
                  {minhaResposta.data_ultima_edicao && minhaResposta.data_ultima_edicao !== minhaResposta.data_resposta && (
                    <> Última edição por <strong>{minhaResposta.editado_por_nome}</strong> em {formatDateTime(minhaResposta.data_ultima_edicao)}.</>
                  )}
                </div>
              )}

              {confirmado && (
                <div className="bg-emerald-50 border border-emerald-200 rounded-lg p-3 text-xs text-emerald-700 flex items-center gap-2">
                  <CheckCircle2 size={16} className="shrink-0" />
                  Quantidade confirmada por <strong>{minhaResposta?.confirmado_por}</strong> em {formatDateTime(minhaResposta?.confirmado_em)} —
                  não é mais possível alterar os valores informados.
                </div>
              )}

              {statusJanela.fase !== 'aberto' && !confirmado && (
                <div className="bg-amber-50 border border-amber-200 rounded-lg p-3 text-xs text-amber-700 flex items-center gap-2">
                  <AlertTriangle size={16} className="shrink-0" />
                  {statusJanela.fase === 'aguardando' && 'O formulário ainda não está aberto para preenchimento.'}
                  {statusJanela.fase === 'encerrado' && 'O prazo de preenchimento já foi encerrado.'}
                  {(statusJanela.fase === 'sem_janela' || statusJanela.fase === 'inativo') && 'Não há um prazo de preenchimento ativo no momento.'}
                </div>
              )}

              <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
                <div className="border-2 border-emerald-200 bg-emerald-50/50 rounded-xl p-4 space-y-3">
                  <p className="font-bold text-emerald-800 text-sm">CJA-05 (Verde)</p>
                  <div>
                    <label className="text-xs font-semibold text-slate-500">Carteiras que <u>precisam de reforma</u></label>
                    <input
                      type="number" min={0} disabled={statusJanela.fase !== 'aberto' || confirmado}
                      value={form.cja05_carteiras}
                      onChange={e => setForm({ ...form, cja05_carteiras: e.target.value })}
                      className="w-full mt-1 p-2.5 border border-slate-200 rounded-lg text-sm disabled:bg-slate-100 disabled:text-slate-400"
                    />
                  </div>
                  <div>
                    <label className="text-xs font-semibold text-slate-500">Cadeiras que <u>precisam de reforma</u></label>
                    <input
                      type="number" min={0} disabled={statusJanela.fase !== 'aberto' || confirmado}
                      value={form.cja05_cadeiras}
                      onChange={e => setForm({ ...form, cja05_cadeiras: e.target.value })}
                      className="w-full mt-1 p-2.5 border border-slate-200 rounded-lg text-sm disabled:bg-slate-100 disabled:text-slate-400"
                    />
                  </div>
                </div>

                <div className="border-2 border-blue-200 bg-blue-50/50 rounded-xl p-4 space-y-3">
                  <p className="font-bold text-blue-800 text-sm">CJA-06 (Azul)</p>
                  <div>
                    <label className="text-xs font-semibold text-slate-500">Carteiras que <u>precisam de reforma</u></label>
                    <input
                      type="number" min={0} disabled={statusJanela.fase !== 'aberto' || confirmado}
                      value={form.cja06_carteiras}
                      onChange={e => setForm({ ...form, cja06_carteiras: e.target.value })}
                      className="w-full mt-1 p-2.5 border border-slate-200 rounded-lg text-sm disabled:bg-slate-100 disabled:text-slate-400"
                    />
                  </div>
                  <div>
                    <label className="text-xs font-semibold text-slate-500">Cadeiras que <u>precisam de reforma</u></label>
                    <input
                      type="number" min={0} disabled={statusJanela.fase !== 'aberto' || confirmado}
                      value={form.cja06_cadeiras}
                      onChange={e => setForm({ ...form, cja06_cadeiras: e.target.value })}
                      className="w-full mt-1 p-2.5 border border-slate-200 rounded-lg text-sm disabled:bg-slate-100 disabled:text-slate-400"
                    />
                  </div>
                </div>
              </div>

              <div className="flex gap-2 flex-wrap">
                {!confirmado && (
                  <button
                    onClick={handleSalvarResposta}
                    disabled={saving || statusJanela.fase !== 'aberto'}
                    className="flex items-center gap-2 px-4 py-2.5 bg-teal-600 text-white rounded-lg font-medium text-sm hover:bg-teal-700 disabled:bg-slate-300 disabled:cursor-not-allowed"
                  >
                    {saving ? <Loader2 size={16} className="animate-spin" /> : <Save size={16} />}
                    {minhaResposta ? 'Salvar edição' : 'Enviar resposta'}
                  </button>
                )}
                {minhaResposta && !confirmado && (
                  <button
                    onClick={abrirModalConfirmacao}
                    className="flex items-center gap-2 px-4 py-2.5 bg-emerald-600 text-white rounded-lg font-medium text-sm hover:bg-emerald-700"
                  >
                    <FileCheck size={16} />
                    Confirmar quantidade informada
                  </button>
                )}
                {confirmado && (
                  <button
                    onClick={abrirModalConfirmacao}
                    className="flex items-center gap-2 px-4 py-2.5 text-slate-600 border border-slate-200 rounded-lg font-medium text-sm hover:bg-slate-50"
                  >
                    <FileCheck size={16} />
                    Ver Termo de Conferência
                  </button>
                )}
              </div>
            </div>

            {minhasRespostasAnteriores.length > 0 && (
              <div className="bg-white rounded-xl border border-slate-100 shadow-sm p-5">
                <p className="font-bold text-slate-800 text-sm flex items-center gap-2 mb-2">
                  <History size={16} className="text-slate-400" /> Respostas de ciclos anteriores (somente leitura)
                </p>
                <div className="overflow-x-auto">
                  <table className="w-full text-xs">
                    <thead className="bg-slate-50 text-slate-500 uppercase">
                      <tr>
                        <th className="text-left p-2">Ciclo</th>
                        <th className="text-center p-2">CJA-05 (Cart./Cad.)</th>
                        <th className="text-center p-2">CJA-06 (Cart./Cad.)</th>
                        <th className="text-center p-2">Solicitado</th>
                        <th className="text-center p-2">Atendido</th>
                        <th className="text-left p-2">Respondido em</th>
                      </tr>
                    </thead>
                    <tbody>
                      {minhasRespostasAnteriores.map(r => {
                        const atendido = atendimentos.filter(a => a.resposta_id === r.id).reduce((acc, a) => acc + totalAtendido(a), 0);
                        return (
                          <tr key={r.id} className="border-t border-slate-100">
                            <td className="p-2 font-semibold text-slate-700">Ciclo {r.ciclo || 1}</td>
                            <td className="p-2 text-center">{r.cja05_carteiras || 0} / {r.cja05_cadeiras || 0}</td>
                            <td className="p-2 text-center">{r.cja06_carteiras || 0} / {r.cja06_cadeiras || 0}</td>
                            <td className="p-2 text-center">{totalItens(r)}</td>
                            <td className="p-2 text-center">{atendido}</td>
                            <td className="p-2 text-slate-500">{formatDateTime(r.data_resposta)}</td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              </div>
            )}
            </div>
          )}

          {/* Aba: Respostas */}
          {activeTab === 'respostas' && (isAdmin || isReadOnlyViewer) && (
            <div className="space-y-4">
              {/* Ciclos de levantamento: qual ciclo exibir + comparativo */}
              <div className="bg-white rounded-xl border border-slate-100 shadow-sm p-4 space-y-3">
                <div className="flex items-center gap-2 flex-wrap">
                  <span className="text-xs font-semibold text-slate-500 uppercase mr-1 flex items-center gap-1">
                    <RotateCcw size={14} /> Ciclo do levantamento
                  </span>
                  {numerosCiclos.map(n => (
                    <button
                      key={n}
                      onClick={() => { setCicloSelecionado(n); setLoteSelecionado(null); }}
                      className={`px-3 py-1.5 rounded-lg text-xs font-semibold border transition-colors ${
                        n === cicloView
                          ? 'bg-indigo-600 border-indigo-600 text-white'
                          : 'bg-white border-slate-200 text-slate-600 hover:bg-slate-50'
                      }`}
                    >
                      Ciclo {n}{n === cicloAtual ? ' (vigente)' : ''}
                    </button>
                  ))}
                  {isAdmin && (
                    <button
                      onClick={() => setNovoCicloModal({ descricao: '', data_inicio: '', data_fim: '' })}
                      title="As escolas terão que responder o formulário de novo; as respostas anteriores ficam guardadas."
                      className="flex items-center gap-1 px-3 py-1.5 rounded-lg text-xs font-medium border border-dashed border-indigo-300 text-indigo-700 hover:bg-indigo-50"
                    >
                      <Plus size={13} /> Novo ciclo
                    </button>
                  )}
                </div>
                {isAdmin && (
                  <div className="flex items-center gap-2 flex-wrap">
                    <span className="text-xs text-slate-500 mr-1">
                      Levantamento do Ciclo {cicloView} — só as {respostasComItens.length} escola(s) que responderam com itens a reformar:
                    </span>
                    <button
                      onClick={() => handleExportarLevantamento('word')}
                      disabled={!!exportandoLevantamento || respostasComItens.length === 0}
                      className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium text-blue-700 border border-blue-200 bg-blue-50 hover:bg-blue-100 disabled:opacity-50"
                    >
                      {exportandoLevantamento === 'word' ? <Loader2 size={13} className="animate-spin" /> : <FileDown size={13} />} Baixar Word
                    </button>
                    <button
                      onClick={() => handleExportarLevantamento('pdf')}
                      disabled={!!exportandoLevantamento || respostasComItens.length === 0}
                      className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium text-red-700 border border-red-200 bg-red-50 hover:bg-red-100 disabled:opacity-50"
                    >
                      {exportandoLevantamento === 'pdf' ? <Loader2 size={13} className="animate-spin" /> : <FileDown size={13} />} Baixar PDF
                    </button>
                  </div>
                )}
                {numerosCiclos.length > 1 && (
                  <div className="overflow-x-auto">
                    <p className="text-xs font-semibold text-slate-500 mb-1 flex items-center gap-1">
                      <GitCompare size={13} /> Comparativo entre ciclos (em itens)
                    </p>
                    <table className="w-full text-xs">
                      <thead className="bg-slate-50 text-slate-500 uppercase">
                        <tr>
                          <th className="text-left p-2">Ciclo</th>
                          <th className="text-center p-2">Escolas que responderam</th>
                          <th className="text-center p-2">Confirmadas</th>
                          <th className="text-center p-2">Solicitado</th>
                          <th className="text-center p-2">Atendido (lotes)</th>
                          <th className="text-center p-2">Recebido (escola confirmou)</th>
                          <th className="text-center p-2">Pendente</th>
                        </tr>
                      </thead>
                      <tbody>
                        {comparativoCiclos.map(c => (
                          <tr key={c.ciclo} className={`border-t border-slate-100 ${c.ciclo === cicloView ? 'bg-indigo-50/50' : ''}`}>
                            <td className="p-2 font-semibold text-slate-700">
                              Ciclo {c.ciclo}{c.descricao && <span className="font-normal text-slate-500"> — {c.descricao}</span>}
                            </td>
                            <td className="p-2 text-center">{c.respondidas}</td>
                            <td className="p-2 text-center">{c.confirmadas}</td>
                            <td className="p-2 text-center font-semibold">{c.solicitado}</td>
                            <td className="p-2 text-center text-teal-700">{c.atendido}</td>
                            <td className="p-2 text-center text-emerald-700">{c.recebido}</td>
                            <td className="p-2 text-center text-amber-700">{c.pendente}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>

              {/* Lotes de atendimento: capacidade FUNAP e saldo do lote em montagem */}
              <div className="bg-white rounded-xl border border-slate-100 shadow-sm p-4">
                <div className="flex items-center gap-2 flex-wrap mb-3">
                  <span className="text-xs font-semibold text-slate-500 uppercase mr-1">Lote de atendimento</span>
                  {semLote && <span className="text-xs text-slate-400">Nenhum lote aberto no Ciclo {cicloView}.</span>}
                  {lotesDoCiclo.map(l => (
                    <button
                      key={l}
                      onClick={() => setLoteSelecionado(l)}
                      className={`px-3 py-1.5 rounded-lg text-xs font-semibold border transition-colors ${
                        l === loteAtual
                          ? 'bg-teal-600 border-teal-600 text-white'
                          : 'bg-white border-slate-200 text-slate-600 hover:bg-slate-50'
                      }`}
                    >
                      Lote {l}
                    </button>
                  ))}
                  {isAdmin && podeAbrirNovoLote && (
                    <button
                      onClick={() => abrirModalCapacidade(ultimoLote + 1)}
                      title="Recebeu um novo saldo da FUNAP? Cadastre a capacidade para montar o próximo lote."
                      className="flex items-center gap-1 px-3 py-1.5 rounded-lg text-xs font-medium border border-dashed border-teal-300 text-teal-700 hover:bg-teal-50"
                    >
                      <Plus size={13} /> Novo lote (saldo FUNAP)
                    </button>
                  )}
                  {isAdmin && podeExcluirLote && (
                    <button
                      onClick={() => handleExcluirLote(loteAtual)}
                      disabled={excluindoLote}
                      title="Lote cadastrado por engano? Exclui a capacidade e as decisões deste lote."
                      className="flex items-center gap-1 px-3 py-1.5 rounded-lg text-xs font-medium border border-red-200 text-red-700 hover:bg-red-50 disabled:opacity-50 ml-auto"
                    >
                      {excluindoLote ? <Loader2 size={13} className="animate-spin" /> : <Trash2 size={13} />} Excluir Lote {loteAtual}
                    </button>
                  )}
                </div>
                {!semLote && (<>
                <div className="flex items-start justify-between flex-wrap gap-2 mb-3">
                  <div>
                    <p className="font-bold text-slate-800 text-sm flex items-center gap-2">
                      <Package size={16} className="text-teal-600" /> Capacidade de atendimento FUNAP — Lote {loteAtual}
                    </p>
                    {capacidadeAtual ? (
                      <p className="text-xs text-slate-500 mt-0.5">
                        Cadastrada por {capacidadeAtual.autor_nome} em {formatDateTime(capacidadeAtual.data_registro)}
                        {capacidadeAtual.observacao && ` — ${capacidadeAtual.observacao}`}
                      </p>
                    ) : (
                      <p className="text-xs text-slate-500 mt-0.5">
                        Ainda não cadastrada — sem ela não há controle de saldo ao atender as escolas.
                      </p>
                    )}
                  </div>
                  {isAdmin && (
                    <button
                      onClick={() => abrirModalCapacidade(loteAtual)}
                      className="flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-teal-700 border border-teal-200 bg-teal-50 rounded-lg hover:bg-teal-100"
                    >
                      <Pencil size={13} /> {capacidadeAtual ? `Editar capacidade do Lote ${loteAtual}` : `Cadastrar capacidade do Lote ${loteAtual}`}
                    </button>
                  )}
                </div>
                {saldoFunap && (
                  <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
                    {CAMPOS_QTD.map(c => {
                      const s = saldoFunap[c];
                      const pct = s.capacidade > 0 ? Math.min(100, (s.atendido / s.capacidade) * 100) : 0;
                      return (
                        <div key={c} className={`rounded-lg border p-3 ${c.startsWith('cja05') ? 'border-emerald-200' : 'border-blue-200'}`}>
                          <p className="text-xs font-semibold text-slate-600">{CAMPO_LABEL[c]}</p>
                          <p className={`text-2xl font-bold mt-1 ${s.saldo < 0 ? 'text-red-600' : s.saldo === 0 ? 'text-slate-400' : 'text-teal-600'}`}>
                            {s.saldo}
                            <span className="text-xs font-normal text-slate-400"> de saldo</span>
                          </p>
                          <div className="h-1.5 bg-slate-100 rounded-full mt-2 overflow-hidden">
                            <div
                              className={`h-full ${s.saldo < 0 ? 'bg-red-500' : c.startsWith('cja05') ? 'bg-emerald-500' : 'bg-blue-500'}`}
                              style={{ width: `${pct}%` }}
                            />
                          </div>
                          <p className="text-[11px] text-slate-500 mt-1">
                            {s.atendido} atendido(s) de {s.capacidade}
                          </p>
                        </div>
                      );
                    })}
                  </div>
                )}
                {saldoFunap && CAMPOS_QTD.some(c => saldoFunap[c].saldo < 0) && (
                  <p className="text-xs text-red-600 mt-2 flex items-center gap-1">
                    <AlertTriangle size={13} /> O atendido passou da capacidade em algum item — reduza a quantidade de alguma escola ou revise a capacidade.
                  </p>
                )}
                </>)}
              </div>

              <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-6 gap-4">
                {[
                  { label: 'Total de Escolas', value: escolas.length, bg: 'bg-blue-50', text: 'text-blue-600' },
                  { label: 'Respondido', value: totalRespondido, bg: 'bg-emerald-50', text: 'text-emerald-600' },
                  { label: 'Pendente', value: totalPendente, bg: 'bg-amber-50', text: 'text-amber-600' },
                  { label: `Atendidas — ${rotuloLote}`, value: contagemAtendimento.atendidas, bg: 'bg-teal-50', text: 'text-teal-600' },
                  { label: `Não atendidas — ${rotuloLote}`, value: contagemAtendimento.naoAtendidas, bg: 'bg-red-50', text: 'text-red-600' },
                  {
                    label: `A decidir — ${rotuloLote}`, value: contagemAtendimento.aDecidir, bg: 'bg-slate-50', text: 'text-slate-600',
                    detalhe: temLoteAnteriorNoCiclo ? `${contagemAtendimento.aDecidirNunca} nunca atendida(s) · ${contagemAtendimento.aDecidirParcial} parcial(is)` : '',
                  },
                ].map((card: { label: string; value: number; bg: string; text: string; detalhe?: string }) => (
                  <div key={card.label} className="bg-white rounded-xl border border-slate-100 shadow-sm p-4">
                    <p className="text-xs text-slate-500 font-medium">{card.label}</p>
                    <p className={`text-2xl font-bold ${card.text}`}>{card.value}</p>
                    {card.detalhe && <p className="text-[11px] text-slate-500 mt-0.5">{card.detalhe}</p>}
                  </div>
                ))}
              </div>

              <div className="flex flex-col md:flex-row gap-2">
                <div className="relative flex-1">
                  <Search size={16} className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
                  <input
                    value={searchTerm}
                    onChange={e => setSearchTerm(e.target.value)}
                    placeholder="Buscar escola..."
                    className="w-full pl-9 pr-3 py-2.5 border border-slate-200 rounded-lg text-sm"
                  />
                </div>
                <select
                  value={filtroAtendimento}
                  onChange={e => setFiltroAtendimento(e.target.value as FiltroAtendimento)}
                  className="px-3 py-2.5 border border-slate-200 rounded-lg text-sm bg-white"
                >
                  <option value="todos">Todas as escolas</option>
                  <option value="ATENDIDA">Atendidas — {rotuloLote}</option>
                  <option value="NAO_ATENDIDA">Não atendidas — {rotuloLote}</option>
                  <option value="A_DECIDIR">A decidir — {rotuloLote}{temLoteAnteriorNoCiclo ? ' (nunca atendidas primeiro)' : ''}</option>
                  {temLoteAnteriorNoCiclo && <option value="A_DECIDIR_NUNCA">A decidir — nunca atendidas</option>}
                  {temLoteAnteriorNoCiclo && <option value="A_DECIDIR_PARCIAL">A decidir — atendidas em parte antes</option>}
                </select>
              </div>

              <div className="bg-white rounded-xl border border-slate-100 shadow-sm overflow-x-auto">
                <table className="w-full text-sm">
                  <thead className="bg-slate-50 text-slate-500 text-xs uppercase">
                    <tr>
                      <th className="text-left p-3">Escola</th>
                      <th className="text-left p-3">CIE</th>
                      <th className="text-center p-3">CJA-05 (Cart./Cad.)</th>
                      <th className="text-center p-3">CJA-06 (Cart./Cad.)</th>
                      <th className="text-left p-3">Status</th>
                      <th className="text-left p-3">Atendimento FUNAP — {rotuloLote}</th>
                      <th className="text-left p-3">Última edição</th>
                      <th className="text-left p-3">Histórico</th>
                    </tr>
                  </thead>
                  <tbody>
                    {respostasFiltradas.map(({ escola, resposta }) => (
                      <tr key={escola.id} className="border-t border-slate-100">
                        <td className="p-3 font-medium text-slate-700">{escola.name}</td>
                        <td className="p-3 text-slate-500">{escola.cie_code || '-'}</td>
                        {(() => {
                          const anterior = cicloView > 1 ? respostaCicloAnterior(escola.id) : null;
                          const celula = (cart: CampoQtd, cad: CampoQtd) => (
                            <td className="p-3 text-center text-slate-600">
                              {resposta ? `${resposta[cart] || 0} / ${resposta[cad] || 0}` : '-'}
                              {anterior && (
                                <p className="text-[11px] text-slate-400" title={`Resposta do Ciclo ${anterior.ciclo || 1}`}>
                                  C{anterior.ciclo || 1}: {anterior[cart] || 0} / {anterior[cad] || 0}
                                </p>
                              )}
                            </td>
                          );
                          return (<>
                            {celula('cja05_carteiras', 'cja05_cadeiras')}
                            {celula('cja06_carteiras', 'cja06_cadeiras')}
                          </>);
                        })()}
                        <td className="p-3">
                          {resposta?.confirmado === 'TRUE' ? (
                            <span className="inline-flex items-center gap-1 text-teal-700 bg-teal-50 px-2 py-0.5 rounded-full text-xs font-medium">
                              <FileCheck size={12} /> Confirmado
                            </span>
                          ) : resposta ? (
                            <span className="inline-flex items-center gap-1 text-emerald-700 bg-emerald-50 px-2 py-0.5 rounded-full text-xs font-medium">
                              <CheckCircle2 size={12} /> Respondido
                            </span>
                          ) : (
                            <span className="inline-flex items-center gap-1 text-amber-700 bg-amber-50 px-2 py-0.5 rounded-full text-xs font-medium">
                              <AlertTriangle size={12} /> Pendente
                            </span>
                          )}
                          {isAdmin && cicloView === cicloAtual && resposta?.confirmado !== 'TRUE' && (
                            <button
                              onClick={() => abrirRespostaRegional(escola, resposta)}
                              className="mt-1.5 flex items-center gap-1 px-2 py-1 text-xs font-medium text-teal-700 border border-teal-200 rounded-lg hover:bg-teal-50 whitespace-nowrap"
                            >
                              <Pencil size={12} /> {resposta ? 'Editar resposta' : 'Responder pela escola'}
                            </button>
                          )}
                        </td>
                        <td className="p-3 min-w-[210px]">
                          {!resposta ? (
                            <span className="text-slate-300">-</span>
                          ) : totalItens(resposta) === 0 ? (
                            <span className="text-xs text-slate-400">Nada a reformar</span>
                          ) : (() => {
                            const situacao = situacaoNoLote(resposta, loteAtual);
                            const noLote = atendimentoNoLote(resposta.id, loteAtual);
                            const outrosLotes = (atendimentosPorResposta.get(resposta.id) || [])
                              .filter(a => Number(a.lote) !== loteAtual && a.atendimento === 'ATENDIDA');
                            const solicitado = totalItens(resposta);
                            const atendidoTotal = totalAtendidoEscola(resposta);
                            return (
                              <div className="space-y-1">
                                {situacao === 'ATENDIDA' && noLote && (
                                  <>
                                    <span className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-xs font-medium border ${
                                      atendidoTotal < solicitado ? 'text-blue-700 bg-blue-50 border-blue-200' : 'text-teal-700 bg-teal-50 border-teal-200'
                                    }`}>
                                      <ThumbsUp size={12} /> {atendidoTotal < solicitado ? 'Atendida parcialmente' : 'Será atendida'}
                                    </span>
                                    <p className="text-xs text-slate-600">
                                      <strong>{totalAtendido(noLote)}</strong> neste lote
                                      {outrosLotes.length > 0 && ` · ${atendidoTotal} no total`} · de {solicitado} itens
                                    </p>
                                    <p className="text-[11px] text-slate-500">
                                      CJA-05: {noLote.atend_cja05_carteiras || 0}/{noLote.atend_cja05_cadeiras || 0} · CJA-06: {noLote.atend_cja06_carteiras || 0}/{noLote.atend_cja06_cadeiras || 0}
                                    </p>
                                    {noLote.atendimento_motivo && (
                                      <p className="text-xs text-slate-500 max-w-[220px]" title={noLote.atendimento_motivo}>
                                        {noLote.atendimento_motivo}
                                      </p>
                                    )}
                                    {noLote.recebimento_data ? (
                                      <p className="text-[11px] text-emerald-700 flex items-center gap-1">
                                        <PackageCheck size={11} /> Escola confirmou o atendimento em {formatDate(noLote.recebimento_data)}
                                      </p>
                                    ) : (
                                      <p className="text-[11px] text-amber-600">Aguardando a escola confirmar o atendimento</p>
                                    )}
                                  </>
                                )}
                                {situacao === 'NAO_ATENDIDA' && noLote && (
                                  <>
                                    <span className="inline-flex items-center gap-1 text-red-700 bg-red-50 border border-red-200 px-2 py-0.5 rounded-full text-xs font-medium">
                                      <Ban size={12} /> Não será atendida
                                    </span>
                                    <p className="text-xs text-slate-500 max-w-[220px]" title={noLote.atendimento_motivo}>
                                      {noLote.atendimento_motivo}
                                    </p>
                                  </>
                                )}
                                {situacao === 'COMPLETA' && (
                                  <span className="inline-flex items-center gap-1 text-teal-700 bg-teal-50 border border-teal-200 px-2 py-0.5 rounded-full text-xs font-medium">
                                    <CheckCircle2 size={12} /> Atendida integralmente
                                  </span>
                                )}
                                {situacao === 'A_DECIDIR' && temLoteAnteriorNoCiclo && (
                                  atendidaEmLoteAnterior(resposta, loteAtual) ? (
                                    <span className="inline-flex items-center gap-1 text-blue-700 bg-blue-50 border border-blue-200 px-2 py-0.5 rounded-full text-xs font-medium">
                                      <Layers size={12} /> Atendida em parte antes
                                    </span>
                                  ) : (
                                    <span className="inline-flex items-center gap-1 text-amber-700 bg-amber-50 border border-amber-200 px-2 py-0.5 rounded-full text-xs font-medium">
                                      <AlertTriangle size={12} /> Ainda não atendida
                                    </span>
                                  )
                                )}
                                {situacao === 'A_DECIDIR' && (
                                  <p className="text-xs text-slate-400">
                                    A decidir{outrosLotes.length > 0 && ` — faltam ${totalRestanteNoLote(resposta, loteAtual)} de ${solicitado} itens`}
                                  </p>
                                )}
                                {outrosLotes.map(a => (
                                  <p key={a.id} className="text-[11px] text-slate-500 flex items-center gap-1">
                                    <Layers size={11} className="text-slate-400" /> Lote {a.lote}: {totalAtendido(a)} item(ns)
                                  </p>
                                ))}
                                {noLote && (
                                  <p className="text-[11px] text-slate-400">
                                    {noLote.atendimento_por} · {formatDateTime(noLote.atendimento_em)}
                                  </p>
                                )}
                                {isAdmin && !semLote && situacao !== 'COMPLETA' && !noLote?.recebimento_data && (
                                  savingAtendimentoId === resposta.id ? (
                                    <Loader2 size={14} className="animate-spin text-teal-600" />
                                  ) : (
                                    <div className="flex gap-1 flex-wrap">
                                      <button
                                        onClick={() => abrirModalAtendimento(resposta, 'ATENDIDA')}
                                        className="flex items-center gap-1 px-2 py-1 text-xs font-medium text-teal-700 border border-teal-200 rounded-lg hover:bg-teal-50"
                                      >
                                        <ThumbsUp size={12} /> {situacao === 'ATENDIDA' ? 'Alterar qtd.' : 'Atender'}
                                      </button>
                                      {situacao !== 'NAO_ATENDIDA' && (
                                        <button
                                          onClick={() => abrirModalAtendimento(resposta, 'NAO_ATENDIDA')}
                                          className="flex items-center gap-1 px-2 py-1 text-xs font-medium text-red-700 border border-red-200 rounded-lg hover:bg-red-50"
                                        >
                                          <Ban size={12} /> Não atender
                                        </button>
                                      )}
                                      {noLote && (
                                        <button
                                          onClick={() => {
                                            if (confirm(`Voltar "${escola.name}" para "A decidir" no Lote ${loteAtual}?`)) handleDefinirAtendimento(resposta, loteAtual, '');
                                          }}
                                          className="flex items-center gap-1 px-2 py-1 text-xs font-medium text-slate-500 border border-slate-200 rounded-lg hover:bg-slate-50"
                                        >
                                          <Undo2 size={12} /> Desfazer
                                        </button>
                                      )}
                                    </div>
                                  )
                                )}
                              </div>
                            );
                          })()}
                        </td>
                        <td className="p-3 text-xs text-slate-500">
                          {resposta ? `${formatDateTime(resposta.data_ultima_edicao)} · ${resposta.editado_por_nome}` : '-'}
                        </td>
                        <td className="p-3">
                          {resposta && (
                            <button
                              onClick={() => { setSelectedEscolaId(escola.id); fetchHistorico(escola.id); }}
                              className="flex items-center gap-1 text-teal-600 hover:text-teal-800 text-xs font-medium"
                            >
                              <History size={14} /> Ver
                            </button>
                          )}
                        </td>
                      </tr>
                    ))}
                    {respostasFiltradas.length === 0 && (
                      <tr>
                        <td colSpan={8} className="p-6 text-center text-slate-400 text-sm">Nenhuma escola encontrada.</td>
                      </tr>
                    )}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {/* Aba: Janela */}
          {activeTab === 'janela' && isAdmin && (
            <div className="space-y-4">
              <div className="bg-white rounded-xl border border-indigo-100 shadow-sm p-5 space-y-3">
                <div className="flex items-start justify-between gap-3 flex-wrap">
                  <div>
                    <p className="font-bold text-slate-800 text-sm flex items-center gap-2">
                      <RotateCcw size={16} className="text-indigo-600" /> Ciclos de levantamento — vigente: Ciclo {cicloAtual}
                    </p>
                    <p className="text-xs text-slate-500 mt-0.5 max-w-2xl">
                      Um novo ciclo pede que todas as escolas respondam o formulário de novo. O formulário de cada escola já vem
                      com o que ainda falta atender do ciclo anterior, e ela pode editar. As respostas dos ciclos anteriores
                      não mudam e ficam disponíveis para comparação na aba Respostas.
                    </p>
                  </div>
                  <button
                    onClick={() => setNovoCicloModal({ descricao: '', data_inicio: '', data_fim: '' })}
                    className="flex items-center gap-2 px-4 py-2 bg-indigo-600 text-white rounded-lg font-medium text-sm hover:bg-indigo-700"
                  >
                    <Plus size={16} /> Iniciar Ciclo {cicloAtual + 1}
                  </button>
                </div>
                <div className="flex flex-wrap gap-2">
                  {numerosCiclos.map(n => {
                    const c = ciclos.find(x => Number(x.numero) === n);
                    return (
                      <div key={n} className={`text-xs rounded-lg border px-3 py-2 ${n === cicloAtual ? 'border-indigo-300 bg-indigo-50' : 'border-slate-200'}`}>
                        <p className="font-semibold text-slate-700">Ciclo {n}{c?.descricao ? ` — ${c.descricao}` : ''}</p>
                        {c?.data_registro && <p className="text-slate-500">Iniciado em {formatDateTime(c.data_registro)} por {c.autor_nome}</p>}
                      </div>
                    );
                  })}
                </div>
              </div>

              <div className="bg-white rounded-xl border border-slate-100 shadow-sm p-5 space-y-4">
                <p className="font-bold text-slate-800 text-sm">Definir novo prazo de preenchimento (Ciclo {cicloAtual})</p>
                <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                  <div>
                    <label className="text-xs font-semibold text-slate-500">Início</label>
                    <input
                      type="datetime-local"
                      value={janelaForm.data_inicio}
                      onChange={e => setJanelaForm({ ...janelaForm, data_inicio: e.target.value })}
                      className="w-full mt-1 p-2.5 border border-slate-200 rounded-lg text-sm"
                    />
                  </div>
                  <div>
                    <label className="text-xs font-semibold text-slate-500">Fim</label>
                    <input
                      type="datetime-local"
                      value={janelaForm.data_fim}
                      onChange={e => setJanelaForm({ ...janelaForm, data_fim: e.target.value })}
                      className="w-full mt-1 p-2.5 border border-slate-200 rounded-lg text-sm"
                    />
                  </div>
                </div>
                <label className="flex items-center gap-2 text-sm text-slate-600">
                  <input
                    type="checkbox"
                    checked={janelaForm.ativo}
                    onChange={e => setJanelaForm({ ...janelaForm, ativo: e.target.checked })}
                  />
                  Prazo ativo
                </label>
                <button
                  onClick={handleDefinirJanela}
                  disabled={saving}
                  className="flex items-center gap-2 px-4 py-2.5 bg-teal-600 text-white rounded-lg font-medium text-sm hover:bg-teal-700 disabled:bg-slate-300"
                >
                  {saving ? <Loader2 size={16} className="animate-spin" /> : <Save size={16} />}
                  Salvar prazo
                </button>
              </div>

              {janelas.length > 0 && (
                <div className="bg-white rounded-xl border border-slate-100 shadow-sm overflow-x-auto">
                  <p className="p-4 pb-0 font-bold text-slate-800 text-sm">Histórico de prazos configurados</p>
                  <table className="w-full text-sm mt-2">
                    <thead className="bg-slate-50 text-slate-500 text-xs uppercase">
                      <tr>
                        <th className="text-left p-3">Ciclo</th>
                        <th className="text-left p-3">Início</th>
                        <th className="text-left p-3">Fim</th>
                        <th className="text-left p-3">Ativo</th>
                        <th className="text-left p-3">Definido por</th>
                        <th className="text-left p-3">Em</th>
                      </tr>
                    </thead>
                    <tbody>
                      {janelas.map(j => (
                        <tr key={j.id} className="border-t border-slate-100">
                          <td className="p-3">{j.ciclo || 1}</td>
                          <td className="p-3">{formatDateTime(j.data_inicio)}</td>
                          <td className="p-3">{formatDateTime(j.data_fim)}</td>
                          <td className="p-3">{j.ativo === 'TRUE' ? 'Sim' : 'Não'}</td>
                          <td className="p-3">{j.autor_nome}</td>
                          <td className="p-3 text-xs text-slate-500">{formatDateTime(j.data_registro)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          )}

          {/* Aba: Relatório */}
          {activeTab === 'relatorio' && isAdmin && (
            <div className="space-y-4">
              {statusJanela.fase === 'aberto' && (
                <div className="bg-amber-50 border border-amber-200 rounded-lg p-3 text-xs text-amber-700 flex items-center gap-2">
                  <AlertTriangle size={16} className="shrink-0" />
                  O prazo de preenchimento ainda está aberto — as respostas podem mudar até o fechamento.
                </div>
              )}

              {lotesComAtendimento.length > 0 && (
                <div className="flex items-center gap-2 flex-wrap">
                  <span className="text-xs font-semibold text-slate-500 uppercase mr-1 flex items-center gap-1">
                    <Layers size={14} /> Lote de atendimento
                  </span>
                  {[null, ...lotesComAtendimento].map(l => (
                    <button
                      key={l ?? 'todos'}
                      onClick={() => setLoteRelatorio(l)}
                      className={`px-3 py-1.5 rounded-lg text-xs font-semibold border transition-colors ${
                        loteRelatorio === l
                          ? 'bg-teal-600 border-teal-600 text-white'
                          : 'bg-white border-slate-200 text-slate-600 hover:bg-slate-50'
                      }`}
                    >
                      {l === null ? 'Todos (separados por lote)' : `Lote ${l}`}
                    </button>
                  ))}
                </div>
              )}

              <div className="flex gap-2 flex-wrap">
                <button
                  onClick={() => setShowRelatorioModal(true)}
                  className="flex items-center gap-2 px-3 py-2 text-teal-700 border border-teal-200 bg-teal-50 rounded-lg hover:bg-teal-100 transition-colors text-sm font-medium"
                >
                  <ClipboardList size={16} />
                  Relatório Mensal
                </button>
                <button
                  onClick={handleExportarPdf}
                  disabled={exportingPdf || linhasRelatorio.length === 0}
                  className="flex items-center gap-2 px-3 py-2 text-red-700 border border-red-200 bg-red-50 rounded-lg hover:bg-red-100 transition-colors text-sm font-medium disabled:opacity-50"
                >
                  {exportingPdf ? <Loader2 size={16} className="animate-spin" /> : <FileDown size={16} />}
                  Exportar PDF
                </button>
                <button
                  onClick={handleExportarExcel}
                  disabled={linhasRelatorio.length === 0}
                  className="flex items-center gap-2 px-3 py-2 text-emerald-700 border border-emerald-200 bg-emerald-50 rounded-lg hover:bg-emerald-100 transition-colors text-sm font-medium disabled:opacity-50"
                >
                  <FileSpreadsheet size={16} />
                  Exportar Excel
                </button>
              </div>

              <div className="bg-blue-50 border border-blue-200 rounded-lg p-3 text-xs text-blue-700 flex items-start gap-2">
                <Send size={16} className="shrink-0 mt-0.5" />
                <span>
                  As respostas coletadas neste levantamento foram encaminhadas à <strong>SECOMSE</strong> para o estudo
                  da logística de transporte e da reforma dos conjuntos de aluno junto à <strong>FUNAP</strong>.
                </span>
              </div>

              <div className="bg-white rounded-xl border border-slate-100 shadow-sm p-4">
                <p className="font-bold text-slate-800 text-sm mb-1 flex items-center gap-2">
                  <Truck size={16} className="text-slate-400" /> Logística de transporte
                </p>
                <p className="text-xs text-slate-500 mb-3">
                  Preencha o transporte, a data prevista e o nº de viagens de cada escola antes de exportar.
                  {' '}Aparecem aqui só as escolas marcadas como atendidas na aba Respostas, com a quantidade que a FUNAP vai atender.
                  {!semLote && contagemAtendimento.aDecidir > 0 && ` Ainda há ${contagemAtendimento.aDecidir} escola(s) com atendimento a decidir no Lote ${loteAtual}.`}
                </p>
                {atendimentosRelatorio.length > 0 && (() => {
                  const enviadas = atendimentosRelatorio.filter(r => r.secomse_enviado_em).length;
                  const faltam = atendimentosRelatorio.length - enviadas;
                  return (
                    <div className={`mb-3 text-xs rounded-lg border px-3 py-2 flex items-center gap-2 ${
                      faltam === 0 ? 'bg-teal-50 border-teal-200 text-teal-700' : 'bg-amber-50 border-amber-200 text-amber-700'
                    }`}>
                      <Send size={14} className="shrink-0" />
                      <span>
                        Enviadas à SECOMSE para contratar o transporte: <strong>{enviadas} de {atendimentosRelatorio.length}</strong>
                        {faltam > 0 && ` — faltam ${faltam}.`}
                      </span>
                    </div>
                  );
                })()}
                <div className="overflow-x-auto">
                  <table className="w-full text-sm">
                    <thead className="bg-slate-50 text-slate-500 text-xs uppercase">
                      <tr>
                        <th className="text-left p-2">Escola</th>
                        <th className="text-left p-2">Endereço</th>
                        <th className="text-center p-2">Qtd. atendida</th>
                        <th className="text-left p-2">Transporte</th>
                        <th className="text-left p-2">Data Prevista</th>
                        <th className="text-left p-2">Qtd. Viagens</th>
                        <th className="text-left p-2">Atualizado por</th>
                        <th className="text-left p-2"></th>
                        <th className="text-left p-2">Envio SECOMSE</th>
                        <th className="text-left p-2">Atendimento (escola)</th>
                      </tr>
                    </thead>
                    <tbody>
                      {atendimentosRelatorio.map((atend, idx) => {
                        const edit = getLogisticaEdit(atend);
                        const solicitado = totalItens(respostaById.get(atend.resposta_id) ?? ({} as Resposta));
                        const parcial = totalAtendido(atend) < solicitado;
                        const inicioLote = idx === 0 || atendimentosRelatorio[idx - 1].lote !== atend.lote;
                        return (
                          <React.Fragment key={atend.id}>
                          {inicioLote && (
                            <tr className="bg-teal-50/60 border-t border-teal-100">
                              <td colSpan={10} className="p-2 text-xs font-bold text-teal-800 uppercase">
                                Lote {atend.lote} de atendimento{numerosCiclos.length > 1 && ` — Ciclo ${cicloDoLote(Number(atend.lote))}`}
                              </td>
                            </tr>
                          )}
                          <tr className="border-t border-slate-100">
                            <td className="p-2 font-medium text-slate-700">{atend.escola_nome}</td>
                            <td className="p-2 text-xs text-slate-500 max-w-xs">{formatEndereco(escolaById.get(atend.escola_id)?.address)}</td>
                            <td className="p-2 text-center whitespace-nowrap">
                              <p className="text-sm font-bold text-slate-700">
                                {totalAtendido(atend)}
                                {parcial && <span className="text-xs font-normal text-slate-400"> de {solicitado}</span>}
                              </p>
                              <p className="text-[11px] text-slate-500">
                                CJA-05: {atend.atend_cja05_carteiras || 0} cart. / {atend.atend_cja05_cadeiras || 0} cad.
                              </p>
                              <p className="text-[11px] text-slate-500">
                                CJA-06: {atend.atend_cja06_carteiras || 0} cart. / {atend.atend_cja06_cadeiras || 0} cad.
                              </p>
                            </td>
                            <td className="p-2">
                              <select
                                value={edit.transporte || ''}
                                onChange={e => setLogisticaField(atend, 'transporte', e.target.value)}
                                className="p-1.5 border border-slate-200 rounded-lg text-xs"
                              >
                                <option value="">-</option>
                                <option value="SIM">SIM</option>
                                <option value="NAO">NÃO</option>
                              </select>
                            </td>
                            <td className="p-2">
                              <input
                                type="date"
                                value={edit.data_prevista_transporte ? edit.data_prevista_transporte.split('T')[0] : ''}
                                onChange={e => setLogisticaField(atend, 'data_prevista_transporte', e.target.value)}
                                className="p-1.5 border border-slate-200 rounded-lg text-xs"
                              />
                            </td>
                            <td className="p-2">
                              <input
                                type="number" min={0}
                                value={edit.quantidade_viagens || ''}
                                onChange={e => setLogisticaField(atend, 'quantidade_viagens', e.target.value)}
                                className="w-20 p-1.5 border border-slate-200 rounded-lg text-xs"
                              />
                            </td>
                            <td className="p-2 text-xs text-slate-500">
                              {atend.logistica_atualizada_por
                                ? `${atend.logistica_atualizada_por} · ${formatDateTime(atend.logistica_atualizada_em)}`
                                : '-'}
                            </td>
                            <td className="p-2">
                              <button
                                onClick={() => handleSalvarLogistica(atend)}
                                disabled={savingLogisticaId === atend.id}
                                className="flex items-center gap-1 text-teal-600 hover:text-teal-800 text-xs font-medium"
                              >
                                {savingLogisticaId === atend.id ? <Loader2 size={13} className="animate-spin" /> : <Save size={13} />}
                                Salvar
                              </button>
                            </td>
                            <td className="p-2 min-w-[200px]">
                              {savingEnvioId === atend.id ? (
                                <Loader2 size={14} className="animate-spin text-teal-600" />
                              ) : envioSecomseEdit?.id === atend.id ? (
                                <div className="flex items-center gap-1">
                                  <input
                                    type="datetime-local"
                                    value={envioSecomseEdit.valor}
                                    onChange={e => setEnvioSecomseEdit({ id: atend.id, valor: e.target.value })}
                                    className="p-1.5 border border-slate-200 rounded-lg text-xs"
                                  />
                                  <button
                                    onClick={() => handleDefinirEnvioSecomse(atend, envioSecomseEdit.valor)}
                                    disabled={!envioSecomseEdit.valor}
                                    title="Salvar"
                                    className="p-1 text-teal-600 hover:text-teal-800 disabled:text-slate-300"
                                  >
                                    <Save size={14} />
                                  </button>
                                  <button
                                    onClick={() => setEnvioSecomseEdit(null)}
                                    title="Cancelar"
                                    className="p-1 text-slate-400 hover:text-slate-600"
                                  >
                                    <X size={14} />
                                  </button>
                                </div>
                              ) : atend.secomse_enviado_em ? (
                                <div>
                                  <span className="inline-flex items-center gap-1 text-teal-700 bg-teal-50 border border-teal-200 px-2 py-0.5 rounded-full text-xs font-medium">
                                    <Send size={11} /> Enviado
                                  </span>
                                  <p className="text-xs text-slate-600 mt-0.5">{formatDateTime(atend.secomse_enviado_em)}</p>
                                  <p className="text-[11px] text-slate-400">por {atend.secomse_registrado_por}</p>
                                  <div className="flex gap-2 mt-0.5">
                                    <button
                                      onClick={() => setEnvioSecomseEdit({ id: atend.id, valor: toDatetimeLocal(atend.secomse_enviado_em) })}
                                      className="text-[11px] text-teal-600 hover:underline"
                                    >
                                      Editar
                                    </button>
                                    <button
                                      onClick={() => {
                                        if (confirm(`Desfazer o envio à SECOMSE de "${atend.escola_nome}"?`)) handleDefinirEnvioSecomse(atend, '');
                                      }}
                                      className="text-[11px] text-slate-500 hover:underline"
                                    >
                                      Desfazer
                                    </button>
                                  </div>
                                </div>
                              ) : (
                                <button
                                  onClick={() => setEnvioSecomseEdit({ id: atend.id, valor: toDatetimeLocal(new Date().toISOString()) })}
                                  className="flex items-center gap-1 px-2 py-1 text-xs font-medium text-amber-700 border border-amber-200 bg-amber-50 rounded-lg hover:bg-amber-100"
                                >
                                  <Send size={12} /> Marcar como enviado
                                </button>
                              )}
                            </td>
                            <td className="p-2 min-w-[170px]">
                              {atend.recebimento_data ? (
                                <div>
                                  <span className="inline-flex items-center gap-1 text-emerald-700 bg-emerald-50 border border-emerald-200 px-2 py-0.5 rounded-full text-xs font-medium">
                                    <PackageCheck size={11} /> Confirmado
                                  </span>
                                  <p className="text-xs text-slate-600 mt-0.5">Atendida em {formatDate(atend.recebimento_data)}</p>
                                  <p className="text-[11px] text-slate-400">por {atend.recebimento_por}</p>
                                  {atend.recebimento_obs && <p className="text-[11px] text-slate-500">{atend.recebimento_obs}</p>}
                                  <button
                                    onClick={() => handleDesfazerRecebimento(atend)}
                                    className="text-[11px] text-slate-500 hover:underline mt-0.5"
                                  >
                                    Desfazer
                                  </button>
                                </div>
                              ) : (
                                <span className="text-xs text-amber-600">Aguardando a escola</span>
                              )}
                            </td>
                          </tr>
                          </React.Fragment>
                        );
                      })}
                      {atendimentosRelatorio.length === 0 && (
                        <tr>
                          <td colSpan={10} className="p-6 text-center text-slate-400 text-sm">Nenhuma escola marcada como atendida ainda.</td>
                        </tr>
                      )}
                    </tbody>
                  </table>
                </div>
              </div>

              <div className="bg-white rounded-xl border border-slate-100 shadow-sm overflow-x-auto">
                <p className="p-4 pb-0 font-bold text-slate-800 text-sm">Prévia do relatório (modelo FUNAP)</p>
                <table className="w-full text-sm mt-2">
                  <thead className="bg-slate-50 text-slate-500 text-xs uppercase">
                    <tr>
                      <th className="text-left p-2">Diretoria</th>
                      <th className="text-left p-2">CIE</th>
                      <th className="text-left p-2">Escola</th>
                      <th className="text-left p-2">Endereço</th>
                      <th className="text-left p-2">Código do Bem</th>
                      <th className="text-center p-2">Carteiras</th>
                      <th className="text-center p-2">Cadeiras</th>
                      <th className="text-center p-2">Transporte</th>
                      <th className="text-left p-2">Data Prevista</th>
                      <th className="text-center p-2">Qtd. Viagens</th>
                    </tr>
                  </thead>
                  <tbody>
                    {linhasRelatorio.map((l, i) => (
                      <React.Fragment key={i}>
                      {(i === 0 || linhasRelatorio[i - 1].lote !== l.lote) && (
                        <tr className="bg-teal-50/60 border-t border-teal-100">
                          <td colSpan={10} className="p-2 text-xs font-bold text-teal-800 uppercase">
                            Lote {l.lote} de atendimento
                          </td>
                        </tr>
                      )}
                      <tr className="border-t border-slate-100">
                        <td className="p-2">{l.diretoria}</td>
                        <td className="p-2">{l.cie}</td>
                        <td className="p-2">{l.escola}</td>
                        <td className="p-2 text-xs text-slate-500">{l.endereco}</td>
                        <td className="p-2">
                          <span className={`px-1.5 py-0.5 rounded text-xs font-bold ${l.codigoBem === 'CJA-05' ? 'bg-emerald-100 text-emerald-700' : 'bg-blue-100 text-blue-700'}`}>
                            {l.codigoBem}
                          </span>
                        </td>
                        <td className="p-2 text-center">{l.carteiras}</td>
                        <td className="p-2 text-center">{l.cadeiras}</td>
                        <td className="p-2 text-center">{l.transporte}</td>
                        <td className="p-2">{l.dataPrevista}</td>
                        <td className="p-2 text-center">{l.quantidadeViagens}</td>
                      </tr>
                      </React.Fragment>
                    ))}
                    {linhasRelatorio.length === 0 && (
                      <tr>
                        <td colSpan={10} className="p-6 text-center text-slate-400 text-sm">Nenhuma escola marcada como atendida ainda.</td>
                      </tr>
                    )}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </>
      )}

      {/* Modal: Relatório Mensal (PDF) */}
      {isAdmin && showRelatorioModal && (
        <div className="fixed inset-0 z-[110] bg-slate-900/80 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl shadow-2xl w-full max-w-3xl max-h-[90vh] flex flex-col">
            <div className="flex items-center justify-between p-5 border-b border-slate-100">
              <h2 className="text-lg font-bold text-slate-800 flex items-center gap-2">
                <ClipboardList size={20} className="text-teal-600" /> Relatório Mensal
              </h2>
              <button onClick={() => setShowRelatorioModal(false)} className="p-2 hover:bg-slate-100 rounded-lg transition-colors">
                <X size={18} className="text-slate-500" />
              </button>
            </div>

            <div className="px-5 py-3 border-b border-slate-100 flex items-center gap-3">
              <label className="text-sm font-medium text-slate-600 flex items-center gap-1.5"><Calendar size={15} /> Mês de referência:</label>
              <select
                value={relatorioMes}
                onChange={e => setRelatorioMes(e.target.value)}
                className="px-3 py-2 text-sm border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-teal-500"
              >
                {opcoesMesRelatorio.map(o => <option key={o.key} value={o.key}>{o.label}</option>)}
              </select>
            </div>

            <div className="overflow-y-auto flex-1 p-5">
              <div ref={relatorioRef} className="space-y-5 bg-white p-1">
                <div>
                  <h3 className="text-base font-bold text-slate-800">Relatório Mensal — Reforma FUNAP (Carteiras/Cadeiras)</h3>
                  <p className="text-xs text-slate-500">Referência: {mesLabelRelatorio(relatorioMes)} • Gerado em {new Date().toLocaleString('pt-BR')}</p>
                </div>

                <div className="bg-blue-50 border border-blue-200 rounded-lg p-3 text-xs text-blue-700 flex items-start gap-2">
                  <Send size={16} className="shrink-0 mt-0.5" />
                  <span>
                    As respostas coletadas neste levantamento foram encaminhadas à <strong>SECOMSE</strong> para o estudo
                    da logística de transporte e da reforma dos conjuntos de aluno junto à <strong>FUNAP</strong>.
                  </span>
                </div>

                <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
                  <div className="border border-slate-100 rounded-xl p-3">
                    <p className="text-xs text-slate-500 font-medium">Respostas Recebidas no Mês</p>
                    <p className="text-2xl font-bold text-slate-800 mt-1">{relatorioMetrics.respostasNoMes}</p>
                  </div>
                  <div className="border border-slate-100 rounded-xl p-3">
                    <p className="text-xs text-slate-500 font-medium">Confirmações no Mês</p>
                    <p className="text-2xl font-bold text-emerald-600 mt-1">{relatorioMetrics.confirmacoesNoMes}</p>
                  </div>
                  <div className="border border-slate-100 rounded-xl p-3">
                    <p className="text-xs text-slate-500 font-medium">Pendentes (hoje)</p>
                    <p className="text-2xl font-bold text-amber-600 mt-1">{totalPendente}</p>
                  </div>
                  <div className="border border-slate-100 rounded-xl p-3 bg-slate-50">
                    <p className="text-xs text-slate-500 font-medium">Carteiras / Cadeiras a Reformar</p>
                    <p className="text-lg font-bold text-slate-800 mt-1">{totaisMobiliario.carteiras} / {totaisMobiliario.cadeiras}</p>
                  </div>
                </div>

                <div>
                  <h4 className="text-xs font-semibold text-slate-500 mb-2">Respostas x Confirmações (últimos 6 meses)</h4>
                  <ResponsiveContainer width="100%" height={220}>
                    <BarChart data={relatorioMetrics.tendencia} margin={{ top: 5, right: 10, left: -20, bottom: 0 }}>
                      <CartesianGrid strokeDasharray="3 3" stroke="#f1f5f9" />
                      <XAxis dataKey="mes" tick={{ fontSize: 10 }} />
                      <YAxis tick={{ fontSize: 10 }} allowDecimals={false} />
                      <Tooltip />
                      <Legend wrapperStyle={{ fontSize: 11 }} />
                      <Bar dataKey="Respostas" fill="#3b82f6" radius={[4, 4, 0, 0]} />
                      <Bar dataKey="Confirmações" fill="#10b981" radius={[4, 4, 0, 0]} />
                    </BarChart>
                  </ResponsiveContainer>
                </div>

                <div>
                  <h4 className="text-xs font-semibold text-slate-500 mb-2">Situação Atual das Respostas</h4>
                  <ResponsiveContainer width="100%" height={220}>
                    <PieChart>
                      <Pie data={situacaoChartData} dataKey="quantidade" nameKey="name" innerRadius={50} outerRadius={80} paddingAngle={3} stroke="#fff" strokeWidth={2}>
                        {situacaoChartData.map(entry => <Cell key={entry.name} fill={entry.color} />)}
                      </Pie>
                      <Tooltip formatter={(v, n) => [v, n]} />
                      <Legend verticalAlign="bottom" height={36} iconType="circle" formatter={(value: string) => <span className="text-[11px] font-medium text-slate-600">{value}</span>} />
                    </PieChart>
                  </ResponsiveContainer>
                </div>
              </div>
            </div>

            <div className="p-4 border-t border-slate-100 flex justify-end gap-2">
              <button
                onClick={() => setShowRelatorioModal(false)}
                className="px-4 py-2 text-sm text-slate-600 border border-slate-200 rounded-lg hover:bg-slate-50 transition-colors"
              >
                Cancelar
              </button>
              <button
                onClick={gerarRelatorioMensalPdf}
                disabled={gerandoRelatorioPdf}
                className="flex items-center gap-2 px-4 py-2 text-sm font-medium text-white bg-teal-600 rounded-lg hover:bg-teal-700 disabled:opacity-60 transition-colors"
              >
                {gerandoRelatorioPdf ? <Loader2 size={16} className="animate-spin" /> : <FileDown size={16} />}
                {gerandoRelatorioPdf ? 'Gerando PDF...' : 'Baixar PDF'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Modal: Regional responde pela escola */}
      {isAdmin && respostaRegionalModal && (
        <div className="fixed inset-0 z-[110] bg-slate-900/80 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl shadow-2xl w-full max-w-lg max-h-[90vh] flex flex-col">
            <div className="flex items-center justify-between p-5 border-b border-slate-100">
              <div>
                <h2 className="text-lg font-bold text-slate-800 flex items-center gap-2">
                  <Pencil size={20} className="text-teal-600" />
                  {respostaRegionalModal.resposta ? 'Editar resposta' : 'Responder pela escola'}
                </h2>
                <p className="text-sm text-slate-500 mt-0.5">{respostaRegionalModal.escola.name} · Ciclo {cicloAtual}</p>
              </div>
              <button
                onClick={() => setRespostaRegionalModal(null)}
                disabled={savingRespostaRegional}
                className="p-2 hover:bg-slate-100 rounded-lg transition-colors"
              >
                <X size={18} className="text-slate-500" />
              </button>
            </div>
            <div className="p-5 space-y-4 overflow-y-auto">
              <p className="text-sm text-slate-600">
                Informe <strong>somente os itens que precisam de reforma</strong>. A resposta fica registrada em seu nome no
                histórico; a escola ainda pode corrigi-la dentro do prazo e confirmar o Termo de Conferência.
              </p>
              {respostaRegionalModal.resposta && (
                <p className="text-xs text-slate-600 bg-slate-50 border border-slate-200 rounded-lg p-3">
                  Última edição por <strong>{respostaRegionalModal.resposta.editado_por_nome}</strong> em{' '}
                  {formatDateTime(respostaRegionalModal.resposta.data_ultima_edicao)}.
                </p>
              )}
              {respostaRegionalModal.cicloBase && (
                <p className="text-xs text-indigo-700 bg-indigo-50 border border-indigo-200 rounded-lg p-3">
                  Preenchido com o que faltou atender no Ciclo {respostaRegionalModal.cicloBase}. Ajuste se necessário.
                </p>
              )}
              {respostaRegionalModal.carregando ? (
                <div className="flex justify-center p-6"><Loader2 className="animate-spin text-teal-600" size={24} /></div>
              ) : (
                <div className="grid grid-cols-2 gap-3">
                  {CAMPOS_QTD.map(c => (
                    <div key={c}>
                      <label htmlFor={`regional-${c}`} className={`text-xs font-semibold ${c.startsWith('cja05') ? 'text-emerald-700' : 'text-blue-700'}`}>
                        {CAMPO_LABEL[c]}
                      </label>
                      <input
                        id={`regional-${c}`}
                        type="number" min={0} step={1} placeholder="0"
                        value={respostaRegionalModal.qtd[c]}
                        onChange={e => setRespostaRegionalModal({
                          ...respostaRegionalModal, qtd: { ...respostaRegionalModal.qtd, [c]: e.target.value },
                        })}
                        className="w-full mt-1 p-2.5 border border-slate-200 rounded-lg text-sm"
                      />
                    </div>
                  ))}
                </div>
              )}
            </div>
            <div className="flex justify-end gap-2 p-5 border-t border-slate-100">
              <button
                onClick={() => setRespostaRegionalModal(null)}
                disabled={savingRespostaRegional}
                className="px-4 py-2 text-sm text-slate-600 border border-slate-200 rounded-lg hover:bg-slate-50"
              >
                Cancelar
              </button>
              <button
                onClick={handleSalvarRespostaRegional}
                disabled={savingRespostaRegional || respostaRegionalModal.carregando}
                className="flex items-center gap-2 px-4 py-2 text-sm font-medium text-white bg-teal-600 rounded-lg hover:bg-teal-700 disabled:bg-slate-300"
              >
                {savingRespostaRegional ? <Loader2 size={16} className="animate-spin" /> : <Save size={16} />}
                Salvar resposta
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Modal: Novo ciclo de levantamento */}
      {isAdmin && novoCicloModal && (
        <div className="fixed inset-0 z-[110] bg-slate-900/80 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl shadow-2xl w-full max-w-lg max-h-[90vh] flex flex-col">
            <div className="flex items-center justify-between p-5 border-b border-slate-100">
              <h2 className="text-lg font-bold text-slate-800 flex items-center gap-2">
                <RotateCcw size={20} className="text-indigo-600" /> Iniciar Ciclo {cicloAtual + 1}
              </h2>
              <button onClick={() => setNovoCicloModal(null)} className="p-2 hover:bg-slate-100 rounded-lg transition-colors">
                <X size={18} className="text-slate-500" />
              </button>
            </div>
            <div className="p-5 space-y-4 overflow-y-auto">
              <p className="text-sm text-slate-600">
                Todas as escolas terão que responder o formulário de novo dentro do prazo abaixo. O formulário de cada
                escola já vem com o que ainda falta atender do ciclo anterior. As respostas, lotes e atendimentos dos
                ciclos anteriores ficam como estão.
              </p>
              <div>
                <label className="text-xs font-semibold text-slate-500">Descrição (opcional)</label>
                <input
                  value={novoCicloModal.descricao}
                  onChange={e => setNovoCicloModal({ ...novoCicloModal, descricao: e.target.value })}
                  placeholder="Ex.: Levantamento 1º semestre 2027"
                  className="w-full mt-1 p-2.5 border border-slate-200 rounded-lg text-sm"
                />
              </div>
              <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                <div>
                  <label className="text-xs font-semibold text-slate-500">Início do prazo *</label>
                  <input
                    type="datetime-local"
                    value={novoCicloModal.data_inicio}
                    onChange={e => setNovoCicloModal({ ...novoCicloModal, data_inicio: e.target.value })}
                    className="w-full mt-1 p-2.5 border border-slate-200 rounded-lg text-sm"
                  />
                </div>
                <div>
                  <label className="text-xs font-semibold text-slate-500">Fim do prazo *</label>
                  <input
                    type="datetime-local"
                    value={novoCicloModal.data_fim}
                    onChange={e => setNovoCicloModal({ ...novoCicloModal, data_fim: e.target.value })}
                    className="w-full mt-1 p-2.5 border border-slate-200 rounded-lg text-sm"
                  />
                </div>
              </div>
            </div>
            <div className="flex justify-end gap-2 p-5 border-t border-slate-100">
              <button
                onClick={() => setNovoCicloModal(null)}
                className="px-4 py-2 text-sm text-slate-600 border border-slate-200 rounded-lg hover:bg-slate-50"
              >
                Cancelar
              </button>
              <button
                onClick={handleNovoCiclo}
                disabled={savingCiclo || !novoCicloModal.data_inicio || !novoCicloModal.data_fim}
                className="flex items-center gap-2 px-4 py-2 text-sm font-medium text-white bg-indigo-600 rounded-lg hover:bg-indigo-700 disabled:bg-slate-300"
              >
                {savingCiclo ? <Loader2 size={16} className="animate-spin" /> : <RotateCcw size={16} />}
                Iniciar ciclo
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Modal: escola confirma o atendimento (transporte levou e trouxe os itens) */}
      {isSchoolManager && recebimentoModal && (() => {
        const rm = recebimentoModal;
        const a = rm.atendimento;
        const dataValida = !!rm.data && rm.data <= hojeLocal;
        return (
          <div className="fixed inset-0 z-[110] bg-slate-900/80 backdrop-blur-sm flex items-center justify-center p-4">
            <div className="bg-white rounded-2xl shadow-2xl w-full max-w-lg max-h-[90vh] flex flex-col">
              <div className="flex items-center justify-between p-5 border-b border-slate-100">
                <h2 className="text-lg font-bold text-slate-800 flex items-center gap-2">
                  <PackageCheck size={20} className="text-teal-600" /> Confirmar atendimento — Lote {a.lote}
                </h2>
                <button onClick={() => setRecebimentoModal(null)} className="p-2 hover:bg-slate-100 rounded-lg transition-colors">
                  <X size={18} className="text-slate-500" />
                </button>
              </div>
              <div className="p-5 space-y-4 overflow-y-auto">
                <div className="text-sm text-slate-600 bg-slate-50 border border-slate-200 rounded-lg p-3">
                  <p className="font-semibold text-slate-800">{totalAtendido(a)} item(ns) para reforma</p>
                  <p className="text-xs mt-0.5">
                    CJA-05: {a.atend_cja05_carteiras || 0} carteira(s) / {a.atend_cja05_cadeiras || 0} cadeira(s) ·
                    CJA-06: {a.atend_cja06_carteiras || 0} carteira(s) / {a.atend_cja06_cadeiras || 0} cadeira(s)
                  </p>
                </div>
                <div>
                  <label className="text-xs font-semibold text-slate-500">Data do atendimento *</label>
                  <input
                    type="date"
                    max={hojeLocal}
                    value={rm.data}
                    onChange={e => setRecebimentoModal({ ...rm, data: e.target.value })}
                    className="w-full mt-1 p-2.5 border border-slate-200 rounded-lg text-sm"
                  />
                </div>
                <div>
                  <label className="text-xs font-semibold text-slate-500">Observação (opcional)</label>
                  <textarea
                    rows={2}
                    value={rm.obs}
                    onChange={e => setRecebimentoModal({ ...rm, obs: e.target.value })}
                    placeholder="Ex.: itens devolvidos em duas viagens..."
                    className="w-full mt-1 p-2.5 border border-slate-200 rounded-lg text-sm"
                  />
                </div>
                <label className="flex items-start gap-2 text-sm text-slate-700">
                  <input
                    type="checkbox"
                    className="mt-1"
                    checked={rm.declaracao}
                    onChange={e => setRecebimentoModal({ ...rm, declaracao: e.target.checked })}
                  />
                  Declaro que o transporte levou e trouxe os equipamentos corretamente, na data informada.
                </label>
              </div>
              <div className="flex justify-end gap-2 p-5 border-t border-slate-100">
                <button
                  onClick={() => setRecebimentoModal(null)}
                  className="px-4 py-2 text-sm text-slate-600 border border-slate-200 rounded-lg hover:bg-slate-50"
                >
                  Cancelar
                </button>
                <button
                  onClick={handleConfirmarRecebimento}
                  disabled={savingRecebimento || !dataValida || !rm.declaracao}
                  className="flex items-center gap-2 px-4 py-2 text-sm font-medium text-white bg-teal-600 rounded-lg hover:bg-teal-700 disabled:bg-slate-300"
                >
                  {savingRecebimento ? <Loader2 size={16} className="animate-spin" /> : <PackageCheck size={16} />}
                  Confirmar atendimento
                </button>
              </div>
            </div>
          </div>
        );
      })()}

      {/* Modal: Capacidade FUNAP (cadastrar/editar) */}
      {isAdmin && capacidadeModal && (() => {
        const cm = capacidadeModal;
        const invalido = CAMPOS_QTD.some(c => !/^\d*$/.test(cm.qtd[c]));
        return (
          <div className="fixed inset-0 z-[110] bg-slate-900/80 backdrop-blur-sm flex items-center justify-center p-4">
            <div className="bg-white rounded-2xl shadow-2xl w-full max-w-lg max-h-[90vh] flex flex-col">
              <div className="flex items-center justify-between p-5 border-b border-slate-100">
                <h2 className="text-lg font-bold text-slate-800 flex items-center gap-2">
                  <Package size={20} className="text-teal-600" />
                  {cm.lote > ultimoLote ? `Abrir Lote ${cm.lote} de atendimento` : `Capacidade FUNAP — Lote ${cm.lote}`}
                </h2>
                <button onClick={() => setCapacidadeModal(null)} className="p-2 hover:bg-slate-100 rounded-lg transition-colors">
                  <X size={18} className="text-slate-500" />
                </button>
              </div>
              <div className="p-5 space-y-4 overflow-y-auto">
                <p className="text-sm text-slate-600">
                  {cm.lote > ultimoLote
                    ? `Informe o novo saldo recebido da FUNAP. Ele abre o Lote ${cm.lote}, com saldo próprio — o que já foi atendido nos lotes anteriores continua como está, e as escolas atendidas em parte podem completar neste lote.`
                    : `Informe quantos itens a FUNAP consegue reformar no Lote ${cm.lote}. O saldo é a capacidade menos o que já foi atendido nas escolas neste lote.`}
                </p>
                <table className="w-full text-sm">
                  <thead className="text-xs text-slate-500 uppercase">
                    <tr>
                      <th className="text-left py-1.5">Item</th>
                      <th className="text-center py-1.5">Já atendido</th>
                      <th className="text-center py-1.5">Capacidade</th>
                    </tr>
                  </thead>
                  <tbody>
                    {CAMPOS_QTD.map(c => {
                      const atendido = atendidoNoLote(cm.lote, c);
                      const abaixo = cm.qtd[c] !== '' && Number(cm.qtd[c]) < atendido;
                      return (
                        <tr key={c} className="border-t border-slate-100">
                          <td className="py-2 text-slate-700">{CAMPO_LABEL[c]}</td>
                          <td className="py-2 text-center text-slate-500">{atendido}</td>
                          <td className="py-2 text-center">
                            <input
                              type="number"
                              min={0}
                              value={cm.qtd[c]}
                              onChange={e => setCapacidadeModal({ ...cm, qtd: { ...cm.qtd, [c]: e.target.value } })}
                              className={`w-24 p-1.5 border rounded-lg text-sm text-center ${abaixo ? 'border-amber-400 bg-amber-50' : 'border-slate-200'}`}
                            />
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
                {CAMPOS_QTD.some(c => cm.qtd[c] !== '' && Number(cm.qtd[c]) < atendidoNoLote(cm.lote, c)) && (
                  <p className="text-xs text-amber-700 flex items-center gap-1">
                    <AlertTriangle size={13} /> Capacidade menor do que já foi atendido — o saldo ficará negativo até você reduzir alguma escola.
                  </p>
                )}
                <div>
                  <label className="text-xs font-semibold text-slate-500">Observação (opcional)</label>
                  <input
                    value={cm.observacao}
                    onChange={e => setCapacidadeModal({ ...cm, observacao: e.target.value })}
                    placeholder="Ex.: ofício FUNAP nº ..., capacidade revista em reunião..."
                    className="w-full mt-1 p-2.5 border border-slate-200 rounded-lg text-sm"
                  />
                </div>
                {capacidadeHistorico.length > 0 && (
                  <div>
                    <p className="text-xs font-semibold text-slate-500 mb-1">Histórico de alterações</p>
                    <div className="space-y-1 max-h-36 overflow-y-auto">
                      {capacidadeHistorico.map(h => (
                        <div key={h.id} className="text-[11px] text-slate-500 border-l-2 border-slate-200 pl-2">
                          <strong>Lote {h.lote || 1}</strong> · {formatDateTime(h.data_registro)} · {h.autor_nome} — CJA-05: {h.cja05_carteiras} cart. / {h.cja05_cadeiras} cad.;
                          {' '}CJA-06: {h.cja06_carteiras} cart. / {h.cja06_cadeiras} cad.
                          {h.observacao && ` — ${h.observacao}`}
                        </div>
                      ))}
                    </div>
                  </div>
                )}
              </div>
              <div className="flex justify-end gap-2 p-5 border-t border-slate-100">
                <button
                  onClick={() => setCapacidadeModal(null)}
                  className="px-4 py-2 text-sm text-slate-600 border border-slate-200 rounded-lg hover:bg-slate-50"
                >
                  Cancelar
                </button>
                <button
                  onClick={handleSalvarCapacidade}
                  disabled={invalido || savingCapacidade}
                  className="flex items-center gap-2 px-4 py-2 text-sm font-medium text-white bg-teal-600 rounded-lg hover:bg-teal-700 disabled:bg-slate-300"
                >
                  {savingCapacidade ? <Loader2 size={16} className="animate-spin" /> : <Save size={16} />}
                  Salvar
                </button>
              </div>
            </div>
          </div>
        );
      })()}

      {/* Modal: Atender (quantidade atendida) / Não atender (motivo obrigatório) */}
      {isAdmin && atendimentoModal && (() => {
        const m = atendimentoModal;
        const atender = m.tipo === 'ATENDIDA';
        const excedidos = CAMPOS_QTD.filter(c => Number(m.qtd[c] || 0) > restanteNoLote(m.resposta, c, m.lote));
        const outrosLotes = (atendimentosPorResposta.get(m.resposta.id) || [])
          .filter(a => Number(a.lote) !== m.lote && a.atendimento === 'ATENDIDA');
        const semSaldo = CAMPOS_QTD.filter(c => !excedidos.includes(c) && Number(m.qtd[c] || 0) > saldoDisponivelPara(m.resposta, c));
        const invalidos = CAMPOS_QTD.filter(c => !/^\d*$/.test(m.qtd[c]));
        const totalModal = CAMPOS_QTD.reduce((acc, c) => acc + Number(m.qtd[c] || 0), 0);
        const podeSalvar = atender
          ? excedidos.length === 0 && semSaldo.length === 0 && invalidos.length === 0 && totalModal > 0
          : m.motivo.trim().length > 0;
        const salvar = () => {
          if (atender) {
            const quantidades = Object.fromEntries(CAMPOS_QTD.map(c => [c, Number(m.qtd[c] || 0)])) as Record<CampoQtd, number>;
            handleDefinirAtendimento(m.resposta, m.lote, 'ATENDIDA', m.motivo.trim(), quantidades);
          } else {
            handleDefinirAtendimento(m.resposta, m.lote, 'NAO_ATENDIDA', m.motivo.trim());
          }
        };
        return (
          <div className="fixed inset-0 z-[110] bg-slate-900/80 backdrop-blur-sm flex items-center justify-center p-4">
            <div className="bg-white rounded-2xl shadow-2xl w-full max-w-lg max-h-[90vh] flex flex-col">
              <div className="flex items-center justify-between p-5 border-b border-slate-100">
                <h2 className="text-lg font-bold text-slate-800 flex items-center gap-2">
                  {atender
                    ? <><ThumbsUp size={20} className="text-teal-600" /> Quantidade a atender — Lote {m.lote}</>
                    : <><Ban size={20} className="text-red-600" /> Não será atendida no Lote {m.lote}</>}
                </h2>
                <button onClick={() => setAtendimentoModal(null)} className="p-2 hover:bg-slate-100 rounded-lg transition-colors">
                  <X size={18} className="text-slate-500" />
                </button>
              </div>
              <div className="p-5 space-y-4 overflow-y-auto">
                <p className="text-sm text-slate-600">
                  <strong>{m.resposta.escola_nome}</strong> — {totalItens(m.resposta)} item(ns) solicitados.
                  {atender
                    ? ` Informe quanto a FUNAP consegue atender de cada item neste lote; é essa quantidade que vai para a logística e o relatório do Lote ${m.lote}.`
                    : ` A escola não entra na logística nem no relatório do Lote ${m.lote}.`}
                </p>
                {outrosLotes.length > 0 && (
                  <p className="text-xs text-slate-500 bg-slate-50 border border-slate-200 rounded-lg px-3 py-2">
                    Já atendido em outros lotes: {outrosLotes.map(a => `Lote ${a.lote}: ${totalAtendido(a)} item(ns)`).join(' · ')}.
                  </p>
                )}

                {atender && (
                  <>
                    <table className="w-full text-sm">
                      <thead className="text-xs text-slate-500 uppercase">
                        <tr>
                          <th className="text-left py-1.5">Item</th>
                          <th className="text-center py-1.5">{outrosLotes.length > 0 ? 'Falta atender' : 'Solicitado'}</th>
                          {saldoFunap && <th className="text-center py-1.5">Saldo do lote</th>}
                          <th className="text-center py-1.5">Atender</th>
                        </tr>
                      </thead>
                      <tbody>
                        {CAMPOS_QTD.map(c => {
                          const solicitado = restanteNoLote(m.resposta, c, m.lote);
                          const excedido = excedidos.includes(c) || semSaldo.includes(c);
                          return (
                            <tr key={c} className="border-t border-slate-100">
                              <td className="py-2 text-slate-700">{CAMPO_LABEL[c]}</td>
                              <td className="py-2 text-center text-slate-500">{solicitado}</td>
                              {saldoFunap && (
                                <td className={`py-2 text-center ${semSaldo.includes(c) ? 'text-red-600 font-semibold' : 'text-slate-500'}`}>
                                  {saldoDisponivelPara(m.resposta, c)}
                                </td>
                              )}
                              <td className="py-2 text-center">
                                <input
                                  type="number"
                                  min={0}
                                  max={maximoAtendivel(m.resposta, c)}
                                  value={m.qtd[c]}
                                  disabled={solicitado === 0}
                                  onChange={e => setAtendimentoModal({ ...m, qtd: { ...m.qtd, [c]: e.target.value } })}
                                  className={`w-24 p-1.5 border rounded-lg text-sm text-center disabled:bg-slate-50 disabled:text-slate-300 ${
                                    excedido ? 'border-red-400 bg-red-50' : 'border-slate-200'
                                  }`}
                                />
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                    <div className="flex items-center justify-between text-xs">
                      <span className={excedidos.length > 0 || semSaldo.length > 0 ? 'text-red-600' : 'text-slate-500'}>
                        {excedidos.length > 0
                          ? (outrosLotes.length > 0 ? 'A quantidade passa do que falta atender para a escola.' : 'A quantidade atendida não pode passar da solicitada.')
                          : semSaldo.length > 0
                            ? `A quantidade passa do saldo disponível do Lote ${m.lote}.`
                            : `Total a atender: ${totalModal} de ${totalRestanteNoLote(m.resposta, m.lote)}`}
                      </span>
                      <button
                        onClick={() => setAtendimentoModal({
                          ...m,
                          qtd: Object.fromEntries(CAMPOS_QTD.map(c => [c, String(maximoAtendivel(m.resposta, c))])) as Record<CampoQtd, string>,
                        })}
                        className="text-teal-700 font-medium hover:underline"
                      >
                        {saldoFunap ? 'Máximo possível' : 'Atender tudo'}
                      </button>
                    </div>
                  </>
                )}

                <div>
                  <label className="text-xs font-semibold text-slate-500">
                    {atender ? 'Observação (opcional)' : 'Motivo *'}
                  </label>
                  <textarea
                    value={m.motivo}
                    onChange={e => setAtendimentoModal({ ...m, motivo: e.target.value })}
                    rows={3}
                    autoFocus={!atender}
                    placeholder={atender
                      ? 'Ex.: atendimento parcial por limite de capacidade deste lote...'
                      : 'Ex.: capacidade da FUNAP esgotada neste lote, inviabilidade de transporte...'}
                    className="w-full mt-1 p-2.5 border border-slate-200 rounded-lg text-sm"
                  />
                </div>
              </div>
              <div className="flex justify-end gap-2 p-5 border-t border-slate-100">
                <button
                  onClick={() => setAtendimentoModal(null)}
                  className="px-4 py-2 text-sm text-slate-600 border border-slate-200 rounded-lg hover:bg-slate-50"
                >
                  Cancelar
                </button>
                <button
                  onClick={salvar}
                  disabled={!podeSalvar || savingAtendimentoId !== null}
                  className={`flex items-center gap-2 px-4 py-2 text-sm font-medium text-white rounded-lg disabled:bg-slate-300 ${
                    atender ? 'bg-teal-600 hover:bg-teal-700' : 'bg-red-600 hover:bg-red-700'
                  }`}
                >
                  {savingAtendimentoId ? <Loader2 size={16} className="animate-spin" /> : atender ? <ThumbsUp size={16} /> : <Ban size={16} />}
                  Confirmar
                </button>
              </div>
            </div>
          </div>
        );
      })()}

      {/* Modal: Termo de Conferência de Mobiliário Escolar */}
      {showTermoModal && (
        <div className="fixed inset-0 bg-black/50 flex items-center justify-center z-[9999] p-4" onClick={() => !confirming && setShowTermoModal(false)}>
          <div className="bg-white rounded-xl shadow-2xl max-w-2xl w-full max-h-[85vh] flex flex-col" onClick={e => e.stopPropagation()}>
            <div className="flex items-center justify-between p-4 border-b border-slate-100">
              <p className="font-bold text-slate-800 flex items-center gap-2">
                <FileCheck size={18} className="text-emerald-600" /> Termo de Conferência de Mobiliário Escolar
              </p>
              <button onClick={() => setShowTermoModal(false)} className="text-slate-400 hover:text-slate-600">
                <X size={20} />
              </button>
            </div>

            <div className="p-5 overflow-y-auto">
              {!confirmado && (
                <div className="bg-amber-50 border border-amber-200 rounded-lg p-3 text-xs text-amber-700 mb-4 flex items-start gap-2">
                  <AlertTriangle size={16} className="shrink-0 mt-0.5" />
                  Leia com atenção. Ao confirmar, a quantidade informada não poderá mais ser alterada por esta escola.
                </div>
              )}
              <pre className="whitespace-pre-wrap font-sans text-sm text-slate-700 leading-relaxed bg-slate-50 border border-slate-200 rounded-lg p-4">
                {confirmado ? (minhaResposta?.termo_texto || '') : textoTermoPreview}
              </pre>
            </div>

            <div className="flex gap-2 justify-end p-4 border-t border-slate-100">
              {!confirmado ? (
                <>
                  <button
                    onClick={() => setShowTermoModal(false)}
                    disabled={confirming}
                    className="px-4 py-2.5 text-slate-600 border border-slate-200 rounded-lg text-sm font-medium hover:bg-slate-50"
                  >
                    Cancelar
                  </button>
                  <button
                    onClick={() => handleConfirmarResposta(textoTermoPreview)}
                    disabled={confirming}
                    className="flex items-center gap-2 px-4 py-2.5 bg-emerald-600 text-white rounded-lg text-sm font-medium hover:bg-emerald-700 disabled:bg-slate-300"
                  >
                    {confirming ? <Loader2 size={16} className="animate-spin" /> : <FileCheck size={16} />}
                    Confirmar e assinar
                  </button>
                </>
              ) : (
                <>
                  <button
                    onClick={() => setShowTermoModal(false)}
                    className="px-4 py-2.5 text-slate-600 border border-slate-200 rounded-lg text-sm font-medium hover:bg-slate-50"
                  >
                    Fechar
                  </button>
                  <button
                    onClick={() => handleBaixarTermoPdf(minhaResposta?.termo_texto || '', minhaResposta?.escola_nome || 'Escola')}
                    className="flex items-center gap-2 px-4 py-2.5 bg-teal-600 text-white rounded-lg text-sm font-medium hover:bg-teal-700"
                  >
                    <FileDown size={16} />
                    Baixar PDF
                  </button>
                </>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Painel de histórico (antes/depois) */}
      {selectedEscolaId && (
        <div className="fixed inset-0 bg-black/40 flex items-center justify-center z-50 p-4" onClick={() => setSelectedEscolaId(null)}>
          <div className="bg-white rounded-xl shadow-xl max-w-lg w-full max-h-[80vh] overflow-y-auto" onClick={e => e.stopPropagation()}>
            <div className="flex items-center justify-between p-4 border-b border-slate-100">
              <div>
                <p className="font-bold text-slate-800 flex items-center gap-2">
                  <History size={18} className="text-teal-600" /> Histórico de edições
                </p>
                <p className="text-xs text-slate-400 mt-0.5">
                  {escolas.find(e => e.id === selectedEscolaId)?.name || ''}
                </p>
              </div>
              <button onClick={() => setSelectedEscolaId(null)} className="text-slate-400 hover:text-slate-600">
                <X size={20} />
              </button>
            </div>
            <div className="p-4 space-y-3">
              {loadingHistorico && (
                <div className="flex justify-center p-4"><Loader2 className="animate-spin text-teal-600" size={24} /></div>
              )}
              {!loadingHistorico && historico.length === 0 && (
                <p className="text-sm text-slate-400 text-center py-4">Nenhum registro de histórico encontrado.</p>
              )}
              {!loadingHistorico && historico.map(item => (
                <div key={item.id} className="border-l-2 border-teal-200 pl-3 py-1">
                  <p className="text-xs text-slate-400">{formatDateTime(item.data_hora)} · {item.autor_nome}</p>
                  <p className="text-sm text-slate-700 mt-0.5">{renderHistoricoItem(item)}</p>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
