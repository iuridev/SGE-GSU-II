// Importa bibliotecas essenciais do React para criar componentes, guardar estados e efeitos
import React, { useState, useEffect, useMemo, useRef } from 'react';
import { XAxis, YAxis, CartesianGrid, Tooltip, ResponsiveContainer, Area, AreaChart } from 'recharts';
// Importa o cliente configurado do Supabase para conectar com o banco de dados
import { supabase } from '../lib/supabase';
import { resolveViewRole } from '../lib/roles';
import { origemPublicaApp } from '../lib/ambiente';
import { TimbradoHeader, TimbradoFooter } from '../components/TimbradoPDF';
// Importa a biblioteca de ícones para deixar a interface bonita
import {
  Building2, Calendar, Clock, MapPin, Users, Plus,
  Settings, AlertTriangle, CheckCircle2, ChevronLeft, ChevronRight,
  Trash2, FileDown, Loader2, X, RefreshCw, Check, XCircle, Edit3, History,
  CalendarCheck, Info, BarChart3, TrendingUp, Award, ListPlus, SendHorizontal, Timer, Lock, QrCode, Printer, Copy, CheckCheck,
  User, Phone, ChevronDown, Save, HardHat
} from 'lucide-react';
import { QRCodeCanvas } from 'qrcode.react';


// Define a "fôrma" (tipagem) dos dados de um Ambiente para o TypeScript não reclamar
interface Ambiente {
  id: string; // ID único do banco
  nome: string; // Nome da sala
  capacidade: number; // Quantidade de pessoas
}

// Define a "fôrma" (tipagem) dos dados de um Agendamento
interface Agendamento {
  id: string;
  ambiente_id: string;
  user_name: string;
  user_id: string;
  titulo_evento: string;
  data_agendamento: string;
  hora_inicio: string;
  hora_fim: string;
  quantidade_pessoas: number;
  observacao: string;
  status: 'pendente' | 'aprovado' | 'reprovado' | 'cancelado';
  motivo_reprovacao?: string;
  historico_edicao?: string;
  ambientes?: Ambiente;
  solicitor_name?: string | null;
  solicitor_whatsapp?: string | null;
}

interface BookingSolicitor {
  id: string;
  user_id: string;
  name: string;
  whatsapp: string;
}

interface AmbienteObra {
  id: string;
  ambiente_id: string;
  data_inicio: string;
  data_fim: string;
  descricao?: string | null;
}

// Função auxiliar que gera os valores iniciais vazios/padrões para o formulário
const getFormDefaults = () => {
  const now = new Date(); // Pega a data e hora deste exato milissegundo
  // Formata o dia de hoje no padrão americano que o input type="date" exige
  const data_agendamento = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Sao_Paulo' }).format(now);
  // Formata a hora atual para o padrão de relógio do Brasil (HH:MM)
  const hora_inicio = now.toLocaleTimeString('pt-BR', { timeZone: 'America/Sao_Paulo', hour: '2-digit', minute: '2-digit' });
  
  return {
    data_agendamento,
    hora_inicio,
    hora_fim: '18:00',
    ambiente_id: '',
    titulo_evento: '',
    quantidade_pessoas: '',
    observacao: '',
    solicitor_id: '',       // '' = nenhum, 'novo' = novo cadastro
    solicitor_name: '',
    solicitor_whatsapp: '',
    save_solicitor: true,
  };
};

// COMPONENTE PRINCIPAL DA PÁGINA
export function AgendamentoNovo() {
  // === ESTADOS DE CONTROLE DE INTERFACE ===
  // Controla qual aba está visível: 'calendario', 'agendar' ou 'gerenciar'
  const [activeTab, setActiveTab] = useState<'calendario' | 'agendar' | 'meus' | 'gerenciar' | 'metricas' | 'qrcodes'>('calendario');
  // Controla se o calendário mostra o "dia" em detalhes ou a grade do "mes"
  const [viewMode, setViewMode] = useState<'dia' | 'mes'>('dia');
  
  // === ESTADOS DE USUÁRIO ===
  // Guarda o perfil da pessoa (ex: 'regional_admin' ou 'comum')
  const [userRole, setUserRole] = useState<string>('');
  // Guarda os dados brutos da conta logada no Supabase (email, id)
  const [currentUser, setCurrentUser] = useState<any>(null);
  
  // === ESTADOS DE DADOS DO BANCO ===
  // Guarda a lista de todas as salas
  const [ambientes, setAmbientes] = useState<Ambiente[]>([]);
  // Guarda a lista de todas as reservas cadastradas
  const [agendamentos, setAgendamentos] = useState<Agendamento[]>([]);
  // Guarda qual dia a pessoa clicou no calendário para inspecionar
  const [selectedDate, setSelectedDate] = useState(new Date());
  
  // === ESTADOS DE PROCESSAMENTO (LOADINGS) ===
  // Gira o botão ao salvar algo no banco
  const [loading, setLoading] = useState(false);
  // Gira o botão ao gerar o PDF
  const [exporting, setExporting] = useState(false);
  const [exportingMetrics, setExportingMetrics] = useState(false);
  // Gira o botão ao sincronizar com o Google Sheets
  const [syncing, setSyncing] = useState(false);
  
  // === ESTADOS DE MENSAGENS ===
  // Guarda mensagens de erro para exibir alertas vermelhos
  const [errorMsg, setErrorMsg] = useState('');
  // Guarda mensagens de sucesso para exibir alertas verdes/amarelos
  const [successMsg, setSuccessMsg] = useState('');

  // === ESTADOS DE FORMULÁRIO (GERENCIAR) ===
  // Guarda o texto do nome da sala nova
  const [nomeAmbiente, setNomeAmbiente] = useState('');
  // Guarda o número de capacidade da sala nova
  const [capacidadeAmbiente, setCapacidadeAmbiente] = useState('');

  // === ESTADOS DE FORMULÁRIO (AGENDAR) ===
  // Guarda todos os campos que o usuário está digitando ao pedir uma sala
  const [agendamentoForm, setAgendamentoForm] = useState(getFormDefaults());

  // === ESTADOS DOS MODAIS FLUTUANTES ===
  // Controla se a janelinha de gerar PDF está aberta
  const [showPdfModal, setShowPdfModal] = useState(false);
  // Guarda o dia que o usuário escolheu gerar o PDF
  const [pdfDateStr, setPdfDateStr] = useState(() => new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Sao_Paulo' }).format(new Date()));
  // Guarda qual evento o Admin clicou para editar (se for nulo, o modal some)
  const [agendamentoEditando, setAgendamentoEditando] = useState<Agendamento | null>(null);
  // Guarda qual evento o usuário clicou para ver as edições antigas
  const [historicoModal, setHistoricoModal] = useState<Agendamento | null>(null);
  // NOVO: Controla se a janela gigante de aprovar/reprovar pendências está aberta
  const [showPendentesModal, setShowPendentesModal] = useState(false);

  // === ESTADO DE CONTROLE DO BACKUP DA PLANILHA ===
  // Guarda a data e hora exata de quando o Sheets foi sincronizado pela última vez
  const [ultimaSincronizacao, setUltimaSincronizacao] = useState<Date | null>(null);

  // === REALTIME ===
  // Alerta visual quando chega novo agendamento pendente (só para admins)
  const [novoPendenteAlert, setNovoPendenteAlert] = useState(false);
  // Ref para acessar o userRole atual dentro do callback do Realtime (evita stale closure)
  const userRoleRef = useRef<string>('');

  // === SOLICITANTES SALVOS ===
  const [solicitors, setSolicitors] = useState<BookingSolicitor[]>([]);

  // === OBRAS / REFORMAS ===
  const [obras, setObras] = useState<AmbienteObra[]>([]);
  const [obraAmbienteId, setObraAmbienteId] = useState('');
  const [obraDataInicio, setObraDataInicio] = useState('');
  const [obraDataFim, setObraDataFim] = useState('');
  const [obraDescricao, setObraDescricao] = useState('');

  // === ESTADOS DE MULTI-AGENDAMENTO ===
  const [filaAgendamentos, setFilaAgendamentos] = useState<any[]>([]);
  const [showFilaInfo, setShowFilaInfo] = useState(false);

  // === ESTADOS DE RESERVA PROVISÓRIA ===
  const [reservaProvId, setReservaProvId] = useState<string | null>(null);
  const [reservaExpiresAt, setReservaExpiresAt] = useState<Date | null>(null);
  const [reservaCountdown, setReservaCountdown] = useState(0);
  const [reservasProvisoriasAtivas, setReservasProvisoriasAtivas] = useState<any[]>([]);
  const expiracaoTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  // Mantém o ref sempre atualizado com o role atual (evita stale closure no callback do Realtime)
  useEffect(() => { userRoleRef.current = userRole; }, [userRole]);

  // Efeito que roda assim que o componente nasce na tela
  useEffect(() => {
    // Chama a função que busca quem está logado e puxa tudo do banco
    fetchSessionAndData();

    // Procura no disco do navegador se a gente já fez sincronização antes
    const syncSalva = localStorage.getItem('sge_gsu_last_sync');
    if (syncSalva) {
      setUltimaSincronizacao(new Date(syncSalva));
    }

    // Polling garantido a cada 30s — funciona mesmo sem Realtime habilitado no Supabase
    const pollingInterval = setInterval(fetchAgendamentos, 30000);

    // Supabase Realtime: atualização instantânea quando a tabela muda
    // Requer Replication ativo para agendamentos_ambientes no painel do Supabase
    const channel = (supabase as any)
      .channel('agendamentos_realtime')
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'agendamentos_ambientes' },
        (payload: any) => {
          fetchAgendamentos();
          // Notifica o admin quando um novo agendamento pendente chega
          if (
            userRoleRef.current === 'regional_admin' &&
            payload.eventType === 'INSERT' &&
            payload.new?.status === 'pendente'
          ) {
            setNovoPendenteAlert(true);
          }
        }
      )
      .subscribe((status: string) => {
        // Loga o status da conexão Realtime no console para diagnóstico
        console.log('[Realtime agendamentos]', status);
      });

    return () => {
      if (expiracaoTimerRef.current) clearTimeout(expiracaoTimerRef.current);
      clearInterval(pollingInterval);
      supabase.removeChannel(channel);
    };
  }, []); // Array vazio garante que roda só na montagem

  // Busca periódica de locks de outros usuários (a cada 15s)
  useEffect(() => {
    if (!currentUser) return;
    fetchReservasProvisoriasAtivas();
    const interval = setInterval(fetchReservasProvisoriasAtivas, 15000);
    return () => clearInterval(interval);
  }, [currentUser]);

  // Countdown em tempo real baseado no reservaExpiresAt
  useEffect(() => {
    if (!reservaExpiresAt) return;
    const interval = setInterval(() => {
      const remaining = Math.max(0, Math.ceil((reservaExpiresAt.getTime() - Date.now()) / 1000));
      setReservaCountdown(remaining);
      if (remaining === 0) clearInterval(interval);
    }, 500);
    return () => clearInterval(interval);
  }, [reservaExpiresAt]);

  // Limpa a seleção de ambiente quando o lock é removido automaticamente pelo useEffect de horário
  useEffect(() => {
    if (!agendamentoForm.ambiente_id && reservaProvId) {
      (supabase as any).from('reservas_provisorias').delete().eq('id', reservaProvId);
      setReservaProvId(null);
      setReservaExpiresAt(null);
      setReservaCountdown(0);
      if (expiracaoTimerRef.current) clearTimeout(expiracaoTimerRef.current);
    }
  }, [agendamentoForm.ambiente_id]);

  // === LÓGICAS MEMORIZADAS (USEMEMO) ===
  
  // Calcula quantas horas se passaram desde a última exportação pro Google
  const horasDesdeUltimaSync = useMemo(() => {
    // Se não tiver registro, devolve 999 pra forçar o aviso de "Atrasado"
    if (!ultimaSincronizacao) return 999; 
    // Subtrai a data de agora pela data da última sincronização
    const diffMs = new Date().getTime() - ultimaSincronizacao.getTime();
    // Converte os milissegundos matematicamente para Horas
    return Math.floor(diffMs / (1000 * 60 * 60));
  }, [ultimaSincronizacao, activeTab]); // Recalcula se o usuário trocar de aba

  // Filtra e prepara a lista de pendências para o NOVO MODAL do Admin
  const agendamentosPendentesLista = useMemo(() => {
    return agendamentos
      // Pega só o que o status for literalmente 'pendente'
      .filter(a => a.status === 'pendente')
      // Organiza por data (do mais velho pro mais novo) e depois por hora
      .sort((a, b) => a.data_agendamento.localeCompare(b.data_agendamento) || a.hora_inicio.localeCompare(b.hora_inicio));
  }, [agendamentos]); // Recalcula toda vez que a lista global mudar

  const meusAgendamentos = useMemo(() => {
    if (!currentUser) return [];
    return agendamentos
      .filter(a => a.user_id === currentUser.id)
      .sort((a, b) => b.data_agendamento.localeCompare(a.data_agendamento) || a.hora_inicio.localeCompare(b.hora_inicio));
  }, [agendamentos, currentUser]);

  const metricas = useMemo(() => {
    const validos = agendamentos.filter(a => a.status !== 'reprovado' && a.status !== 'cancelado');

    // Agendamentos por mês (últimos 6 meses)
    const porMes: Record<string, number> = {};
    validos.forEach(a => {
      const mes = a.data_agendamento.slice(0, 7); // "YYYY-MM"
      porMes[mes] = (porMes[mes] || 0) + 1;
    });
    const porMesOrdenado = Object.entries(porMes)
      .sort(([a], [b]) => a.localeCompare(b))
      .slice(-6);

    // Top 5 ambientes mais agendados
    const porAmbiente: Record<string, { nome: string; total: number }> = {};
    validos.forEach(a => {
      const id = a.ambiente_id;
      const nome = a.ambientes?.nome || 'Desconhecido';
      if (!porAmbiente[id]) porAmbiente[id] = { nome, total: 0 };
      porAmbiente[id].total++;
    });
    const top5Ambientes = Object.values(porAmbiente)
      .sort((a, b) => b.total - a.total)
      .slice(0, 5);

    // Top 5 usuários que mais agendaram
    const porUsuario: Record<string, { nome: string; total: number }> = {};
    validos.forEach(a => {
      const id = a.user_id;
      const nome = a.user_name || 'Desconhecido';
      if (!porUsuario[id]) porUsuario[id] = { nome, total: 0 };
      porUsuario[id].total++;
    });
    const top5Usuarios = Object.values(porUsuario)
      .sort((a, b) => b.total - a.total)
      .slice(0, 5);

    const maxAmbiente = top5Ambientes[0]?.total || 1;
    const maxUsuario = top5Usuarios[0]?.total || 1;
    const maxMes = Math.max(...porMesOrdenado.map(([, v]) => v), 1);

    return { porMesOrdenado, top5Ambientes, top5Usuarios, maxAmbiente, maxUsuario, maxMes, totalValidos: validos.length };
  }, [agendamentos]);

  // === FUNÇÕES DE ACESSO AO BANCO DE DADOS ===

  // Busca quem é a pessoa e os dados do painel
  async function fetchSessionAndData() {
    // Pede a sessão atual pro servidor do Supabase
    const { data: { session } } = await supabase.auth.getSession();
    if (session) {
      // Salva os dados brutos da pessoa
      setCurrentUser(session.user);
      // Puxa a tabela 'profiles' conectando pelo ID para saber a permissão dela
      const { data: profile } = await (supabase as any).from('profiles').select('role').eq('id', session.user.id).single();
      if (profile) setUserRole(resolveViewRole(profile.role));
      // Carrega lista de solicitantes salvos (RLS filtra por usuário / admin vê todos)
      const { data: sols } = await (supabase as any)
        .from('booking_solicitors').select('*').order('name');
      setSolicitors(sols || []);
    }
    fetchAmbientes();
    fetchAgendamentos();
    fetchObras();
  }

  // Puxa todas as salas que não foram excluídas
  async function fetchAmbientes() {
    // Traz de 'ambientes' tudo que ativo for true, organizado por nome
    const { data } = await (supabase as any).from('ambientes').select('*').eq('ativo', true).order('nome');
    if (data) setAmbientes(data); // Salva no state
  }

  async function fetchObras() {
    const { data } = await (supabase as any).from('ambiente_obras').select('*').order('data_inicio');
    if (data) setObras(data);
  }

  // Puxa todas as reservas feitas
  async function fetchAgendamentos() {
    // Traz tudo da tabela, juntando com os dados da sala vinculada
    const { data } = await (supabase as any).from('agendamentos_ambientes').select('*, ambientes(*)').order('data_agendamento', { ascending: false });
    if (data) setAgendamentos(data); // Salva no state
  }

  // Busca locks provisórios de outros usuários que ainda não expiraram
  async function fetchReservasProvisoriasAtivas() {
    if (!currentUser) return;
    const agora = new Date().toISOString();
    const { data } = await (supabase as any)
      .from('reservas_provisorias')
      .select('*')
      .gt('expires_at', agora)
      .neq('user_id', currentUser.id);
    if (data) setReservasProvisoriasAtivas(data);
  }

  // Retorna a obra ativa para o ambiente na data do formulário (ou data informada)
  const ambienteEmObra = (ambienteId: string, data?: string): AmbienteObra | null => {
    const d = data || agendamentoForm.data_agendamento;
    if (!d) return null;
    return obras.find(o => o.ambiente_id === ambienteId && o.data_inicio <= d && o.data_fim >= d) || null;
  };

  // Lógica matemática para saber se uma sala já está ocupada naquele dia e hora
  const obterStatusAmbiente = (ambienteId: string, ignorarAgendamentoId?: string): 'livre' | 'ocupado' | 'reservado' | 'obra' => {
    // Se o cara nem terminou de preencher a hora no formulário, a gente diz que tá livre
    if (!agendamentoForm.data_agendamento || !agendamentoForm.hora_inicio || !agendamentoForm.hora_fim) return 'livre';

    // Ambiente em período de reforma — bloqueia independente de horário
    if (ambienteEmObra(ambienteId)) return 'obra';

    // Cria datas de mentira (01-01-1970) só pra gente conseguir comparar matematicamente as horas
    const formInicio = new Date(`1970-01-01T${agendamentoForm.hora_inicio}`);
    const formFim = new Date(`1970-01-01T${agendamentoForm.hora_fim}`);

    // Vasculha o array de agendamentos pra ver se tem choque
    const conflito = agendamentos.some(ag => {
      // Ignora se for cancelado ou reprovado (porque esses não ocupam sala)
      if (ag.status === 'reprovado' || ag.status === 'cancelado') return false;
      // Se o admin tá editando o evento, ignora o próprio evento pra não dar falso positivo
      if (ignorarAgendamentoId && ag.id === ignorarAgendamentoId) return false;
      // Se a sala for diferente ou o dia for diferente, tá liberado
      if (ag.ambiente_id !== ambienteId || ag.data_agendamento !== agendamentoForm.data_agendamento) return false;

      // Cria as datas de mentira dos eventos velhos pra comparar
      const agInicio = new Date(`1970-01-01T${ag.hora_inicio}`);
      const agFim = new Date(`1970-01-01T${ag.hora_fim}`);

      // Regra da intersecção: O que ele digitou começa antes do evento velho terminar E termina depois dele começar?
      return (formInicio < agFim && formFim > agInicio); // Se sim, BATEU!
    });
    if (conflito) return 'ocupado';

    // Verifica se outro usuário tem uma reserva provisória ativa para este horário
    const reservado = reservasProvisoriasAtivas.some(r => {
      if (r.ambiente_id !== ambienteId || r.data_agendamento !== agendamentoForm.data_agendamento) return false;
      const rInicio = new Date(`1970-01-01T${r.hora_inicio}`);
      const rFim = new Date(`1970-01-01T${r.hora_fim}`);
      return (formInicio < rFim && formFim > rInicio);
    });
    if (reservado) return 'reservado';

    // Verifica conflito com itens já adicionados à fila local (para não duplicar)
    const conflitofila = filaAgendamentos.some(ag => {
      if (ag.ambiente_id !== ambienteId || ag.data_agendamento !== agendamentoForm.data_agendamento) return false;
      const agInicio = new Date(`1970-01-01T${ag.hora_inicio}`);
      const agFim = new Date(`1970-01-01T${ag.hora_fim}`);
      return (formInicio < agFim && formFim > agInicio);
    });
    if (conflitofila) return 'ocupado';

    return 'livre';
  };

  // Fica observando o usuário preencher o formulário
  useEffect(() => {
    // Se a pessoa trocar o horário de um evento e a sala escolhida ficar ocupada de repente
    if (!agendamentoEditando && agendamentoForm.ambiente_id && obterStatusAmbiente(agendamentoForm.ambiente_id) === 'ocupado') {
      // Limpa a sala pra ele ser forçado a escolher de novo
      setAgendamentoForm(prev => ({ ...prev, ambiente_id: '' }));
      // Pinta o aviso vermelho pra ele entender
      setErrorMsg('O horário foi alterado e o ambiente selecionado não está mais disponível.');
    } else {
      // Se tá tudo bem, limpa o erro
      setErrorMsg(''); 
    }
  }, [agendamentoForm.data_agendamento, agendamentoForm.hora_inicio, agendamentoForm.hora_fim]);

  // Pega apenas as reservas que caem no dia exato que o cara selecionou no form
  const agendamentosDoDiaSelecionado = useMemo(() => {
    if (!agendamentoForm.data_agendamento) return [];
    return agendamentos
      // Filtra pelo dia do formulário e tira os irrelevantes
      .filter(a => a.data_agendamento === agendamentoForm.data_agendamento && a.status !== 'reprovado' && a.status !== 'cancelado')
      // Organiza as caixinhas pelo horário mais cedo
      .sort((a, b) => a.hora_inicio.localeCompare(b.hora_inicio));
  }, [agendamentos, agendamentoForm.data_agendamento]);

  // Função do Administrador Regional: Aprova ou Reprova um pedido (Usada no calendário e no Modal novo)
  const alterarStatus = async (id: string, novoStatus: 'aprovado' | 'reprovado' | 'cancelado') => {
    let motivo = '';
    // Se apertou em reprovar, sobe uma caixa de texto simples do navegador pedindo a justificativa
    if (novoStatus === 'reprovado') {
      motivo = (prompt('Qual o motivo da reprovação? (Opcional)') || 'Não informado').trim().slice(0, 500);
    }

    try {
      // Manda a canetada pro Supabase
      const { error } = await (supabase as any).from('agendamentos_ambientes')
        .update({ status: novoStatus, motivo_reprovacao: motivo })
        .eq('id', id); // Usando o ID do evento clicado
      
      // Se o banco chorar, joga pro catch
      if (error) throw error; 
      
      // Avisa na tela que a operação foi um sucesso
      alert(`Agendamento ${novoStatus} com sucesso!`);
      // Puxa a lista de volta, o que vai fazer sumir do modal e pintar de cor nova no calendário
      fetchAgendamentos();
    } catch (err: any) {
      console.error(err);
      alert('Erro ao alterar status. Verifique as permissões do banco.');
    }
  };

  // Função de humildade: A própria pessoa desiste da reserva que fez
  const cancelarMeuAgendamento = async (ag: Agendamento) => {
    // Pede pra ter certeza
    if (!confirm('Deseja realmente cancelar o seu agendamento? Esta ação não pode ser desfeita.')) return;
    try {
      // Muda pra cancelado
      const { error } = await (supabase as any).from('agendamentos_ambientes')
        .update({ status: 'cancelado' })
        .eq('id', ag.id);
      
      if (error) throw error;
      alert('Agendamento cancelado com sucesso!');
      fetchAgendamentos(); // Atualiza
    } catch (err) {
      console.error(err);
      alert('Erro ao cancelar o agendamento.');
    }
  };

  // O Admin clica no lápis para consertar um evento que alguém errou
  const abrirModalEdicao = (ag: Agendamento) => {
    // Diz pro sistema qual item estamos "segurando"
    setAgendamentoEditando(ag);
    setAgendamentoForm({
      data_agendamento: ag.data_agendamento,
      hora_inicio: ag.hora_inicio,
      hora_fim: ag.hora_fim,
      ambiente_id: ag.ambiente_id,
      titulo_evento: ag.titulo_evento,
      quantidade_pessoas: ag.quantidade_pessoas.toString(),
      observacao: ag.observacao || '',
      solicitor_id: '',
      solicitor_name: ag.solicitor_name || '',
      solicitor_whatsapp: ag.solicitor_whatsapp || '',
      save_solicitor: false,
    });
  };

  // O Admin aperta "Salvar Alterações" no modal do Lápis
  const salvarEdicao = async (e: React.FormEvent) => {
    e.preventDefault(); // Trava a tela pra não dar refresh (padrão HTML)
    if (!agendamentoEditando) return; // Se por milagre não tiver evento, aborta

    // O cara pode ter trocado a hora pra um momento que já tem reunião! Vamos checar:
    if (obterStatusAmbiente(agendamentoForm.ambiente_id, agendamentoEditando.id) === 'ocupado') {
      alert('⚠️ Este horário já está ocupado por outro agendamento!');
      return; // Trava e não deixa salvar
    }

    try {
      setLoading(true); // Gira engrenagem
      
      // SISTEMA DE AUDITORIA: Observa linha por linha o que o abençoado alterou
      const mudancas = [];
      if (agendamentoEditando.data_agendamento !== agendamentoForm.data_agendamento) mudancas.push(`Data: ${agendamentoEditando.data_agendamento} -> ${agendamentoForm.data_agendamento}`);
      if (agendamentoEditando.hora_inicio !== agendamentoForm.hora_inicio) mudancas.push(`Início: ${agendamentoEditando.hora_inicio} -> ${agendamentoForm.hora_inicio}`);
      if (agendamentoEditando.hora_fim !== agendamentoForm.hora_fim) mudancas.push(`Fim: ${agendamentoEditando.hora_fim} -> ${agendamentoForm.hora_fim}`);
      if (agendamentoEditando.ambiente_id !== agendamentoForm.ambiente_id) mudancas.push(`Sala alterada`);
      if (agendamentoEditando.titulo_evento !== agendamentoForm.titulo_evento) mudancas.push(`Título: ${agendamentoEditando.titulo_evento} -> ${agendamentoForm.titulo_evento}`);
      
      // Resgata o diário de bordo antigo (se existir)
      let novoHistorico = agendamentoEditando.historico_edicao || '';
      // Se ele de fato alterou coisas...
      if (mudancas.length > 0) {
        // Pega o timestamp de agora
        const dataAtual = new Date().toLocaleString('pt-BR');
        // Escreve a linha do crime
        const registro = `[${dataAtual}] Alterações: ${mudancas.join(' | ')}`;
        // Gruda a linha nova debaixo das antigas
        novoHistorico = novoHistorico ? `${novoHistorico}\n${registro}` : registro;
      }

      // Exclui campos que não existem como colunas no banco antes do spread
      const { solicitor_id: _sid, save_solicitor: _ss, ...restAgForm } = agendamentoForm;
      const { error } = await (supabase as any).from('agendamentos_ambientes').update({
        ...restAgForm,
        quantidade_pessoas: Number(agendamentoForm.quantidade_pessoas),
        historico_edicao: novoHistorico
      }).eq('id', agendamentoEditando.id);

      if (error) throw error; // Tchau e bença

      alert('Agendamento editado com sucesso!');
      setAgendamentoEditando(null); // Esconde a janela flutuante
      setAgendamentoForm(getFormDefaults()); // Limpa o state do form
      fetchAgendamentos(); // Traz a nova realidade do banco pra tela
    } catch (err: any) {
      console.error(err);
      alert('Erro ao editar agendamento. Verifique as permissões do banco.');
    } finally {
      setLoading(false); // Para de girar
    }
  };

  // Botão laranja: envia o formulário atual (se preenchido) + todos os itens da fila de uma vez
  const handleAgendar = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg('');
    setSuccessMsg('');

    const formTemAmbiente = !!agendamentoForm.ambiente_id;

    // Se o form tem ambiente selecionado, valida os campos e inclui no lote
    if (formTemAmbiente) {
      if (!agendamentoForm.titulo_evento || !agendamentoForm.quantidade_pessoas) {
        setErrorMsg('Preencha o título e a quantidade de pessoas antes de solicitar.');
        return;
      }
      const ambienteSelecionado = ambientes.find(a => a.id === agendamentoForm.ambiente_id);
      if (Number(agendamentoForm.quantidade_pessoas) > (ambienteSelecionado?.capacidade || 0)) {
        setErrorMsg(`A capacidade máxima deste ambiente é de ${ambienteSelecionado?.capacidade} pessoas.`);
        return;
      }
    } else if (filaAgendamentos.length === 0) {
      setErrorMsg('Selecione um ambiente ou adicione itens à lista antes de solicitar.');
      return;
    }

    // Solicitante é obrigatório — nome e WhatsApp
    if (formTemAmbiente) {
      const _sid = agendamentoForm.solicitor_id;
      let _solName = '';
      let _solWa = '';
      if (_sid && _sid !== 'novo') {
        const _s = solicitors.find(sol => sol.id === _sid);
        _solName = _s?.name || '';
        _solWa = _s?.whatsapp || '';
      } else if (_sid === 'novo') {
        _solName = agendamentoForm.solicitor_name.trim();
        _solWa = agendamentoForm.solicitor_whatsapp.trim();
      }
      if (!_solName) {
        setErrorMsg('Informe o nome do solicitante.');
        return;
      }
      if (!_solWa) {
        setErrorMsg('Informe o WhatsApp de contato do solicitante.');
        return;
      }
    }

    setLoading(true);
    try {
      // Resolver solicitante do formulário atual
      let solName = '';
      let solWa = '';
      if (agendamentoForm.solicitor_id && agendamentoForm.solicitor_id !== 'novo') {
        const s = solicitors.find(sol => sol.id === agendamentoForm.solicitor_id);
        solName = s?.name || '';
        solWa = s?.whatsapp || '';
      } else if (agendamentoForm.solicitor_id === 'novo') {
        solName = agendamentoForm.solicitor_name.trim();
        solWa = agendamentoForm.solicitor_whatsapp.trim();
        // Salvar novo solicitante se marcado
        if (agendamentoForm.save_solicitor && solName) {
          const dup = solicitors.find(s => s.name.toLowerCase() === solName.toLowerCase() && s.whatsapp === solWa);
          if (!dup) {
            const { data: newSol } = await (supabase as any)
              .from('booking_solicitors')
              .insert({ user_id: currentUser.id, name: solName, whatsapp: solWa })
              .select().single();
            if (newSol) setSolicitors(prev => [...prev, newSol as BookingSolicitor].sort((a, b) => a.name.localeCompare(b.name)));
          }
        }
      }

      const userName = currentUser.user_metadata?.full_name || currentUser.email.split('@')[0];
      // Excluir campos não-DB antes do spread
      const { solicitor_id: _sid, save_solicitor: _ss, solicitor_name: _sn, solicitor_whatsapp: _sw, ...restAgForm } = agendamentoForm;

      const inserts = [
        ...filaAgendamentos.map(ag => ({
          data_agendamento: ag.data_agendamento,
          hora_inicio: ag.hora_inicio,
          hora_fim: ag.hora_fim,
          ambiente_id: ag.ambiente_id,
          titulo_evento: ag.titulo_evento,
          quantidade_pessoas: Number(ag.quantidade_pessoas),
          observacao: ag.observacao || '',
          solicitor_name: ag.solicitor_name || null,
          solicitor_whatsapp: ag.solicitor_whatsapp || null,
          user_id: currentUser.id,
          user_name: userName,
          status: 'pendente',
        })),
        ...(formTemAmbiente ? [{
          ...restAgForm,
          quantidade_pessoas: Number(agendamentoForm.quantidade_pessoas),
          solicitor_name: solName || null,
          solicitor_whatsapp: solWa || null,
          user_id: currentUser.id,
          user_name: userName,
          status: 'pendente',
        }] : []),
      ];

      const { error } = await (supabase as any).from('agendamentos_ambientes').insert(inserts);
      if (error) throw error;

      const total = inserts.length;
      setSuccessMsg(
        total > 1
          ? `${total} agendamentos solicitados com sucesso! Aguarde a aprovação.`
          : 'Agendamento solicitado com sucesso! Aguarde a aprovação.'
      );
      setFilaAgendamentos([]);
      setShowFilaInfo(false);
      setAgendamentoForm(getFormDefaults());
      fetchAgendamentos();
      setTimeout(() => setActiveTab('calendario'), 2000);
    } catch (err: any) {
      setErrorMsg(err.message);
    } finally {
      setLoading(false);
    }
  };

  // Seleciona um ambiente e cria um lock provisório de 2 min no banco
  const handleSelecionarAmbiente = async (novoAmbienteId: string) => {
    setAgendamentoForm(prev => ({ ...prev, ambiente_id: novoAmbienteId }));

    // Cancela timer e apaga reserva anterior
    if (expiracaoTimerRef.current) clearTimeout(expiracaoTimerRef.current);
    if (reservaProvId) {
      await (supabase as any).from('reservas_provisorias').delete().eq('id', reservaProvId);
      setReservaProvId(null);
      setReservaExpiresAt(null);
      setReservaCountdown(0);
    }

    if (!novoAmbienteId || !agendamentoForm.data_agendamento || !agendamentoForm.hora_inicio || !agendamentoForm.hora_fim || !currentUser) return;

    const expiresAt = new Date(Date.now() + 2 * 60 * 1000);
    const { data, error } = await (supabase as any)
      .from('reservas_provisorias')
      .insert([{
        ambiente_id: novoAmbienteId,
        data_agendamento: agendamentoForm.data_agendamento,
        hora_inicio: agendamentoForm.hora_inicio,
        hora_fim: agendamentoForm.hora_fim,
        user_id: currentUser.id,
        expires_at: expiresAt.toISOString(),
      }])
      .select('id')
      .single();

    if (!error && data) {
      const reservaId = data.id;
      setReservaProvId(reservaId);
      setReservaExpiresAt(expiresAt);

      // Auto-limpeza quando o tempo acabar
      expiracaoTimerRef.current = setTimeout(() => {
        setAgendamentoForm(prev =>
          prev.ambiente_id === novoAmbienteId ? { ...prev, ambiente_id: '' } : prev
        );
        setReservaProvId(prev => (prev === reservaId ? null : prev));
        setReservaExpiresAt(null);
        setReservaCountdown(0);
        setErrorMsg('O tempo de reserva do ambiente expirou. Por favor, selecione-o novamente.');
      }, 2 * 60 * 1000);
    }
  };

  // Adiciona o formulário atual à fila de envio em lote
  const handleAdicionarAFila = () => {
    setErrorMsg('');
    const ambienteSelecionado = ambientes.find(a => a.id === agendamentoForm.ambiente_id);

    if (!agendamentoForm.ambiente_id || !agendamentoForm.titulo_evento || !agendamentoForm.quantidade_pessoas) {
      setErrorMsg('Preencha todos os campos obrigatórios antes de adicionar à lista.');
      return;
    }
    if (Number(agendamentoForm.quantidade_pessoas) > (ambienteSelecionado?.capacidade || 0)) {
      setErrorMsg(`A capacidade máxima deste ambiente é de ${ambienteSelecionado?.capacidade} pessoas.`);
      return;
    }

    // Solicitante é obrigatório — nome e WhatsApp
    const _qSid = agendamentoForm.solicitor_id;
    let _qSolName = '';
    let _qSolWa = '';
    if (_qSid && _qSid !== 'novo') {
      const _qs = solicitors.find(sol => sol.id === _qSid);
      _qSolName = _qs?.name || '';
      _qSolWa = _qs?.whatsapp || '';
    } else if (_qSid === 'novo') {
      _qSolName = agendamentoForm.solicitor_name.trim();
      _qSolWa = agendamentoForm.solicitor_whatsapp.trim();
    }
    if (!_qSolName) {
      setErrorMsg('Informe o nome do solicitante.');
      return;
    }
    if (!_qSolWa) {
      setErrorMsg('Informe o WhatsApp de contato do solicitante.');
      return;
    }

    // Resolve nome/whatsapp do solicitante antes de gravar no snapshot da fila
    let queueSolName = '';
    let queueSolWa = '';
    if (agendamentoForm.solicitor_id && agendamentoForm.solicitor_id !== 'novo') {
      const s = solicitors.find(sol => sol.id === agendamentoForm.solicitor_id);
      queueSolName = s?.name || '';
      queueSolWa = s?.whatsapp || '';
    } else if (agendamentoForm.solicitor_id === 'novo') {
      queueSolName = agendamentoForm.solicitor_name.trim();
      queueSolWa = agendamentoForm.solicitor_whatsapp.trim();
    }

    setFilaAgendamentos(prev => [...prev, {
      ...agendamentoForm,
      ambienteNome: ambienteSelecionado?.nome || '',
      solicitor_name: queueSolName,
      solicitor_whatsapp: queueSolWa,
    }]);

    // Libera a reserva provisória (o item vai para a fila, não precisa mais do lock)
    if (expiracaoTimerRef.current) clearTimeout(expiracaoTimerRef.current);
    if (reservaProvId) {
      (supabase as any).from('reservas_provisorias').delete().eq('id', reservaProvId);
      setReservaProvId(null);
      setReservaExpiresAt(null);
      setReservaCountdown(0);
    }

    // Reseta o form mantendo apenas a data para facilitar múltiplos agendamentos no mesmo dia
    setAgendamentoForm(prev => ({ ...getFormDefaults(), data_agendamento: prev.data_agendamento }));
    setShowFilaInfo(true);
  };


  // Aba Gerenciar: O Admin constrói um novo império (Sala)
  const handleCriarAmbiente = async (e: React.FormEvent) => {
    e.preventDefault();
    setLoading(true);
    try {
      // Manda pro banco só nome e número
      const { error } = await (supabase as any).from('ambientes').insert([{ nome: nomeAmbiente, capacidade: Number(capacidadeAmbiente) }]);
      if (error) throw error;
      // Zera as caixas
      setNomeAmbiente(''); setCapacidadeAmbiente(''); 
      // Busca de novo pra ele aparecer na listinha de baixo
      fetchAmbientes();
      alert('Ambiente cadastrado com sucesso!');
    } catch (err) {
      alert('Erro ao cadastrar ambiente.');
    } finally {
      setLoading(false);
    }
  };

  // Aba Gerenciar: Destruir sala
  const handleDeletarAmbiente = async (id: string) => {
    // Alerta pra não ter choro depois
    if(!confirm('Deseja realmente remover este ambiente?')) return;
    // O pulo do gato: Não apaga a sala de verdade, só esconde (`ativo = false`), assim o PDF antigo não quebra!
    await (supabase as any).from('ambientes').update({ ativo: false }).eq('id', id);
    fetchAmbientes(); // Recarrega
  };

  const handleCadastrarObra = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!obraAmbienteId || !obraDataInicio || !obraDataFim) return;
    if (obraDataFim < obraDataInicio) {
      alert('A data de término deve ser igual ou posterior à data de início.');
      return;
    }
    const { error } = await (supabase as any).from('ambiente_obras').insert([{
      ambiente_id: obraAmbienteId,
      data_inicio: obraDataInicio,
      data_fim: obraDataFim,
      descricao: obraDescricao.trim() || null,
    }]);
    if (error) { alert('Erro ao cadastrar período de obra: ' + error.message); return; }
    setObraAmbienteId('');
    setObraDataInicio('');
    setObraDataFim('');
    setObraDescricao('');
    fetchObras();
  };

  const handleDeletarObra = async (id: string) => {
    if (!confirm('Deseja encerrar/remover este período de obra?')) return;
    await (supabase as any).from('ambiente_obras').delete().eq('id', id);
    fetchObras();
  };

  // ========================================================================
  // EXPORTAÇÃO PARA O GOOGLE SHEETS COM BYPASS DE CORS (AULA DE CIBERSEGURANÇA)
  // ========================================================================
  const handleSyncSheet = async () => {
    setSyncing(true);
    try {
      const payload = agendamentos.map(ag => ({
        id: ag.id,
        data_agendamento: ag.data_agendamento.split('-').reverse().join('/'),
        hora_inicio: ag.hora_inicio.slice(0, 5),
        hora_fim: ag.hora_fim.slice(0, 5),
        ambiente: ag.ambientes?.nome || 'Ambiente Excluído',
        titulo_evento: ag.titulo_evento,
        responsavel: ag.user_name,
        quantidade_pessoas: ag.quantidade_pessoas,
        observacao: ag.observacao || "",
        status: ag.status.toUpperCase(),
        motivo_reprovacao: ag.motivo_reprovacao || "",
        historico_edicao: ag.historico_edicao || "",
        criado_em: "Exportado via Sistema"
      }));

      const { error } = await supabase.functions.invoke('salvar-agendamento-planilha', {
        body: payload
      });
      if (error) throw error;

      // Se passou batido e enviou, salva a hora do sucesso
      const agora = new Date(); 
      // Grava no cérebro do navegador (F12 > Application > LocalStorage)
      localStorage.setItem('sge_gsu_last_sync', agora.toISOString());
      // Salva no State pra tirar a faixa amarela da tela do chefe na hora
      setUltimaSincronizacao(agora);

      alert("Planilha sincronizada com sucesso! Verifique o Google Sheets.");
    } catch (err) {
      console.error(err);
      alert("Erro ao enviar dados para a planilha. Verifique o console.");
    } finally {
      setSyncing(false); // Para de girar o treco
    }
  };

  // Variável que guarda o NÚMERO total de reservas com a palavra 'pendente'
  const agendamentosPendentesGeral = useMemo(() => {
    return agendamentos.filter(a => a.status === 'pendente').length;
  }, [agendamentos]);

  // Transforma a data que a pessoa clicou no calendário num formato legível pro banco
  const selectedDateTelaStr = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Sao_Paulo' }).format(selectedDate);
  
  // Lista de agendamentos só pra preencher a aba "Dia"
  const dateBookings = useMemo(() => {
    return agendamentos
      .filter(s => s.data_agendamento === selectedDateTelaStr)
      .sort((a, b) => a.hora_inicio.localeCompare(b.hora_inicio));
  }, [agendamentos, selectedDateTelaStr]);

  // ========================================================================
  // MATEMÁTICA AVANÇADA DE CALENDÁRIO: ACHAR O INÍCIO E FIM DA SEMANA
  // ========================================================================
  const { pdfStartOfWeek, pdfEndOfWeek, pdfStartStr, pdfEndStr } = useMemo(() => {
    // Quebra a data "2026-04-19" em Ano(2026), Mes(04), Dia(19)
    const [y, m, d] = pdfDateStr.split('-').map(Number);
    // O mês no JavaScript começa do zero (0=Jan, 1=Fev...), por isso o m - 1
    const refDate = new Date(y, m - 1, d); 
    // Descobre em qual dedo da semana cai (Domingo = 0, Seg = 1...)
    const day = refDate.getDay(); 
    
    const start = new Date(refDate);
    // Volta a data no tempo subtraindo o número da semana pra cair EXATAMENTE num Domingo
    start.setDate(refDate.getDate() - day); 
    
    const end = new Date(start);
    // Pula 6 dias pra frente pra cair num Sábado
    end.setDate(start.getDate() + 6); 

    // Formata tudo pra string de novo pra o banco entender
    const startStr = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Sao_Paulo' }).format(start);
    const endStr = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Sao_Paulo' }).format(end);

    // Devolve os 4 pedaços mágicos pro resto do código usar
    return { pdfStartOfWeek: start, pdfEndOfWeek: end, pdfStartStr: startStr, pdfEndStr: endStr };
  }, [pdfDateStr]); // Só roda de novo se ele trocar o dia no input de gerar PDF

  // Agrupa os eventos em "caixinhas" baseadas nos dias para montar as páginas do PDF
  const groupedPdfBookings = useMemo(() => {
    // Filtra de domingo a sábado
    const filtered = agendamentos.filter(a => a.data_agendamento >= pdfStartStr && a.data_agendamento <= pdfEndStr)
                                 .sort((a,b) => a.data_agendamento === b.data_agendamento ? a.hora_inicio.localeCompare(b.hora_inicio) : a.data_agendamento.localeCompare(b.data_agendamento));
    
    // Cria um objeto vazio parecendo um dicionário
    const grouped: Record<string, Agendamento[]> = {};
    // Enfia cada evento na página do seu dia correspondente
    filtered.forEach(ag => {
      if (!grouped[ag.data_agendamento]) grouped[ag.data_agendamento] = [];
      grouped[ag.data_agendamento].push(ag);
    });
    return grouped;
  }, [agendamentos, pdfStartStr, pdfEndStr]);

  // Função hacker que tira um "print invisível" do HTML oculto e cospe um PDF na mesa
  const handleExportPDF = async () => {
    setExporting(true); // Mostra que tá trabalhando
    try {
      // Injeta a biblioteca html2pdf sorrateiramente no projeto caso ela não esteja lá
      const loadScript = (src: string) => {
        return new Promise((resolve, reject) => {
          if (document.querySelector(`script[src="${src}"]`)) return resolve(true);
          const script = document.createElement('script');
          script.src = src;
          script.onload = resolve;
          script.onerror = reject;
          document.head.appendChild(script);
        });
      };

      // Chama a função injetora passando a CDN
      await loadScript('https://cdnjs.cloudflare.com/ajax/libs/html2pdf.js/0.10.1/html2pdf.bundle.min.js');

      // Caça a div feiosa escondida que tem a tabela HTML
      const template = document.getElementById('weekly-report-template');
      if (!template) throw new Error("Template de relatório não encontrado.");

      // Suga a alma da Div (Pega o código cru HTML)
      const htmlContent = template.innerHTML;

      // Opções da impressora virtual
      const opt = {
        margin: [10, 10, 10, 10], // Bordinhas de 1cm
        filename: `Agenda_Semanal_${pdfStartStr.replace(/-/g, '_')}.pdf`, // Nome bonito
        image: { type: 'jpeg', quality: 1 }, 
        html2canvas: { 
          scale: 2, // 2x de zoom pra ficar HD na hora do print
          useCORS: true, // Autoriza imagens de fora 
          letterRendering: true
        },
        jsPDF: { unit: 'mm', format: 'a4', orientation: 'landscape' }, // Deita a folha A4 (Paisagem)
        pagebreak: { mode: ['css', 'legacy'] } // Corta os blocos direitinho se vazar a folha
      };

      // Mágica! A biblioteca mastiga o texto e tosse um arquivo .pdf pro navegador salvar
      await (window as any).html2pdf().set(opt).from(htmlContent).save();
      
      setExporting(false); // Acabou
      setShowPdfModal(false); // Some com a janela

    } catch (err) {
      console.error(err);
      alert("Erro ao gerar o PDF.");
      setExporting(false);
    }
  };

  const handleExportMetricsPDF = async () => {
    setExportingMetrics(true);
    try {
      const loadScript = (src: string) => new Promise((resolve, reject) => {
        if (document.querySelector(`script[src="${src}"]`)) return resolve(true);
        const script = document.createElement('script');
        script.src = src; script.onload = resolve; script.onerror = reject;
        document.head.appendChild(script);
      });
      await loadScript('https://cdnjs.cloudflare.com/ajax/libs/html2pdf.js/0.10.1/html2pdf.bundle.min.js');
      const template = document.getElementById('metrics-report-template');
      if (!template) throw new Error('Template de métricas não encontrado.');
      const opt = {
        margin: [12, 12, 12, 12],
        filename: `Metricas_Agendamentos_${new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Sao_Paulo' }).format(new Date())}.pdf`,
        image: { type: 'jpeg', quality: 1 },
        html2canvas: { scale: 2, useCORS: true, letterRendering: true },
        jsPDF: { unit: 'mm', format: 'a4', orientation: 'portrait' },
        pagebreak: { mode: ['css', 'legacy'] },
      };
      await (window as any).html2pdf().set(opt).from(template.innerHTML).save();
    } catch (err) {
      console.error(err);
      alert('Erro ao gerar o PDF de métricas.');
    } finally {
      setExportingMetrics(false);
    }
  };

  // Função que devolve uma TAG de design com corzinhas dependendo da palavra "aprovado, reprovado..."
  const renderStatusBadge = (status: string) => {
    if (status === 'aprovado') return <span className="px-2 py-1 bg-emerald-100 text-emerald-700 rounded-md text-[10px] font-black uppercase flex items-center gap-1"><CheckCircle2 size={12}/> Aprovado</span>;
    if (status === 'reprovado') return <span className="px-2 py-1 bg-red-100 text-red-700 rounded-md text-[10px] font-black uppercase flex items-center gap-1"><XCircle size={12}/> Reprovado</span>;
    if (status === 'cancelado') return <span className="px-2 py-1 bg-slate-200 text-slate-600 rounded-md text-[10px] font-black uppercase flex items-center gap-1"><X size={12}/> Cancelado</span>;
    // O padrão é pintar de amarelinho se não for nenhum desses
    return <span className="px-2 py-1 bg-amber-100 text-amber-700 rounded-md text-[10px] font-black uppercase flex items-center gap-1"><Clock size={12}/> Pendente</span>;
  };

  // O Picasso do sistema: Desenha a grade de quadradinhos do modo "Mês"
  const renderCalendarioMes = () => {
    const year = selectedDate.getFullYear();
    const month = selectedDate.getMonth();
    // Descobre em que "casinha" (Domingo, Seg...) começa o dia 01 daquele mês
    const firstDay = new Date(year, month, 1).getDay(); 
    // Descobre se o mês morre no dia 28, 30 ou 31
    const daysInMonth = new Date(year, month + 1, 0).getDate(); 
    
    // Cria blocos mortos/fantasmas pro começo da grade antes do dia 01
    const blanks = Array(firstDay).fill(null); 
    // Cria um array só com números [1, 2, 3...]
    const days = Array.from({length: daysInMonth}, (_, i) => i + 1); 
    // Funde os blocos fantasmas com os blocos vivos
    const slots = [...blanks, ...days]; 

    const weekDays = ['Dom', 'Seg', 'Ter', 'Qua', 'Qui', 'Sex', 'Sáb'];

    return (
      <div className="animate-in fade-in duration-300">
        {/* Renderiza o letreiro dos dias da semana no topo */}
        <div className="grid grid-cols-7 gap-1 md:gap-2 mb-2">
          {weekDays.map(wd => <div key={wd} className="text-center text-[10px] md:text-xs font-black text-slate-400 uppercase">{wd}</div>)}
        </div>
        {/* Renderiza a malha de slots (quadradinhos) */}
        <div className="grid grid-cols-7 gap-1 md:gap-2">
          {slots.map((day, idx) => {
            // Se for bloco fantasma, pinta de cinza claro e morre aí
            if (!day) return <div key={`blank-${idx}`} className="h-16 md:h-28 bg-slate-50/50 rounded-xl border border-slate-100/50"></div>;
            
            // Pega a data YYYY-MM-DD desse dia específico que o map tá desenhando agora
            const dateStr = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Sao_Paulo' }).format(new Date(year, month, day));
            // Garimpa se tem evento nesse dia
            const dayEvents = agendamentos.filter(a => a.data_agendamento === dateStr && a.status !== 'reprovado' && a.status !== 'cancelado');
            // Checa se esse dia é exatemente o HOJE na vida real pra marcar a cor
            const isToday = dateStr === new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Sao_Paulo' }).format(new Date());

            return (
              <div 
                key={day} 
                // Se ele clicar no bloco, muda o state principal e chuta ele pra visão do "Dia"
                onClick={() => { setSelectedDate(new Date(year, month, day)); setViewMode('dia'); }}
                // CSS Dinâmico: Borda azul do dia, borda roxa se tiver evento, sombra se hover...
                className={`h-16 md:h-28 p-1 md:p-2 rounded-xl border cursor-pointer transition-all flex flex-col hover:border-indigo-400 hover:shadow-md ${isToday ? 'bg-indigo-50 border-indigo-200' : 'bg-white border-slate-200'} ${dayEvents.length > 0 ? 'border-l-4 border-l-indigo-500' : ''}`}
              >
                {/* Número do dia */}
                <div className="flex justify-between items-start">
                  <span className={`text-xs md:text-sm font-black ${isToday ? 'text-indigo-600' : 'text-slate-700'}`}>{day}</span>
                  {/* Se for mobile e tiver evento, põe a bolinha roxa com o número de reuniões */}
                  {dayEvents.length > 0 && (
                    <span className="bg-indigo-100 text-indigo-700 text-[9px] font-bold px-1.5 py-0.5 rounded-full md:hidden">
                      {dayEvents.length}
                    </span>
                  )}
                </div>
                
                {/* Barrinha dos eventinhos em miniatura (só aparece no PC/Tablet) */}
                <div className="flex-1 overflow-y-auto mt-1 space-y-1 custom-scrollbar hidden md:block">
                  {/* Corta nos 3 primeiros pra não estourar a caixa */}
                  {dayEvents.slice(0, 3).map(ev => (
                    <div key={ev.id} className={`text-[9px] font-bold px-1.5 py-0.5 rounded truncate ${ev.status === 'aprovado' ? 'bg-emerald-100 text-emerald-700' : 'bg-amber-100 text-amber-700'}`}>
                      {ev.hora_inicio.slice(0,5)} - {ev.titulo_evento}
                    </div>
                  ))}
                  {/* Se tiver 4 ou mais, mostra "+ X eventos" */}
                  {dayEvents.length > 3 && (
                     <div className="text-[9px] text-slate-400 font-bold px-1 text-center">+{dayEvents.length - 3} eventos</div>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      </div>
    );
  };

  // ==========================================
  // RETORNO VISUAL GERAL DO COMPONENTE (JSX)
  // O que vai de fato pra tela do HTML
  // ==========================================
  return (
    // Fundo da Tela
    <div className="space-y-8 pb-20 animate-in fade-in duration-500 relative">

      {/* BANNER: Novo agendamento pendente recebido em tempo real */}
      {novoPendenteAlert && userRole === 'regional_admin' && (
        <div className="fixed top-4 right-4 z-[60] animate-in slide-in-from-top-2 duration-300">
          <div className="bg-amber-500 text-white rounded-2xl shadow-2xl px-5 py-4 flex items-center gap-4 max-w-sm">
            <div className="w-10 h-10 bg-amber-400 rounded-xl flex items-center justify-center shrink-0">
              <AlertTriangle size={20} />
            </div>
            <div className="flex-1">
              <p className="font-black text-sm uppercase tracking-tight">Novo agendamento pendente!</p>
              <p className="text-xs opacity-80 font-medium mt-0.5">Um pedido chegou e aguarda aprovação.</p>
            </div>
            <div className="flex flex-col gap-1.5 shrink-0">
              <button
                onClick={() => { setNovoPendenteAlert(false); setShowPendentesModal(true); }}
                className="px-3 py-1.5 bg-white text-amber-600 rounded-xl text-[10px] font-black uppercase tracking-widest hover:bg-amber-50 transition-all"
              >
                Ver
              </button>
              <button
                onClick={() => setNovoPendenteAlert(false)}
                className="px-3 py-1.5 bg-amber-400/50 text-white rounded-xl text-[10px] font-black uppercase tracking-widest hover:bg-amber-400 transition-all"
              >
                Fechar
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ----------------------------------------------------- */}
      {/* SESSÃO DE MODAIS (CAIXAS FLUTUANTES)                  */}
      {/* ----------------------------------------------------- */}

      {/* 1. MODAL DE APROVAÇÃO RÁPIDA DE PENDÊNCIAS (A NOVIDADE!) */}
      {/* Se o state for true, desenha a janela escura no fundo */}
      {showPendentesModal && (
        <div className="fixed inset-0 bg-slate-900/60 backdrop-blur-sm z-50 flex items-center justify-center p-4">
          <div className="bg-white rounded-[2rem] p-8 max-w-4xl w-full max-h-[90vh] flex flex-col shadow-2xl animate-in zoom-in-95 duration-200">
            
            {/* Cabecera do Modal de Aprovações */}
            <div className="flex justify-between items-center mb-6 border-b border-slate-100 pb-4 shrink-0">
              <h3 className="text-xl font-black text-slate-800 uppercase tracking-tight flex items-center gap-2">
                <AlertTriangle size={24} className="text-amber-500"/> Fila de Aprovação
              </h3>
              {/* Botão X para fechar */}
              <button onClick={() => setShowPendentesModal(false)} className="p-2 text-slate-400 hover:text-slate-600 hover:bg-slate-100 rounded-full transition-all">
                <X size={24}/>
              </button>
            </div>

            {/* Listona com barra de rolagem (overflow-y-auto) */}
            <div className="overflow-y-auto space-y-4 custom-scrollbar pr-2 flex-1">
              {agendamentosPendentesLista.length > 0 ? (
                // Mapeia todos os que estão pendentes e cria um "Card" pra eles
                agendamentosPendentesLista.map(b => (
                  <div key={b.id} className="p-5 bg-slate-50 border border-slate-200 rounded-2xl flex flex-col md:flex-row md:items-center justify-between gap-4 transition-all hover:shadow-md hover:border-amber-300">
                    
                    {/* Lado esquerdo do Card: Dados */}
                    <div className="flex items-start gap-4">
                      {/* Ícone reloginho amarelo */}
                      <div className="w-12 h-12 rounded-2xl bg-amber-100 text-amber-600 flex items-center justify-center shrink-0">
                        <Clock size={20} />
                      </div>
                      <div>
                        <div className="flex flex-wrap items-center gap-2 mb-1">
                          <h3 className="font-black uppercase text-base text-slate-800">{b.titulo_evento}</h3>
                          {/* Printa a data certinha */}
                          <span className="bg-indigo-100 text-indigo-700 text-[10px] font-black px-2 py-0.5 rounded-md uppercase">
                            {b.data_agendamento.split('-').reverse().join('/')}
                          </span>
                        </div>
                        {/* Rodapézinho com os dados da sala e hora */}
                        <div className="flex flex-wrap items-center gap-3 mt-1 text-xs font-bold text-slate-500">
                          <span className="flex items-center gap-1"><Building2 size={12} className="text-indigo-500"/> {b.ambientes?.nome}</span>
                          <span className="flex items-center gap-1"><Clock size={12} className="text-indigo-500"/> {b.hora_inicio.slice(0,5)} às {b.hora_fim.slice(0,5)}</span>
                          <span className="flex items-center gap-1"><Users size={12} className="text-indigo-500"/> {b.quantidade_pessoas} pess.</span>
                        </div>
                        {/* Se o cara pedir microfone ou coisas extras */}
                        {b.observacao && (
                          <p className="text-[11px] text-slate-500 mt-2 font-medium italic border-l-2 border-slate-300 pl-2">Obs: {b.observacao}</p>
                        )}
                      </div>
                    </div>

                    {/* Lado Direito do Card: Botões da Guilhotina */}
                    <div className="flex flex-col items-end gap-2 shrink-0 border-t md:border-t-0 md:border-l border-slate-200 pt-3 md:pt-0 md:pl-4 mt-2 md:mt-0 w-full md:w-auto">
                      <div className="text-right w-full space-y-1.5">
                        <div>
                          <p className="text-[9px] uppercase font-black text-slate-400 tracking-widest">Responsável</p>
                          <p className="text-xs font-bold text-indigo-700">{b.user_name}</p>
                        </div>
                        {b.solicitor_name && (
                          <div>
                            <p className="text-[9px] uppercase font-black text-slate-400 tracking-widest">Solicitante</p>
                            <p className="text-xs font-bold text-slate-700 flex items-center justify-end gap-1"><User size={10}/>{b.solicitor_name}</p>
                            {b.solicitor_whatsapp && (
                              <p className="text-[10px] font-bold text-emerald-600 flex items-center justify-end gap-1"><Phone size={10}/>{b.solicitor_whatsapp}</p>
                            )}
                          </div>
                        )}
                      </div>
                      <div className="flex items-center justify-end gap-2 mt-1 w-full">
                        {/* Botão de Dar O.K - Note que a função é a mesma alterarStatus */}
                        <button onClick={() => alterarStatus(b.id, 'aprovado')} className="flex-1 md:flex-none px-4 py-2 bg-emerald-50 text-emerald-600 hover:bg-emerald-600 hover:text-white rounded-xl transition-all flex items-center justify-center gap-1.5 text-[10px] font-black uppercase tracking-widest"><Check size={16}/> Aprovar</button>
                        {/* Botão de Negar */}
                        <button onClick={() => alterarStatus(b.id, 'reprovado')} className="flex-1 md:flex-none px-4 py-2 bg-red-50 text-red-600 hover:bg-red-600 hover:text-white rounded-xl transition-all flex items-center justify-center gap-1.5 text-[10px] font-black uppercase tracking-widest"><X size={16}/> Reprovar</button>
                      </div>
                    </div>

                  </div>
                ))
              ) : (
                // Quando o Admin aprovar o último e o array esvaziar, ele cai aqui mostrando tela de sucesso!
                <div className="text-center py-10 text-slate-400 flex flex-col items-center">
                  <CheckCircle2 size={48} className="mb-3 text-emerald-400 opacity-50" />
                  <p className="font-bold text-lg text-slate-600">Fila zerada!</p>
                  <p className="text-sm">Todos os agendamentos já foram analisados.</p>
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {/* 2. MODAL: Histórico de Edições Antigas */}
      {historicoModal && (
        <div className="fixed inset-0 bg-slate-900/60 backdrop-blur-sm z-50 flex items-center justify-center p-4">
          <div className="bg-white rounded-[2rem] p-8 max-w-lg w-full shadow-2xl animate-in zoom-in-95 duration-200">
            <div className="flex justify-between items-center mb-6 border-b border-slate-100 pb-4">
              <h3 className="text-xl font-black text-slate-800 uppercase tracking-tight flex items-center gap-2">
                <History size={24} className="text-indigo-600"/> Histórico de Edições
              </h3>
              <button onClick={() => setHistoricoModal(null)} className="p-2 text-slate-400 hover:text-slate-600 hover:bg-slate-100 rounded-full transition-all">
                <X size={24}/>
              </button>
            </div>
            
            <div className="max-h-[60vh] overflow-y-auto space-y-3 custom-scrollbar pr-2">
              {historicoModal.historico_edicao ? (
                // Quebra a stringão usando o \n e mapeia linha por linha
                historicoModal.historico_edicao.split('\n').map((linha, index) => (
                  <div key={index} className="p-4 bg-slate-50 rounded-2xl border border-slate-200 text-sm font-medium text-slate-700">
                    {linha}
                  </div>
                ))
              ) : (
                <p className="text-center text-slate-400 font-bold py-4">Nenhuma edição registrada.</p>
              )}
            </div>
            <button onClick={() => setHistoricoModal(null)} className="w-full mt-6 py-4 bg-slate-100 hover:bg-slate-200 text-slate-700 rounded-2xl font-black text-xs uppercase tracking-widest transition-all">
              Fechar
            </button>
          </div>
        </div>
      )}

      {/* 3. MODAL: O Editor de Agendamentos (Com os Inputs preenchidos) */}
      {agendamentoEditando && (
        <div className="fixed inset-0 bg-slate-900/60 backdrop-blur-sm z-50 flex items-center justify-center p-4">
          <div className="bg-white rounded-[2rem] p-8 max-w-2xl w-full shadow-2xl animate-in zoom-in-95 duration-200">
            <div className="flex justify-between items-center mb-6">
              <h3 className="text-xl font-black text-slate-800 uppercase tracking-tight flex items-center gap-2"><Edit3 size={24} className="text-indigo-600"/> Editar Agendamento</h3>
              {/* Fecha e reseta o formulário */}
              <button onClick={() => { setAgendamentoEditando(null); setAgendamentoForm(getFormDefaults()); }} className="p-2 text-slate-400 hover:text-slate-600 hover:bg-slate-100 rounded-full transition-all">
                <X size={24}/>
              </button>
            </div>
            
            <form onSubmit={salvarEdicao} className="space-y-4">
              <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                <div>
                  <label className="block text-[10px] font-black text-slate-500 uppercase mb-1">Data</label>
                  <input type="date" required value={agendamentoForm.data_agendamento} onChange={e => setAgendamentoForm({...agendamentoForm, data_agendamento: e.target.value})} className="w-full bg-slate-50 border border-slate-200 rounded-xl px-3 py-2 font-bold" />
                </div>
                <div>
                  <label className="block text-[10px] font-black text-slate-500 uppercase mb-1">Início</label>
                  <input type="time" required value={agendamentoForm.hora_inicio} onChange={e => setAgendamentoForm({...agendamentoForm, hora_inicio: e.target.value})} className="w-full bg-slate-50 border border-slate-200 rounded-xl px-3 py-2 font-bold" />
                </div>
                <div>
                  <label className="block text-[10px] font-black text-slate-500 uppercase mb-1">Término</label>
                  <input type="time" required value={agendamentoForm.hora_fim} onChange={e => setAgendamentoForm({...agendamentoForm, hora_fim: e.target.value})} className="w-full bg-slate-50 border border-slate-200 rounded-xl px-3 py-2 font-bold" />
                </div>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <div>
                  <label className="block text-[10px] font-black text-slate-500 uppercase mb-1">Ambiente</label>
                  <select required value={agendamentoForm.ambiente_id} onChange={e => setAgendamentoForm({...agendamentoForm, ambiente_id: e.target.value})} className="w-full bg-slate-50 border border-slate-200 rounded-xl px-3 py-2 font-bold">
                    {ambientes.map(a => <option key={a.id} value={a.id}>{a.nome}</option>)}
                  </select>
                </div>
                <div>
                  <label className="block text-[10px] font-black text-slate-500 uppercase mb-1">Título do Evento</label>
                  <input type="text" required value={agendamentoForm.titulo_evento} onChange={e => setAgendamentoForm({...agendamentoForm, titulo_evento: e.target.value})} className="w-full bg-slate-50 border border-slate-200 rounded-xl px-3 py-2 font-bold" />
                </div>
              </div>

              <div className="flex gap-3 mt-6">
                <button type="button" onClick={() => { setAgendamentoEditando(null); setAgendamentoForm(getFormDefaults()); }} className="flex-1 py-3 bg-slate-100 hover:bg-slate-200 text-slate-600 rounded-xl font-black text-xs uppercase tracking-widest">Cancelar</button>
                <button type="submit" disabled={loading} className="flex-1 py-3 bg-indigo-600 hover:bg-indigo-700 text-white rounded-xl font-black text-xs uppercase tracking-widest">{loading ? 'Salvando...' : 'Salvar Alterações'}</button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* 4. MODAL: O Painel pra Baixar o PDF */}
      {showPdfModal && (
        <div className="fixed inset-0 bg-slate-900/60 backdrop-blur-sm z-50 flex items-center justify-center p-4">
          <div className="bg-white rounded-[2rem] p-8 max-w-md w-full shadow-2xl animate-in zoom-in-95 duration-200">
            <div className="flex justify-between items-center mb-6">
              <h3 className="text-xl font-black text-slate-800 uppercase tracking-tight">Exportar PDF Semanal</h3>
              <button onClick={() => setShowPdfModal(false)} className="p-2 text-slate-400 hover:text-slate-600 hover:bg-slate-100 rounded-full transition-all">
                <X size={24}/>
              </button>
            </div>
            
            <p className="text-sm text-slate-500 font-bold mb-6">
              Selecione qualquer data. O sistema gerará um PDF no formato Paisagem, do <span className="text-indigo-600">Domingo ao Sábado</span> daquela semana.
            </p>
            
            <div className="mb-8 p-6 bg-slate-50 rounded-[1.5rem] border border-slate-100">
              <label className="block text-[10px] font-black text-slate-500 uppercase tracking-widest mb-3">Data de Referência</label>
              <input 
                type="date"
                value={pdfDateStr}
                onChange={e => setPdfDateStr(e.target.value)}
                className="w-full bg-white border border-slate-200 text-slate-800 rounded-2xl px-4 py-3 font-black focus:ring-2 focus:ring-indigo-500 outline-none text-lg text-center"
              />
            </div>

            <div className="flex gap-3">
              <button onClick={() => setShowPdfModal(false)} className="flex-1 py-4 bg-slate-100 hover:bg-slate-200 text-slate-600 rounded-2xl font-black text-xs uppercase tracking-widest transition-all">Cancelar</button>
              <button onClick={handleExportPDF} disabled={exporting} className="flex-1 py-4 bg-indigo-600 hover:bg-indigo-700 text-white rounded-2xl font-black text-xs uppercase tracking-widest transition-all flex items-center justify-center gap-2 shadow-lg">
                {exporting ? <Loader2 className="animate-spin" size={18}/> : <FileDown size={18}/>}
                Baixar PDF
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ----------------------------------------------------- */}
      {/* O TEMPLATE DO PDF ESCONDIDO DA TELA */}
      {/* Esse div precisa ser invisivel pra não feiar o site, a biblioteca chupa ele */}
      {/* ----------------------------------------------------- */}
      <div id="weekly-report-template" style={{ display: 'none' }}>
         <TimbradoHeader />
         <div style={{ background: 'white', width: '1080px', padding: '40px', boxSizing: 'border-box', color: 'black', fontFamily: 'system-ui, -apple-system, sans-serif' }}>
           <div style={{ borderBottom: '6px solid #4f46e5', paddingBottom: '25px', marginBottom: '40px', pageBreakInside: 'avoid' }}>
               <table style={{ width: '100%' }}>
                   <tbody>
                     <tr>
                         <td style={{ border: 'none' }}>
                             <h1 style={{ margin: 0, fontSize: '38px', fontWeight: 900, color: '#0f172a' }}>AGENDA DE AMBIENTES</h1>
                             <p style={{ margin: 0, fontSize: '16px', color: '#64748b', fontWeight: 800, textTransform: 'uppercase', letterSpacing: '2px' }}>CRONOGRAMA SEMANAL DA REGIONAL</p>
                         </td>
                         <td style={{ border: 'none', textAlign: 'right' }}>
                             <p style={{ margin: 0, fontWeight: 900, fontSize: '22px', color: '#1e293b' }}>
                               {pdfStartOfWeek.toLocaleDateString('pt-BR')} a {pdfEndOfWeek.toLocaleDateString('pt-BR')}
                             </p>
                             <p style={{ margin: 0, fontSize: '14px', color: '#94a3b8', fontWeight: 800 }}>SGE-GSU INTELLIGENCE II</p>
                         </td>
                     </tr>
                   </tbody>
               </table>
           </div>

           {Object.keys(groupedPdfBookings).length === 0 ? (
             <div style={{ padding: '40px', textAlign: 'center', fontSize: '18px', color: '#94a3b8', fontWeight: 'bold' }}>Nenhum evento agendado para esta semana.</div>
           ) : (
             Object.keys(groupedPdfBookings).sort().map(dataStr => {
               const [y, m, d] = dataStr.split('-');
               const dateObj = new Date(Number(y), Number(m) - 1, Number(d));
               const dayOfWeek = dateObj.toLocaleDateString('pt-BR', { weekday: 'long' });
               const formattedDate = dateObj.toLocaleDateString('pt-BR');

               return (
                 <div key={dataStr} style={{ marginBottom: '40px', pageBreakInside: 'avoid' }}>
                   <h4 style={{ margin: '0 0 15px 0', fontSize: '20px', fontWeight: 900, color: '#4f46e5', textTransform: 'uppercase', borderBottom: '3px solid #e2e8f0', paddingBottom: '10px' }}>
                     {dayOfWeek}, {formattedDate}
                   </h4>
                   <table style={{ width: '100%', borderCollapse: 'collapse' }}>
                       <thead>
                           <tr style={{ background: '#f8fafc', pageBreakInside: 'avoid' }}>
                               <th style={{ padding: '16px', border: '2px solid #cbd5e1', fontSize: '15px', textAlign: 'left', color: '#334155', width: '12%', fontWeight: 900 }}>HORÁRIO</th>
                               <th style={{ padding: '16px', border: '2px solid #cbd5e1', fontSize: '15px', textAlign: 'left', color: '#334155', width: '23%', fontWeight: 900 }}>AMBIENTE</th>
                               <th style={{ padding: '16px', border: '2px solid #cbd5e1', fontSize: '15px', textAlign: 'left', color: '#334155', width: '50%', fontWeight: 900 }}>EVENTO / OBSERVAÇÃO</th>
                               <th style={{ padding: '16px', border: '2px solid #cbd5e1', fontSize: '15px', textAlign: 'center', color: '#334155', width: '15%', fontWeight: 900 }}>LOTAÇÃO</th>
                           </tr>
                       </thead>
                       <tbody>
                           {groupedPdfBookings[dataStr].map(row => (
                               <tr key={row.id} style={{ pageBreakInside: 'avoid' }}>
                                   <td style={{ padding: '16px', border: '2px solid #cbd5e1', fontSize: '15px', fontWeight: 900, color: '#d97706' }}>
                                       {row.hora_inicio.slice(0,5)} às {row.hora_fim.slice(0,5)}
                                   </td>
                                   <td style={{ padding: '16px', border: '2px solid #cbd5e1', fontSize: '15px', fontWeight: 900, textTransform: 'uppercase', color: '#1e293b' }}>
                                       {row.ambientes?.nome}
                                   </td>
                                   <td style={{ padding: '16px', border: '2px solid #cbd5e1', fontSize: '15px' }}>
                                       <div style={{ fontWeight: 900, color: '#0f172a', textTransform: 'uppercase', marginBottom: '6px', fontSize: '16px' }}>{row.titulo_evento}</div>
                                       <div style={{ fontWeight: 800, color: '#4f46e5', fontSize: '13px', textTransform: 'uppercase' }}>RESPONSÁVEL: {row.user_name}</div>
                                       {row.observacao && <div style={{ color: '#64748b', fontSize: '13px', marginTop: '6px', fontStyle: 'italic', fontWeight: 600 }}>Obs: {row.observacao}</div>}
                                   </td>
                                   <td style={{ padding: '16px', border: '2px solid #cbd5e1', fontSize: '15px', textAlign: 'center', fontWeight: 900, color: '#059669' }}>
                                       {row.quantidade_pessoas} pessoas
                                   </td>
                               </tr>
                           ))}
                       </tbody>
                   </table>
                 </div>
               );
             })
           )}
           <div style={{ marginTop: '70px', paddingTop: '30px', borderTop: '3px solid #f1f5f9', textAlign: 'center', pageBreakInside: 'avoid' }}>
               <p style={{ fontSize: '14px', fontWeight: 900, color: '#cbd5e1', textTransform: 'uppercase', letterSpacing: '5px' }}>SGE-GSU INTELLIGENCE • DOCUMENTO OFICIAL</p>
           </div>
         </div>
         <TimbradoFooter />
      </div>

      {/* TEMPLATE OCULTO: PDF DE MÉTRICAS */}
      <div id="metrics-report-template" style={{ display: 'none' }}>
        <TimbradoHeader />
        <div style={{ fontFamily: 'Arial, sans-serif', padding: '40px', color: '#0f172a', maxWidth: '800px', margin: '0 auto' }}>
          {/* Cabeçalho */}
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', marginBottom: '40px', paddingBottom: '24px', borderBottom: '3px solid #6366f1' }}>
            <div>
              <p style={{ fontSize: '11px', fontWeight: 900, color: '#6366f1', textTransform: 'uppercase', letterSpacing: '4px', marginBottom: '6px' }}>SGE-GSU · URE Guarulhos Sul</p>
              <h1 style={{ fontSize: '28px', fontWeight: 900, color: '#0f172a', textTransform: 'uppercase', margin: 0 }}>Relatório de Métricas</h1>
              <p style={{ fontSize: '13px', color: '#64748b', fontWeight: 700, marginTop: '4px' }}>Agendamento de Ambientes</p>
            </div>
            <div style={{ textAlign: 'right' }}>
              <p style={{ fontSize: '11px', fontWeight: 900, color: '#94a3b8', textTransform: 'uppercase', letterSpacing: '2px' }}>Gerado em</p>
              <p style={{ fontSize: '14px', fontWeight: 900, color: '#334155' }}>{new Date().toLocaleDateString('pt-BR', { day: '2-digit', month: 'long', year: 'numeric' })}</p>
            </div>
          </div>

          {/* KPIs */}
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(4, 1fr)', gap: '16px', marginBottom: '40px' }}>
            {[
              { label: 'Total de Agendamentos', value: metricas.totalValidos, color: '#6366f1' },
              { label: 'Este Mês', value: metricas.porMesOrdenado.at(-1)?.[1] ?? 0, color: '#10b981' },
              { label: 'Ambientes Ativos', value: ambientes.length, color: '#8b5cf6' },
              { label: 'Pendentes', value: agendamentosPendentesLista.length, color: '#f59e0b' },
            ].map(({ label, value, color }) => (
              <div key={label} style={{ background: '#f8fafc', border: `2px solid ${color}30`, borderRadius: '16px', padding: '20px', textAlign: 'center' }}>
                <p style={{ fontSize: '10px', fontWeight: 900, color: '#94a3b8', textTransform: 'uppercase', letterSpacing: '2px', marginBottom: '8px' }}>{label}</p>
                <p style={{ fontSize: '36px', fontWeight: 900, color, margin: 0, lineHeight: 1 }}>{value}</p>
              </div>
            ))}
          </div>

          {/* Evolução mensal */}
          <div style={{ marginBottom: '40px' }}>
            <h2 style={{ fontSize: '14px', fontWeight: 900, color: '#6366f1', textTransform: 'uppercase', letterSpacing: '3px', marginBottom: '16px' }}>Evolução Mensal</h2>
            <table style={{ width: '100%', borderCollapse: 'collapse' }}>
              <thead>
                <tr style={{ background: '#6366f1' }}>
                  <th style={{ padding: '12px 16px', color: '#fff', fontSize: '12px', fontWeight: 900, textAlign: 'left', textTransform: 'uppercase', letterSpacing: '2px' }}>Mês</th>
                  <th style={{ padding: '12px 16px', color: '#fff', fontSize: '12px', fontWeight: 900, textAlign: 'center', textTransform: 'uppercase', letterSpacing: '2px', width: '120px' }}>Agendamentos</th>
                  <th style={{ padding: '12px 16px', color: '#fff', fontSize: '12px', fontWeight: 900, textAlign: 'left', textTransform: 'uppercase', letterSpacing: '2px' }}>Volume</th>
                </tr>
              </thead>
              <tbody>
                {metricas.porMesOrdenado.map(([mes, total], i) => {
                  const [ano, m] = mes.split('-');
                  const label = new Date(Number(ano), Number(m) - 1).toLocaleDateString('pt-BR', { month: 'long', year: 'numeric' });
                  const pct = Math.round((total / metricas.maxMes) * 100);
                  return (
                    <tr key={mes} style={{ background: i % 2 === 0 ? '#f8fafc' : '#fff' }}>
                      <td style={{ padding: '12px 16px', fontSize: '13px', fontWeight: 700, color: '#334155', textTransform: 'capitalize', border: '1px solid #e2e8f0' }}>{label}</td>
                      <td style={{ padding: '12px 16px', fontSize: '18px', fontWeight: 900, color: '#6366f1', textAlign: 'center', border: '1px solid #e2e8f0' }}>{total}</td>
                      <td style={{ padding: '12px 16px', border: '1px solid #e2e8f0' }}>
                        <div style={{ background: '#e0e7ff', borderRadius: '999px', height: '10px', overflow: 'hidden' }}>
                          <div style={{ background: '#6366f1', height: '10px', borderRadius: '999px', width: `${pct}%` }}/>
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>

          {/* Top 5 lado a lado */}
          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '32px', marginBottom: '40px' }}>
            {/* Top 5 Ambientes */}
            <div>
              <h2 style={{ fontSize: '14px', fontWeight: 900, color: '#8b5cf6', textTransform: 'uppercase', letterSpacing: '3px', marginBottom: '16px' }}>Top 5 Ambientes</h2>
              <table style={{ width: '100%', borderCollapse: 'collapse' }}>
                <thead>
                  <tr style={{ background: '#8b5cf6' }}>
                    <th style={{ padding: '10px 12px', color: '#fff', fontSize: '11px', fontWeight: 900, textAlign: 'center', width: '32px' }}>#</th>
                    <th style={{ padding: '10px 12px', color: '#fff', fontSize: '11px', fontWeight: 900, textAlign: 'left' }}>Ambiente</th>
                    <th style={{ padding: '10px 12px', color: '#fff', fontSize: '11px', fontWeight: 900, textAlign: 'center' }}>Total</th>
                  </tr>
                </thead>
                <tbody>
                  {metricas.top5Ambientes.map((item, i) => (
                    <tr key={item.nome} style={{ background: i % 2 === 0 ? '#f5f3ff' : '#fff' }}>
                      <td style={{ padding: '10px 12px', fontSize: '14px', fontWeight: 900, color: i === 0 ? '#f59e0b' : '#94a3b8', textAlign: 'center', border: '1px solid #e2e8f0' }}>{i + 1}</td>
                      <td style={{ padding: '10px 12px', fontSize: '12px', fontWeight: 700, color: '#334155', border: '1px solid #e2e8f0' }}>{item.nome}</td>
                      <td style={{ padding: '10px 12px', fontSize: '16px', fontWeight: 900, color: '#8b5cf6', textAlign: 'center', border: '1px solid #e2e8f0' }}>{item.total}x</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            {/* Top 5 Usuários */}
            <div>
              <h2 style={{ fontSize: '14px', fontWeight: 900, color: '#10b981', textTransform: 'uppercase', letterSpacing: '3px', marginBottom: '16px' }}>Top 5 Usuários</h2>
              <table style={{ width: '100%', borderCollapse: 'collapse' }}>
                <thead>
                  <tr style={{ background: '#10b981' }}>
                    <th style={{ padding: '10px 12px', color: '#fff', fontSize: '11px', fontWeight: 900, textAlign: 'center', width: '32px' }}>#</th>
                    <th style={{ padding: '10px 12px', color: '#fff', fontSize: '11px', fontWeight: 900, textAlign: 'left' }}>Usuário</th>
                    <th style={{ padding: '10px 12px', color: '#fff', fontSize: '11px', fontWeight: 900, textAlign: 'center' }}>Total</th>
                  </tr>
                </thead>
                <tbody>
                  {metricas.top5Usuarios.map((item, i) => (
                    <tr key={item.nome} style={{ background: i % 2 === 0 ? '#ecfdf5' : '#fff' }}>
                      <td style={{ padding: '10px 12px', fontSize: '14px', fontWeight: 900, color: i === 0 ? '#f59e0b' : '#94a3b8', textAlign: 'center', border: '1px solid #e2e8f0' }}>{i + 1}</td>
                      <td style={{ padding: '10px 12px', fontSize: '12px', fontWeight: 700, color: '#334155', border: '1px solid #e2e8f0' }}>{item.nome}</td>
                      <td style={{ padding: '10px 12px', fontSize: '16px', fontWeight: 900, color: '#10b981', textAlign: 'center', border: '1px solid #e2e8f0' }}>{item.total}x</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>

          {/* Rodapé */}
          <div style={{ marginTop: '40px', paddingTop: '20px', borderTop: '2px solid #f1f5f9', textAlign: 'center' }}>
            <p style={{ fontSize: '11px', fontWeight: 900, color: '#cbd5e1', textTransform: 'uppercase', letterSpacing: '4px' }}>SGE-GSU Intelligence · Documento Oficial</p>
          </div>
        </div>
        <TimbradoFooter />
      </div>

      {/* ----------------------------------------------------- */}
      {/* TELA PRINCIPAL (O QUE OS USUÁRIOS VÊM LOGO DE CARA) */}
      {/* ----------------------------------------------------- */}

      {/* CABEÇALHO E NAVEGAÇÃO */}
      <div className="bg-white border border-slate-100 rounded-[2.5rem] shadow-xl p-6 md:p-8">
        {/* Linha do título */}
        <div className="flex items-center justify-between mb-6">
          <div className="flex items-center gap-5">
            <div className="p-4 bg-gradient-to-br from-indigo-500 to-indigo-700 rounded-[1.5rem] text-white shadow-lg shadow-indigo-200">
              <Building2 size={32} />
            </div>
            <div>
              <h1 className="text-2xl md:text-3xl font-black text-slate-900 tracking-tight uppercase leading-none">
                Agendamento de Ambientes
              </h1>
              <p className="text-slate-500 font-semibold mt-1 text-sm">
                URE Guarulhos Sul · Gestão Inteligente de Salas
              </p>
            </div>
          </div>
          {userRole === 'regional_admin' && (
            <span className="hidden md:inline-flex items-center gap-1.5 px-3 py-1 bg-amber-100 text-amber-700 border border-amber-200 rounded-lg text-[9px] font-black uppercase tracking-widest shrink-0">
              <AlertTriangle size={10} />
              Sincronização não é automática
            </span>
          )}
        </div>

        {/* NAVEGADOR DE ABAS — barra única com scroll no mobile */}
        <div className="overflow-x-auto -mx-1 px-1">
          <div className="flex gap-1 p-1.5 bg-slate-100 rounded-2xl border border-slate-200 min-w-max">
            <TabButton active={activeTab === 'calendario'} onClick={() => setActiveTab('calendario')} icon={<Calendar size={15}/>} label="Calendário" />
            <TabButton active={activeTab === 'agendar'} onClick={() => setActiveTab('agendar')} icon={<Plus size={15}/>} label="Agendar" />
            <TabButton active={activeTab === 'meus'} onClick={() => setActiveTab('meus')} icon={<CalendarCheck size={15}/>} label="Meus Agendamentos" />
            <TabButton active={activeTab === 'metricas'} onClick={() => setActiveTab('metricas')} icon={<BarChart3 size={15}/>} label="Métricas" />
            {userRole === 'regional_admin' && (
              <TabButton active={activeTab === 'gerenciar'} onClick={() => setActiveTab('gerenciar')} icon={<Settings size={15}/>} label="Gerenciar" />
            )}
            {userRole === 'regional_admin' && (
              <TabButton active={activeTab === 'qrcodes'} onClick={() => setActiveTab('qrcodes')} icon={<QrCode size={15}/>} label="QR Codes" />
            )}
          </div>
        </div>
      </div>

      {/* AVISO GERAL PARA TODOS OS USUÁRIOS */}
      <div className="bg-gradient-to-r from-indigo-50 to-blue-50 border border-indigo-200 px-6 py-4 rounded-[2rem] flex items-start gap-4 shadow-sm">
        <div className="p-2 bg-indigo-100 text-indigo-600 rounded-xl shrink-0 mt-0.5">
          <Info size={18} />
        </div>
        <p className="text-sm font-semibold text-slate-700 leading-relaxed">
          <strong className="text-indigo-700 font-black">Atenção:</strong> Por favor, respeite o horário agendado. Caso precise estender o uso do ambiente, atualize sua reserva editando o agendamento antes do término do período reservado.
        </p>
      </div>

      {/* BANNERS DE ALERTA DO ADMINISTRADOR */}

      {/* BANNER 1: EVENTOS PENDENTES (A NOVIDADE AQUI!) */}
      {/* Se tiver evento amarelo (pendente), mostra o banner */}
      {userRole === 'regional_admin' && agendamentosPendentesGeral > 0 && (
        <div className="bg-amber-50 border border-amber-200 text-amber-800 px-6 py-5 rounded-[2rem] flex flex-col md:flex-row md:items-center justify-between gap-4 shadow-sm animate-in fade-in slide-in-from-top-2">
          <div className="flex items-center gap-4">
            <div className="p-3 bg-amber-100 text-amber-600 rounded-full shrink-0">
              <AlertTriangle size={24} />
            </div>
            <div>
              <h4 className="font-black uppercase tracking-tight">Ação Necessária</h4>
              <p className="text-sm font-medium mt-1">
                Você tem <strong className="text-amber-600 bg-amber-100 px-2 py-0.5 rounded-md">{agendamentosPendentesGeral} agendamento(s)</strong> pendente(s) no sistema aguardando aprovação. Navegue pelas datas do calendário para avaliá-los.
              </p>
            </div>
          </div>
          {/* Este é o botão de "Acessar Calendário" que agora dispara a janela nova! */}
          <button 
            onClick={() => setShowPendentesModal(true)} 
            className="px-6 py-3 bg-amber-500 hover:bg-amber-600 text-white text-xs font-black uppercase tracking-widest rounded-xl transition-all shadow-md shrink-0"
          >
            Analisar Pendências
          </button>
        </div>
      )}

      {/* BANNER 2: REGRA DE BACKUP 48 HORAS PRO GOOGLE SHEETS */}
      {userRole === 'regional_admin' && horasDesdeUltimaSync >= 48 && (
        <div className="bg-blue-50 border border-blue-200 text-blue-800 px-6 py-5 rounded-[2rem] flex flex-col md:flex-row md:items-center justify-between gap-4 shadow-sm animate-in fade-in slide-in-from-top-2">
          <div className="flex items-center gap-4">
            <div className="p-3 bg-blue-100 text-blue-600 rounded-full shrink-0">
              <RefreshCw size={24} className={syncing ? "animate-spin" : ""} />
            </div>
            <div>
              <h4 className="font-black uppercase tracking-tight">Atualização da Planilha Recomendada</h4>
              <p className="text-sm font-medium mt-1">
                Faz <strong className="text-blue-600 bg-blue-100 px-2 py-0.5 rounded-md">{horasDesdeUltimaSync === 999 ? 'mais de 48' : horasDesdeUltimaSync} horas</strong> que os dados não são exportados para o Google Sheets.
              </p>
            </div>
          </div>
          <button 
            onClick={handleSyncSheet} 
            disabled={syncing}
            className="px-6 py-3 bg-blue-600 hover:bg-blue-700 disabled:opacity-50 disabled:hover:bg-blue-600 text-white text-xs font-black uppercase tracking-widest rounded-xl transition-all shadow-md shrink-0 flex items-center justify-center gap-2"
          >
            {syncing ? 'Enviando...' : 'Sincronizar Agora'}
          </button>
        </div>
      )}

      {/* CONTEÚDO DA ABA 1: CALENDÁRIO */}
      {activeTab === 'calendario' && (
        <div className="bg-white p-8 rounded-[3rem] shadow-xl border border-slate-100 h-full">
          
          {/* Régua de Filtros (Setinhas e Botão de Mês/Dia) */}
          <div className="flex flex-col sm:flex-row sm:items-center justify-between mb-8 pb-6 border-b border-slate-100 gap-4">
            <div className="flex items-center gap-4">
               <button onClick={() => setSelectedDate(new Date(selectedDate.getFullYear(), selectedDate.getMonth() - (viewMode === 'mes' ? 1 : 0), selectedDate.getDate() - (viewMode === 'dia' ? 1 : 0)))} className="p-2 bg-slate-100 hover:bg-slate-200 rounded-xl transition-all"><ChevronLeft size={20}/></button>
               <h2 className="text-xl font-black text-slate-800 uppercase tracking-tight w-48 text-center">
                 {viewMode === 'dia' 
                    ? selectedDate.toLocaleDateString('pt-BR', { day: '2-digit', month: 'long', year: 'numeric' })
                    : selectedDate.toLocaleDateString('pt-BR', { month: 'long', year: 'numeric' })
                 }
               </h2>
               <button onClick={() => setSelectedDate(new Date(selectedDate.getFullYear(), selectedDate.getMonth() + (viewMode === 'mes' ? 1 : 0), selectedDate.getDate() + (viewMode === 'dia' ? 1 : 0)))} className="p-2 bg-slate-100 hover:bg-slate-200 rounded-xl transition-all"><ChevronRight size={20}/></button>
            </div>
            
            <div className="flex items-center gap-3">
               
               <div className="flex bg-slate-100 p-1 rounded-xl mr-2">
                 <button onClick={() => setViewMode('dia')} className={`px-4 py-1.5 text-xs font-black rounded-lg uppercase tracking-widest transition-all ${viewMode === 'dia' ? 'bg-white shadow text-indigo-600' : 'text-slate-500 hover:text-slate-700'}`}>Dia</button>
                 <button onClick={() => setViewMode('mes')} className={`px-4 py-1.5 text-xs font-black rounded-lg uppercase tracking-widest transition-all flex items-center gap-1 ${viewMode === 'mes' ? 'bg-white shadow text-indigo-600' : 'text-slate-500 hover:text-slate-700'}`}>
                   Mês
                 </button>
               </div>

               <button onClick={() => { setSelectedDate(new Date()); setViewMode('dia'); }} className="px-5 py-2.5 bg-indigo-50 text-indigo-600 font-black text-xs uppercase tracking-widest rounded-xl hover:bg-indigo-100 transition-all">Hoje</button>
               
               <button 
                  onClick={() => setShowPdfModal(true)}
                  className="bg-slate-900 hover:bg-black text-white px-5 py-2.5 rounded-xl font-black text-xs uppercase tracking-widest flex items-center justify-center gap-2 shadow-lg transition-all active:scale-95"
               >
                  <FileDown size={16} />
                  PDF
               </button>
            </div>
          </div>

          <div className="space-y-4 min-h-[400px]">
            {/* Ou a gente mostra a malha do mês... */}
            {viewMode === 'mes' ? (
              renderCalendarioMes()
            ) : (
              <>
                {/* Cards de ambientes em obra neste dia */}
                {obras
                  .filter(o => o.data_inicio <= selectedDateTelaStr && o.data_fim >= selectedDateTelaStr)
                  .map(o => {
                    const amb = ambientes.find(a => a.id === o.ambiente_id);
                    return (
                      <div key={o.id} className="p-5 bg-amber-50 border-2 border-amber-300 rounded-3xl flex items-center gap-5">
                        <div className="w-12 h-12 rounded-2xl bg-amber-200 text-amber-700 flex items-center justify-center shrink-0">
                          <HardHat size={22} />
                        </div>
                        <div className="flex-1">
                          <div className="flex flex-wrap items-center gap-2 mb-0.5">
                            <span className="font-black uppercase text-amber-800 text-base">{amb?.nome || 'Ambiente'}</span>
                            <span className="bg-amber-400 text-white text-[9px] font-black px-2 py-0.5 rounded-md uppercase tracking-widest">🚧 Em Obra</span>
                          </div>
                          <p className="text-xs font-bold text-amber-700">
                            Período: {o.data_inicio.split('-').reverse().join('/')} até {o.data_fim.split('-').reverse().join('/')}
                          </p>
                          {o.descricao && <p className="text-xs text-amber-600 mt-0.5 italic">{o.descricao}</p>}
                        </div>
                      </div>
                    );
                  })
                }
                {/* Agendamentos do dia */}
                {dateBookings.length === 0 && obras.filter(o => o.data_inicio <= selectedDateTelaStr && o.data_fim >= selectedDateTelaStr).length === 0 ? (
                <div className="flex flex-col items-center justify-center h-64 text-slate-400">
                  <Calendar size={48} className="mb-4 opacity-50" />
                  <p className="font-bold">Nenhum ambiente reservado para este dia.</p>
                </div>
              ) : dateBookings.length > 0 && (
                dateBookings.map(b => (
                  <div key={b.id} className={`p-6 bg-slate-50 border rounded-3xl flex flex-col md:flex-row md:items-center justify-between gap-4 transition-all ${b.status === 'reprovado' || b.status === 'cancelado' ? 'border-red-200 opacity-60' : 'border-slate-100 hover:shadow-md'}`}>
                    <div className="flex items-start gap-5">
                      <div className={`w-14 h-14 rounded-2xl flex items-center justify-center shrink-0 ${b.status === 'aprovado' ? 'bg-emerald-100 text-emerald-600' : b.status === 'reprovado' ? 'bg-red-100 text-red-600' : b.status === 'cancelado' ? 'bg-slate-200 text-slate-500' : 'bg-amber-100 text-amber-600'}`}>
                        <MapPin size={24} />
                      </div>
                      <div>
                        <div className="flex flex-wrap items-center gap-3 mb-1">
                          <h3 className={`font-black uppercase text-lg ${b.status === 'reprovado' || b.status === 'cancelado' ? 'text-slate-400 line-through' : 'text-slate-800'}`}>{b.titulo_evento}</h3>
                          {renderStatusBadge(b.status || 'pendente')}
                        </div>
                        <div className="flex flex-wrap items-center gap-4 mt-2 text-sm font-bold text-slate-500">
                          <span className="flex items-center gap-1.5"><Building2 size={14} className="text-indigo-500"/> {b.ambientes?.nome}</span>
                          <span className="flex items-center gap-1.5"><Clock size={14} className="text-indigo-500"/> {b.hora_inicio.slice(0,5)} às {b.hora_fim.slice(0,5)}</span>
                          <span className="flex items-center gap-1.5"><Users size={14} className="text-indigo-500"/> {b.quantidade_pessoas} pess.</span>
                        </div>
                        
                        {b.status === 'reprovado' && b.motivo_reprovacao && (
                          <p className="text-xs text-red-500 mt-2 font-bold bg-red-50 p-2 rounded-lg inline-block">Motivo: {b.motivo_reprovacao}</p>
                        )}
                        
                        {b.historico_edicao && (
                          <button 
                            onClick={() => setHistoricoModal(b)} 
                            className="mt-3 px-3 py-1.5 bg-indigo-50 hover:bg-indigo-100 text-indigo-600 hover:text-indigo-700 text-[10px] font-black uppercase tracking-widest flex items-center gap-1.5 rounded-lg transition-all"
                          >
                            <History size={12}/> Ver Histórico de Edição
                          </button>
                        )}
                      </div>
                    </div>
                    
                    <div className="flex flex-col items-end gap-3 shrink-0">
                      <div className="bg-white px-4 py-2 rounded-xl border border-slate-200 shadow-sm w-full md:w-auto space-y-1.5">
                        <div>
                          <p className="text-[10px] uppercase font-black text-slate-400 tracking-widest">Responsável</p>
                          <p className="text-sm font-bold text-indigo-700">{b.user_name}</p>
                        </div>
                        {b.solicitor_name && (
                          <div>
                            <p className="text-[10px] uppercase font-black text-slate-400 tracking-widest">Solicitante</p>
                            <p className="text-sm font-bold text-slate-700 flex items-center gap-1"><User size={12} className="text-slate-400"/>{b.solicitor_name}</p>
                            {userRole === 'regional_admin' && b.solicitor_whatsapp && (
                              <p className="text-xs font-bold text-emerald-600 flex items-center gap-1 mt-0.5"><Phone size={10}/>{b.solicitor_whatsapp}</p>
                            )}
                          </div>
                        )}
                      </div>

                      <div className="flex flex-wrap items-center justify-end gap-2 w-full md:w-auto">
                        {/* Cancelar: dono do agendamento ou admin podem cancelar qualquer um não cancelado/reprovado */}
                        {(currentUser?.id === b.user_id || userRole === 'regional_admin') &&
                          b.status !== 'cancelado' && b.status !== 'reprovado' && (
                          <button
                            onClick={() => cancelarMeuAgendamento(b)}
                            className="px-3 py-2 bg-red-50 text-red-600 hover:bg-red-600 hover:text-white rounded-lg text-[10px] font-black uppercase tracking-widest transition-all"
                          >
                            {currentUser?.id === b.user_id ? 'Cancelar Meu Agendamento' : 'Cancelar'}
                          </button>
                        )}

                        {userRole === 'regional_admin' && (
                          <div className="flex items-center gap-2">
                            {b.status === 'pendente' && (
                              <>
                                <button onClick={() => alterarStatus(b.id, 'aprovado')} className="p-2 bg-emerald-50 text-emerald-600 hover:bg-emerald-600 hover:text-white rounded-lg transition-all" title="Aprovar"><Check size={18}/></button>
                                <button onClick={() => alterarStatus(b.id, 'reprovado')} className="p-2 bg-red-50 text-red-600 hover:bg-red-600 hover:text-white rounded-lg transition-all" title="Reprovar"><X size={18}/></button>
                              </>
                            )}
                            <button onClick={() => abrirModalEdicao(b)} className="p-2 bg-indigo-50 text-indigo-600 hover:bg-indigo-600 hover:text-white rounded-lg transition-all" title="Editar Agendamento"><Edit3 size={18}/></button>
                          </div>
                        )}
                      </div>
                    </div>
                  </div>
                ))
              )}
            </>
            )}
          </div>
        </div>
      )}

      {/* CONTEÚDO DA ABA 2: AGENDAR (FORMULÁRIO PRINCIPAL DE PEDIR SALA) */}
      {activeTab === 'agendar' && (
        <div className="max-w-3xl mx-auto space-y-6">

          {/* FORMULÁRIO */}
          <div className="bg-white p-10 rounded-[3rem] shadow-xl border border-slate-100">
            <div className="mb-8 flex items-start justify-between gap-4">
              <div>
                <h2 className="text-2xl font-black text-slate-800 uppercase tracking-tight">Novo Agendamento</h2>
                <p className="text-sm font-bold text-slate-400 mt-1">Seu pedido passará por aprovação da administração.</p>
              </div>
              {filaAgendamentos.length > 0 && (
                <div className="shrink-0 flex items-center gap-2 bg-indigo-50 border border-indigo-200 text-indigo-700 px-4 py-2 rounded-2xl">
                  <ListPlus size={16} />
                  <span className="text-xs font-black uppercase tracking-widest">{filaAgendamentos.length} na lista</span>
                </div>
              )}
            </div>

            {errorMsg && (
              <div className="mb-6 p-4 bg-red-50 text-red-700 border border-red-200 rounded-2xl flex items-center gap-3 font-bold text-sm">
                <AlertTriangle size={20} /> {errorMsg}
              </div>
            )}
            {successMsg && (
              <div className="mb-6 p-4 bg-amber-50 text-amber-700 border border-amber-200 rounded-2xl flex items-center gap-3 font-bold text-sm">
                <Clock size={20} /> {successMsg}
              </div>
            )}

            <form onSubmit={handleAgendar} noValidate className="space-y-6">

              {/* SOLICITANTE */}
              <div className="p-5 bg-indigo-50 border border-indigo-100 rounded-3xl space-y-4">
                <div className="flex items-center gap-2">
                  <User size={15} className="text-indigo-600" />
                  <span className="text-[10px] font-black text-indigo-700 uppercase tracking-widest">Solicitante</span>
                </div>

                {/* Dropdown de solicitantes salvos */}
                <div className="relative">
                  <select
                    value={agendamentoForm.solicitor_id}
                    onChange={e => {
                      const id = e.target.value;
                      if (id === 'novo') {
                        setAgendamentoForm(f => ({ ...f, solicitor_id: 'novo', solicitor_name: '', solicitor_whatsapp: '' }));
                      } else {
                        const sol = solicitors.find(s => s.id === id);
                        setAgendamentoForm(f => ({ ...f, solicitor_id: id, solicitor_name: sol?.name || '', solicitor_whatsapp: sol?.whatsapp || '' }));
                      }
                    }}
                    className="w-full appearance-none bg-white border border-indigo-200 text-slate-800 rounded-2xl px-4 py-3 pr-10 font-bold focus:ring-2 focus:ring-indigo-500 outline-none"
                  >
                    <option value="">— Selecione um solicitante salvo —</option>
                    {solicitors.map(s => (
                      <option key={s.id} value={s.id}>{s.name}{s.whatsapp ? ` — ${s.whatsapp}` : ''}</option>
                    ))}
                    <option value="novo">+ Cadastrar novo solicitante</option>
                  </select>
                  <ChevronDown size={15} className="absolute right-4 top-1/2 -translate-y-1/2 text-slate-400 pointer-events-none" />
                </div>

                {/* Campos de novo solicitante */}
                {agendamentoForm.solicitor_id === 'novo' && (
                  <div className="space-y-3 animate-in slide-in-from-top-2 duration-200">
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                      <div className="relative">
                        <User size={13} className="absolute left-3.5 top-1/2 -translate-y-1/2 text-slate-400" />
                        <input
                          type="text"
                          value={agendamentoForm.solicitor_name}
                          onChange={e => setAgendamentoForm(f => ({ ...f, solicitor_name: e.target.value }))}
                          placeholder="Nome do solicitante *"
                          className="w-full bg-white border border-indigo-200 rounded-2xl pl-9 pr-4 py-3 font-bold text-slate-800 placeholder:text-slate-300 focus:ring-2 focus:ring-indigo-500 outline-none"
                        />
                      </div>
                      <div className="relative">
                        <Phone size={13} className="absolute left-3.5 top-1/2 -translate-y-1/2 text-slate-400" />
                        <input
                          type="tel"
                          value={agendamentoForm.solicitor_whatsapp}
                          onChange={e => {
                            const d = e.target.value.replace(/\D/g, '').slice(0, 11);
                            let fmt = d;
                            if (d.length > 2 && d.length <= 6) fmt = `(${d.slice(0,2)}) ${d.slice(2)}`;
                            else if (d.length > 6 && d.length <= 10) fmt = `(${d.slice(0,2)}) ${d.slice(2,6)}-${d.slice(6)}`;
                            else if (d.length > 10) fmt = `(${d.slice(0,2)}) ${d.slice(2,7)}-${d.slice(7)}`;
                            setAgendamentoForm(f => ({ ...f, solicitor_whatsapp: fmt }));
                          }}
                          placeholder="WhatsApp (opcional)"
                          className="w-full bg-white border border-indigo-200 rounded-2xl pl-9 pr-4 py-3 font-bold text-slate-800 placeholder:text-slate-300 focus:ring-2 focus:ring-indigo-500 outline-none"
                        />
                      </div>
                    </div>
                    <label className="flex items-center gap-2 cursor-pointer">
                      <div
                        onClick={() => setAgendamentoForm(f => ({ ...f, save_solicitor: !f.save_solicitor }))}
                        className={`w-4 h-4 rounded border-2 flex items-center justify-center transition-all shrink-0 ${agendamentoForm.save_solicitor ? 'bg-indigo-600 border-indigo-600' : 'bg-white border-slate-300'}`}
                      >
                        {agendamentoForm.save_solicitor && <Check size={10} className="text-white" />}
                      </div>
                      <span className="text-xs font-bold text-indigo-700 flex items-center gap-1.5"><Save size={11}/> Salvar para uso futuro</span>
                    </label>
                  </div>
                )}

                {/* Preview do solicitante selecionado */}
                {agendamentoForm.solicitor_id && agendamentoForm.solicitor_id !== 'novo' && (
                  <div className="flex items-center gap-3 bg-white rounded-2xl px-4 py-3 border border-indigo-200 animate-in slide-in-from-top-2 duration-200">
                    <div className="w-8 h-8 rounded-xl bg-indigo-600 flex items-center justify-center text-white font-black text-xs shrink-0">
                      {agendamentoForm.solicitor_name.charAt(0).toUpperCase()}
                    </div>
                    <div className="flex-1 min-w-0">
                      <p className="text-sm font-black text-slate-800 truncate">{agendamentoForm.solicitor_name}</p>
                      {agendamentoForm.solicitor_whatsapp && (
                        <p className="text-xs font-bold text-indigo-600 flex items-center gap-1"><Phone size={10}/> {agendamentoForm.solicitor_whatsapp}</p>
                      )}
                    </div>
                    <button type="button" onClick={() => setAgendamentoForm(f => ({ ...f, solicitor_id: '', solicitor_name: '', solicitor_whatsapp: '' }))} className="p-1 text-slate-400 hover:text-slate-600 shrink-0"><X size={14}/></button>
                  </div>
                )}
              </div>

              <div className="grid grid-cols-1 md:grid-cols-3 gap-6 p-6 bg-slate-50 border border-slate-100 rounded-3xl">
                <div>
                  <label className="block text-[10px] font-black text-slate-500 uppercase tracking-widest mb-2">Data do Evento *</label>
                  <input
                    type="date" required
                    value={agendamentoForm.data_agendamento}
                    onChange={e => setAgendamentoForm({...agendamentoForm, data_agendamento: e.target.value})}
                    className="w-full bg-white border border-slate-200 text-slate-800 rounded-2xl px-4 py-3 font-bold focus:ring-2 focus:ring-indigo-500 outline-none transition-all"
                  />
                </div>
                <div>
                  <label className="block text-[10px] font-black text-slate-500 uppercase tracking-widest mb-2">Hora de Início *</label>
                  <input
                    type="time" required
                    value={agendamentoForm.hora_inicio}
                    onChange={e => setAgendamentoForm({...agendamentoForm, hora_inicio: e.target.value})}
                    className="w-full bg-white border border-slate-200 text-slate-800 rounded-2xl px-4 py-3 font-bold focus:ring-2 focus:ring-indigo-500 outline-none transition-all"
                  />
                </div>
                <div>
                  <label className="block text-[10px] font-black text-slate-500 uppercase tracking-widest mb-2">Hora de Término *</label>
                  <input
                    type="time" required
                    value={agendamentoForm.hora_fim}
                    onChange={e => setAgendamentoForm({...agendamentoForm, hora_fim: e.target.value})}
                    className="w-full bg-white border border-slate-200 text-slate-800 rounded-2xl px-4 py-3 font-bold focus:ring-2 focus:ring-indigo-500 outline-none transition-all"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
                <div>
                  <div className="flex items-center justify-between mb-2">
                    <label className="block text-xs font-black text-slate-500 uppercase tracking-widest">Ambiente Disponível *</label>
                    {/* Badge de countdown visível quando um ambiente está reservado pelo usuário */}
                    {reservaCountdown > 0 && agendamentoForm.ambiente_id && (
                      <span className={`flex items-center gap-1.5 text-[10px] font-black px-2.5 py-1 rounded-lg uppercase tracking-widest ${reservaCountdown <= 30 ? 'bg-red-100 text-red-600 animate-pulse' : 'bg-amber-100 text-amber-700'}`}>
                        <Timer size={12} />
                        {String(Math.floor(reservaCountdown / 60)).padStart(2, '0')}:{String(reservaCountdown % 60).padStart(2, '0')} restantes
                      </span>
                    )}
                  </div>
                  <select
                    required
                    value={agendamentoForm.ambiente_id}
                    onChange={e => handleSelecionarAmbiente(e.target.value)}
                    className="w-full bg-slate-50 border border-slate-200 text-slate-800 rounded-2xl px-4 py-3 font-bold focus:ring-2 focus:ring-indigo-500 outline-none disabled:opacity-60 transition-all"
                    disabled={!agendamentoForm.data_agendamento || !agendamentoForm.hora_inicio || !agendamentoForm.hora_fim}
                  >
                    <option value="">
                      {(!agendamentoForm.data_agendamento || !agendamentoForm.hora_inicio || !agendamentoForm.hora_fim)
                        ? 'Preencha a data e hora acima primeiro'
                        : 'Selecione a sala livre'}
                    </option>
                    {ambientes.map(a => {
                      const status = obterStatusAmbiente(a.id);
                      return (
                        <option key={a.id} value={a.id} disabled={status !== 'livre'}>
                          {a.nome} (Até {a.capacidade} pess.)
                          {status === 'obra' ? ' — 🚧 EM OBRA' : status === 'ocupado' ? ' — ⚠️ OCUPADO' : status === 'reservado' ? ' — 🔒 EM AGENDAMENTO (outro usuário)' : ''}
                        </option>
                      );
                    })}
                  </select>
                  {/* Aviso de countdown com barra de progresso */}
                  {reservaCountdown > 0 && agendamentoForm.ambiente_id && (
                    <div className="mt-2 p-3 bg-amber-50 border border-amber-200 rounded-xl">
                      <p className="text-[11px] font-bold text-amber-700 flex items-center gap-1.5">
                        <Lock size={11} />
                        Ambiente reservado temporariamente para você. Finalize o agendamento antes que o tempo expire.
                      </p>
                      <div className="mt-2 h-1.5 bg-amber-100 rounded-full overflow-hidden">
                        <div
                          className={`h-full rounded-full transition-all duration-1000 ${reservaCountdown <= 30 ? 'bg-red-500' : 'bg-amber-400'}`}
                          style={{ width: `${(reservaCountdown / 120) * 100}%` }}
                        />
                      </div>
                    </div>
                  )}
                </div>
                <div>
                  <label className="block text-xs font-black text-slate-500 uppercase tracking-widest mb-2">Título do Evento *</label>
                  <input
                    type="text" required
                    value={agendamentoForm.titulo_evento}
                    onChange={e => setAgendamentoForm({...agendamentoForm, titulo_evento: e.target.value})}
                    className="w-full bg-slate-50 border border-slate-200 text-slate-800 rounded-2xl px-4 py-3 font-bold focus:ring-2 focus:ring-indigo-500 outline-none"
                    placeholder="Ex: Reunião de Planejamento"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-12 gap-6">
                <div className="md:col-span-4">
                  <label className="block text-xs font-black text-slate-500 uppercase tracking-widest mb-2">Qtd. de Pessoas *</label>
                  <input
                    type="number" min="1" required
                    value={agendamentoForm.quantidade_pessoas}
                    onChange={e => setAgendamentoForm({...agendamentoForm, quantidade_pessoas: e.target.value})}
                    className="w-full bg-slate-50 border border-slate-200 text-slate-800 rounded-2xl px-4 py-3 font-bold focus:ring-2 focus:ring-indigo-500 outline-none"
                    placeholder="Ex: 15"
                  />
                </div>
                <div className="md:col-span-8">
                  <label className="block text-xs font-black text-slate-500 uppercase tracking-widest mb-2">Observação (Opcional)</label>
                  <input
                    type="text"
                    value={agendamentoForm.observacao}
                    onChange={e => setAgendamentoForm({...agendamentoForm, observacao: e.target.value})}
                    className="w-full bg-slate-50 border border-slate-200 text-slate-800 rounded-2xl px-4 py-3 font-bold focus:ring-2 focus:ring-indigo-500 outline-none"
                    placeholder="Ex: Necessário projetor e caixa de som."
                  />
                </div>
              </div>

              {/* Botões de ação do formulário */}
              <div className="flex flex-col sm:flex-row gap-3 mt-4">
                {/* Adicionar à lista (para envio em lote) */}
                <button
                  type="button"
                  onClick={handleAdicionarAFila}
                  disabled={!agendamentoForm.ambiente_id}
                  className="flex-1 py-4 bg-indigo-50 hover:bg-indigo-100 text-indigo-700 border border-indigo-200 rounded-2xl font-black text-sm uppercase tracking-widest transition-all disabled:opacity-40 flex items-center justify-center gap-2"
                >
                  <ListPlus size={18} /> Adicionar à Lista
                </button>
                {/* Enviar formulário atual + tudo da fila */}
                <button
                  type="submit"
                  disabled={loading || (!agendamentoForm.ambiente_id && filaAgendamentos.length === 0)}
                  className="flex-1 py-4 bg-amber-500 hover:bg-amber-600 text-white rounded-2xl font-black text-sm uppercase tracking-widest shadow-xl transition-all disabled:opacity-50 flex items-center justify-center gap-2"
                >
                  {loading ? <Loader2 size={18} className="animate-spin" /> : <SendHorizontal size={18} />}
                  {loading
                    ? 'Processando...'
                    : filaAgendamentos.length > 0 && !agendamentoForm.ambiente_id
                      ? `Enviar Lista (${filaAgendamentos.length})`
                      : filaAgendamentos.length > 0
                        ? `Solicitar Todos (${filaAgendamentos.length + 1})`
                        : 'Solicitar Agendamento'}
                </button>
              </div>

              {/* Aviso exibido ao clicar em "Adicionar à Lista" */}
              {showFilaInfo && (
                <div className="mt-4 p-4 bg-blue-50 border border-blue-200 rounded-2xl flex items-start gap-3 animate-in fade-in slide-in-from-top-2 duration-300">
                  <Info size={20} className="text-blue-500 shrink-0 mt-0.5" />
                  <div>
                    <p className="text-sm font-black text-blue-800">Agendamento adicionado à lista — mas ainda não foi salvo!</p>
                    <p className="text-xs font-semibold text-blue-600 mt-1">
                      Este botão serve para quem precisa agendar mais de um ambiente de uma vez. Adicione quantos precisar e, ao terminar, preencha o último e clique em <strong>"Solicitar Todos"</strong> — todos serão enviados juntos.
                    </p>
                  </div>
                  <button onClick={() => setShowFilaInfo(false)} className="text-blue-400 hover:text-blue-600 shrink-0 transition-colors">
                    <X size={16} />
                  </button>
                </div>
              )}
            </form>

            {/* Mini Calendário do dia */}
            {agendamentoForm.data_agendamento && (
              <div className="mt-10 p-6 bg-slate-50 border border-slate-200 rounded-[2rem] animate-in slide-in-from-bottom-2">
                <h3 className="text-xs font-black text-slate-700 uppercase tracking-widest mb-4 flex items-center gap-2">
                  <Calendar size={18} className="text-indigo-500"/>
                  Agendamentos da Regional no dia {agendamentoForm.data_agendamento.split('-').reverse().join('/')}
                </h3>
                {agendamentosDoDiaSelecionado.length > 0 ? (
                  <div className="space-y-3">
                    {agendamentosDoDiaSelecionado.map(ag => (
                      <div key={ag.id} className="flex items-center justify-between bg-white p-4 rounded-2xl border border-slate-100 shadow-sm text-sm font-bold text-slate-600">
                        <div className="flex flex-col sm:flex-row sm:items-center gap-2 sm:gap-4">
                          <div className="flex items-center gap-2 text-amber-600 bg-amber-50 px-3 py-1 rounded-lg">
                            <Clock size={14} />
                            <span>{ag.hora_inicio.slice(0,5)} às {ag.hora_fim.slice(0,5)}</span>
                          </div>
                          <div className="flex items-center gap-2">
                            <Building2 size={16} className="text-indigo-400" />
                            <span className="uppercase text-indigo-700">{ag.ambientes?.nome}</span>
                          </div>
                        </div>
                        <span className="text-slate-400 truncate max-w-[150px] sm:max-w-[200px] text-xs uppercase hidden sm:block">
                          {ag.titulo_evento}
                        </span>
                      </div>
                    ))}
                  </div>
                ) : (
                  <div className="text-center py-6 text-slate-400">
                    <CheckCircle2 size={32} className="mx-auto mb-2 opacity-50 text-emerald-500" />
                    <p className="text-sm font-bold">Nenhum ambiente reservado para esta data ainda.</p>
                    <p className="text-xs mt-1">Todas as salas estão livres.</p>
                  </div>
                )}
              </div>
            )}
          </div>

          {/* FILA DE AGENDAMENTOS PARA ENVIO EM LOTE */}
          {filaAgendamentos.length > 0 && (
            <div className="bg-white p-8 rounded-[3rem] shadow-xl border border-indigo-100 animate-in slide-in-from-bottom-4 duration-300">
              <div className="flex items-center gap-3 mb-6 pb-4 border-b border-slate-100">
                <div className="p-3 bg-indigo-100 text-indigo-600 rounded-2xl">
                  <ListPlus size={22} />
                </div>
                <div>
                  <h3 className="text-lg font-black text-slate-800 uppercase tracking-tight">Lista de Agendamentos</h3>
                  <p className="text-xs font-bold text-slate-400 mt-0.5">
                    {filaAgendamentos.length} agendamento(s) acumulado(s) — serão enviados juntos ao clicar em <span className="text-amber-600">"Solicitar"</span>
                  </p>
                </div>
              </div>

              <div className="space-y-3">
                {filaAgendamentos.map((ag, idx) => (
                  <div key={idx} className="flex items-center justify-between p-4 bg-indigo-50 border border-indigo-100 rounded-2xl gap-4">
                    <div className="flex items-center gap-4 min-w-0">
                      <span className="w-7 h-7 rounded-full bg-indigo-200 text-indigo-700 text-xs font-black flex items-center justify-center shrink-0">{idx + 1}</span>
                      <div className="min-w-0">
                        <p className="font-black text-slate-800 uppercase text-sm truncate">{ag.titulo_evento}</p>
                        <div className="flex flex-wrap items-center gap-3 mt-1 text-xs font-bold text-slate-500">
                          <span className="flex items-center gap-1"><Calendar size={11} className="text-indigo-400"/> {ag.data_agendamento.split('-').reverse().join('/')}</span>
                          <span className="flex items-center gap-1"><Clock size={11} className="text-indigo-400"/> {ag.hora_inicio.slice(0,5)} às {ag.hora_fim.slice(0,5)}</span>
                          <span className="flex items-center gap-1"><Building2 size={11} className="text-indigo-400"/> {ag.ambienteNome}</span>
                          <span className="flex items-center gap-1"><Users size={11} className="text-indigo-400"/> {ag.quantidade_pessoas} pess.</span>
                        </div>
                      </div>
                    </div>
                    <button
                      onClick={() => setFilaAgendamentos(prev => prev.filter((_, i) => i !== idx))}
                      className="p-2 text-slate-400 hover:text-red-500 hover:bg-red-50 rounded-xl transition-all shrink-0"
                      title="Remover da lista"
                    >
                      <Trash2 size={16} />
                    </button>
                  </div>
                ))}
              </div>

              <p className="text-center text-[11px] font-bold text-slate-400 mt-4 uppercase tracking-widest">
                Preencha mais um agendamento acima e clique em "Solicitar Todos" para enviar tudo junto
              </p>
            </div>
          )}

        </div>
      )}

      {/* CONTEÚDO DA ABA 3: MEUS AGENDAMENTOS */}
      {activeTab === 'meus' && (
        <div className="bg-white p-8 rounded-[3rem] shadow-xl border border-slate-100">
          <div className="flex items-center justify-between mb-8 pb-6 border-b border-slate-100">
            <div>
              <h2 className="text-2xl font-black text-slate-800 uppercase tracking-tight">Meus Agendamentos</h2>
              <p className="text-sm font-bold text-slate-400 mt-1">{meusAgendamentos.length} reserva(s) no total</p>
            </div>
          </div>

          {meusAgendamentos.length === 0 ? (
            <div className="flex flex-col items-center justify-center h-64 text-slate-400">
              <CalendarCheck size={48} className="mb-4 opacity-50" />
              <p className="font-bold text-lg text-slate-500">Você ainda não fez nenhum agendamento.</p>
              <p className="text-sm mt-1">Clique em "Agendar" para reservar um ambiente.</p>
              <button
                onClick={() => setActiveTab('agendar')}
                className="mt-6 px-6 py-3 bg-indigo-600 text-white rounded-2xl font-black text-xs uppercase tracking-widest hover:bg-indigo-700 transition-all shadow-lg"
              >
                Fazer Agendamento
              </button>
            </div>
          ) : (
            <div className="space-y-4">
              {meusAgendamentos.map(b => (
                <div key={b.id} className={`p-6 border rounded-3xl flex flex-col md:flex-row md:items-center justify-between gap-4 transition-all ${b.status === 'reprovado' || b.status === 'cancelado' ? 'bg-slate-50 border-slate-200 opacity-70' : 'bg-slate-50/50 border-slate-200 hover:shadow-md hover:border-indigo-200'}`}>
                  <div className="flex items-start gap-5">
                    <div className={`w-14 h-14 rounded-2xl flex items-center justify-center shrink-0 ${b.status === 'aprovado' ? 'bg-emerald-100 text-emerald-600' : b.status === 'reprovado' ? 'bg-red-100 text-red-600' : b.status === 'cancelado' ? 'bg-slate-200 text-slate-500' : 'bg-amber-100 text-amber-600'}`}>
                      <MapPin size={24} />
                    </div>
                    <div>
                      <div className="flex flex-wrap items-center gap-3 mb-1">
                        <h3 className={`font-black uppercase text-lg ${b.status === 'reprovado' || b.status === 'cancelado' ? 'text-slate-400 line-through' : 'text-slate-800'}`}>{b.titulo_evento}</h3>
                        {renderStatusBadge(b.status || 'pendente')}
                      </div>
                      <div className="flex flex-wrap items-center gap-4 mt-2 text-sm font-bold text-slate-500">
                        <span className="flex items-center gap-1.5"><Calendar size={14} className="text-indigo-500"/> {b.data_agendamento.split('-').reverse().join('/')}</span>
                        <span className="flex items-center gap-1.5"><Building2 size={14} className="text-indigo-500"/> {b.ambientes?.nome}</span>
                        <span className="flex items-center gap-1.5"><Clock size={14} className="text-indigo-500"/> {b.hora_inicio.slice(0,5)} às {b.hora_fim.slice(0,5)}</span>
                        <span className="flex items-center gap-1.5"><Users size={14} className="text-indigo-500"/> {b.quantidade_pessoas} pess.</span>
                      </div>
                      {b.status === 'reprovado' && b.motivo_reprovacao && (
                        <p className="text-xs text-red-500 mt-2 font-bold bg-red-50 p-2 rounded-lg inline-block">Motivo: {b.motivo_reprovacao}</p>
                      )}
                    </div>
                  </div>

                  <div className="flex items-center gap-2 shrink-0 border-t md:border-t-0 md:border-l border-slate-200 pt-3 md:pt-0 md:pl-4">
                    {/* Admin pode editar qualquer status; usuário comum só edita quando pendente */}
                    {(b.status === 'pendente' || userRole === 'regional_admin') &&
                      b.status !== 'cancelado' && b.status !== 'reprovado' && (
                      <button
                        onClick={() => abrirModalEdicao(b)}
                        className="px-4 py-2 bg-indigo-50 text-indigo-600 hover:bg-indigo-600 hover:text-white rounded-xl text-[10px] font-black uppercase tracking-widest transition-all flex items-center gap-1.5"
                      >
                        <Edit3 size={14}/> Editar
                      </button>
                    )}
                    {b.status !== 'cancelado' && b.status !== 'reprovado' && (
                      <button
                        onClick={() => cancelarMeuAgendamento(b)}
                        className="px-4 py-2 bg-red-50 text-red-600 hover:bg-red-600 hover:text-white rounded-xl text-[10px] font-black uppercase tracking-widest transition-all"
                      >
                        Cancelar
                      </button>
                    )}
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* CONTEÚDO DA ABA: MÉTRICAS */}
      {activeTab === 'metricas' && (
        <div className="space-y-6 animate-in fade-in duration-300">

          {/* Barra de ações */}
          <div className="flex justify-end">
            <button
              onClick={handleExportMetricsPDF}
              disabled={exportingMetrics}
              className="bg-slate-900 hover:bg-black disabled:opacity-50 text-white px-5 py-2.5 rounded-xl font-black text-xs uppercase tracking-widest flex items-center gap-2 shadow-lg transition-all active:scale-95"
            >
              {exportingMetrics ? <Loader2 size={15} className="animate-spin"/> : <FileDown size={15}/>}
              {exportingMetrics ? 'Gerando...' : 'Exportar PDF'}
            </button>
          </div>

          {/* KPIs rápidos */}
          <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
            {[
              { label: 'Total de Agendamentos', value: metricas.totalValidos, icon: <Calendar size={20}/>, color: 'indigo' },
              { label: 'Este Mês', value: metricas.porMesOrdenado.at(-1)?.[1] ?? 0, icon: <TrendingUp size={20}/>, color: 'emerald' },
              { label: 'Ambientes Ativos', value: ambientes.length, icon: <Building2 size={20}/>, color: 'violet' },
              { label: 'Pendentes', value: agendamentosPendentesLista.length, icon: <AlertTriangle size={20}/>, color: 'amber' },
            ].map(({ label, value, icon, color }) => (
              <div key={label} className="bg-white border border-slate-100 rounded-[2rem] p-6 shadow-sm flex items-center gap-4">
                <div className={`p-3 rounded-2xl bg-${color}-100 text-${color}-600 shrink-0`}>{icon}</div>
                <div>
                  <p className="text-[11px] font-black uppercase tracking-widest text-slate-400">{label}</p>
                  <p className="text-3xl font-black text-slate-800 leading-none mt-1">{value}</p>
                </div>
              </div>
            ))}
          </div>

          {/* Agendamentos por mês — gráfico de linha */}
          <div className="bg-white border border-slate-100 rounded-[2rem] p-8 shadow-sm">
            <div className="flex items-center justify-between mb-6">
              <h2 className="text-base font-black uppercase tracking-tight text-slate-800 flex items-center gap-2">
                <TrendingUp size={18} className="text-indigo-500"/> Evolução Mensal de Agendamentos
              </h2>
              {metricas.porMesOrdenado.length > 0 && (
                <span className="text-[11px] font-black text-slate-400 uppercase tracking-widest">Últimos {metricas.porMesOrdenado.length} meses</span>
              )}
            </div>
            {metricas.porMesOrdenado.length === 0 ? (
              <div className="flex flex-col items-center justify-center h-40 text-slate-400">
                <BarChart3 size={32} className="mb-2 opacity-40"/>
                <p className="text-sm font-semibold">Nenhum dado disponível.</p>
              </div>
            ) : (
              <ResponsiveContainer width="100%" height={220}>
                <AreaChart data={metricas.porMesOrdenado.map(([mes, total]) => {
                  const [ano, m] = mes.split('-');
                  return {
                    mes: new Date(Number(ano), Number(m) - 1).toLocaleDateString('pt-BR', { month: 'short', year: '2-digit' }),
                    total,
                  };
                })} margin={{ top: 10, right: 10, left: -20, bottom: 0 }}>
                  <defs>
                    <linearGradient id="gradIndigo" x1="0" y1="0" x2="0" y2="1">
                      <stop offset="5%" stopColor="#6366f1" stopOpacity={0.2}/>
                      <stop offset="95%" stopColor="#6366f1" stopOpacity={0}/>
                    </linearGradient>
                  </defs>
                  <CartesianGrid strokeDasharray="3 3" stroke="#f1f5f9" vertical={false}/>
                  <XAxis dataKey="mes" tick={{ fontSize: 11, fontWeight: 700, fill: '#94a3b8' }} axisLine={false} tickLine={false}/>
                  <YAxis allowDecimals={false} tick={{ fontSize: 11, fontWeight: 700, fill: '#94a3b8' }} axisLine={false} tickLine={false}/>
                  <Tooltip
                    contentStyle={{ borderRadius: '1rem', border: 'none', boxShadow: '0 4px 24px rgba(99,102,241,0.12)', fontSize: 12, fontWeight: 700 }}
                    labelStyle={{ color: '#6366f1', fontWeight: 900, textTransform: 'capitalize' }}
                    formatter={(v: any) => [`${v} agendamentos`, '']}
                  />
                  <Area type="monotone" dataKey="total" stroke="#6366f1" strokeWidth={3} fill="url(#gradIndigo)" dot={{ r: 5, fill: '#6366f1', strokeWidth: 2, stroke: '#fff' }} activeDot={{ r: 7 }}/>
                </AreaChart>
              </ResponsiveContainer>
            )}
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-6">

            {/* Top 5 ambientes */}
            <div className="bg-white border border-slate-100 rounded-[2rem] p-8 shadow-sm">
              <h2 className="text-base font-black uppercase tracking-tight text-slate-800 mb-6 flex items-center gap-2">
                <Building2 size={18} className="text-violet-500"/> Top 5 Ambientes
              </h2>
              {metricas.top5Ambientes.length === 0 ? (
                <p className="text-sm text-slate-400 font-semibold">Nenhum dado disponível.</p>
              ) : (
                <div className="space-y-4">
                  {metricas.top5Ambientes.map((item, i) => {
                    const pct = Math.round((item.total / metricas.maxAmbiente) * 100);
                    return (
                      <div key={item.nome}>
                        <div className="flex justify-between items-center mb-1">
                          <span className="flex items-center gap-2 text-xs font-black text-slate-700">
                            <span className={`w-5 h-5 rounded-full flex items-center justify-center text-[10px] font-black ${i === 0 ? 'bg-amber-400 text-white' : 'bg-slate-200 text-slate-600'}`}>{i + 1}</span>
                            {item.nome}
                          </span>
                          <span className="text-xs font-black text-violet-600">{item.total}x</span>
                        </div>
                        <div className="bg-slate-100 rounded-full h-2 overflow-hidden">
                          <div className="h-2 rounded-full bg-violet-400 transition-all duration-500" style={{ width: `${pct}%` }}/>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>

            {/* Top 5 usuários */}
            <div className="bg-white border border-slate-100 rounded-[2rem] p-8 shadow-sm">
              <h2 className="text-base font-black uppercase tracking-tight text-slate-800 mb-6 flex items-center gap-2">
                <Award size={18} className="text-emerald-500"/> Top 5 Usuários
              </h2>
              {metricas.top5Usuarios.length === 0 ? (
                <p className="text-sm text-slate-400 font-semibold">Nenhum dado disponível.</p>
              ) : (
                <div className="space-y-4">
                  {metricas.top5Usuarios.map((item, i) => {
                    const pct = Math.round((item.total / metricas.maxUsuario) * 100);
                    return (
                      <div key={item.nome}>
                        <div className="flex justify-between items-center mb-1">
                          <span className="flex items-center gap-2 text-xs font-black text-slate-700">
                            <span className={`w-5 h-5 rounded-full flex items-center justify-center text-[10px] font-black ${i === 0 ? 'bg-amber-400 text-white' : 'bg-slate-200 text-slate-600'}`}>{i + 1}</span>
                            {item.nome}
                          </span>
                          <span className="text-xs font-black text-emerald-600">{item.total}x</span>
                        </div>
                        <div className="bg-slate-100 rounded-full h-2 overflow-hidden">
                          <div className="h-2 rounded-full bg-emerald-400 transition-all duration-500" style={{ width: `${pct}%` }}/>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>

          </div>
        </div>
      )}

      {/* CONTEÚDO DA ABA 4: GERENCIAR AMBIENTES (SÓ PARA ADMIN) */}
      {activeTab === 'gerenciar' && userRole === 'regional_admin' && (
        <>
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-8">
          <div className="bg-white p-8 rounded-[3rem] shadow-xl border border-slate-100 relative">
            <h2 className="text-xl font-black text-slate-800 uppercase tracking-tight mb-6">Cadastrar Novo Ambiente</h2>
            <form onSubmit={handleCriarAmbiente} className="space-y-6">
              <div>
                <label className="block text-xs font-black text-slate-500 uppercase tracking-widest mb-2">Nome do Ambiente *</label>
                <input 
                  type="text" required
                  value={nomeAmbiente} onChange={e => setNomeAmbiente(e.target.value)}
                  className="w-full bg-slate-50 border border-slate-200 rounded-2xl px-4 py-3 font-bold focus:ring-2 focus:ring-indigo-500 outline-none"
                  placeholder="Ex: Auditório Principal"
                />
              </div>
              <div>
                <label className="block text-xs font-black text-slate-500 uppercase tracking-widest mb-2">Capacidade Máxima *</label>
                <input 
                  type="number" required min="1"
                  value={capacidadeAmbiente} onChange={e => setCapacidadeAmbiente(e.target.value)}
                  className="w-full bg-slate-50 border border-slate-200 rounded-2xl px-4 py-3 font-bold focus:ring-2 focus:ring-indigo-500 outline-none"
                  placeholder="Ex: 50"
                />
              </div>
              <button type="submit" disabled={loading} className="w-full py-3 bg-slate-900 hover:bg-black text-white rounded-xl font-black text-xs uppercase tracking-widest transition-all">
                Cadastrar Ambiente
              </button>
            </form>
          </div>
          
          <div className="bg-white p-8 rounded-[3rem] shadow-xl border border-slate-100 flex flex-col">
            <div className="flex items-center justify-between mb-6">
               <h2 className="text-xl font-black text-slate-800 uppercase tracking-tight">Ambientes Ativos</h2>
               
               {/* Botão de força-bruta pra enviar os dados pra planilha fora da janela de 48h */}
               <button 
                 onClick={handleSyncSheet}
                 disabled={syncing}
                 className="p-2 bg-emerald-50 text-emerald-600 hover:bg-emerald-100 hover:text-emerald-700 rounded-xl transition-all shadow-sm flex items-center gap-2 font-bold text-xs uppercase tracking-widest disabled:opacity-50"
                 title="Força a sincronização de todos os agendamentos para a Planilha do Google"
               >
                 {syncing ? <Loader2 className="animate-spin" size={16} /> : <RefreshCw size={16} />} 
                 {syncing ? 'Enviando...' : 'Sincronizar Planilha'}
               </button>
            </div>
            
            <div className="space-y-3 overflow-y-auto max-h-[300px] pr-2 custom-scrollbar">
              {/* Lista todas as salas que existem no banco */}
              {ambientes.map(a => (
                <div key={a.id} className="flex items-center justify-between p-4 bg-slate-50 rounded-2xl border border-slate-100 transition-all hover:border-slate-300">
                  <div>
                    <p className="font-black text-slate-800 uppercase">{a.nome}</p>
                    <p className="text-xs font-bold text-slate-400">Capacidade: {a.capacidade} pessoas</p>
                  </div>
                  <button onClick={() => handleDeletarAmbiente(a.id)} className="p-2 text-red-400 hover:bg-red-50 hover:text-red-600 rounded-lg transition-colors" title="Remover Ambiente">
                    <Trash2 size={20} />
                  </button>
                </div>
              ))}
            </div>
          </div>
        </div>

        {/* OBRAS / REFORMAS */}
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-8 mt-2">
          {/* Formulário de cadastro de obra */}
          <div className="bg-white p-8 rounded-[3rem] shadow-xl border border-slate-100">
            <div className="flex items-center gap-3 mb-6">
              <HardHat size={22} className="text-amber-500" />
              <h2 className="text-xl font-black text-slate-800 uppercase tracking-tight">Período de Reforma</h2>
            </div>
            <p className="text-xs font-bold text-slate-500 mb-6">O ambiente ficará bloqueado para agendamentos durante o período informado e exibirá o aviso <span className="text-amber-600">🚧 Em Obra</span> no calendário.</p>
            <form onSubmit={handleCadastrarObra} className="space-y-5">
              <div>
                <label className="block text-xs font-black text-slate-500 uppercase tracking-widest mb-2">Ambiente *</label>
                <select
                  required
                  value={obraAmbienteId}
                  onChange={e => setObraAmbienteId(e.target.value)}
                  className="w-full bg-slate-50 border border-slate-200 rounded-2xl px-4 py-3 font-bold focus:ring-2 focus:ring-amber-400 outline-none"
                >
                  <option value="">Selecione o ambiente</option>
                  {ambientes.map(a => <option key={a.id} value={a.id}>{a.nome}</option>)}
                </select>
              </div>
              <div className="grid grid-cols-2 gap-4">
                <div>
                  <label className="block text-xs font-black text-slate-500 uppercase tracking-widest mb-2">Início *</label>
                  <input
                    type="date" required
                    value={obraDataInicio}
                    onChange={e => setObraDataInicio(e.target.value)}
                    className="w-full bg-slate-50 border border-slate-200 rounded-2xl px-4 py-3 font-bold focus:ring-2 focus:ring-amber-400 outline-none"
                  />
                </div>
                <div>
                  <label className="block text-xs font-black text-slate-500 uppercase tracking-widest mb-2">Término *</label>
                  <input
                    type="date" required
                    value={obraDataFim}
                    onChange={e => setObraDataFim(e.target.value)}
                    className="w-full bg-slate-50 border border-slate-200 rounded-2xl px-4 py-3 font-bold focus:ring-2 focus:ring-amber-400 outline-none"
                  />
                </div>
              </div>
              <div>
                <label className="block text-xs font-black text-slate-500 uppercase tracking-widest mb-2">Descrição (opcional)</label>
                <input
                  type="text"
                  value={obraDescricao}
                  onChange={e => setObraDescricao(e.target.value)}
                  className="w-full bg-slate-50 border border-slate-200 rounded-2xl px-4 py-3 font-bold focus:ring-2 focus:ring-amber-400 outline-none"
                  placeholder="Ex: Reforma elétrica, pintura..."
                />
              </div>
              <button type="submit" className="w-full py-3 bg-amber-500 hover:bg-amber-600 text-white rounded-xl font-black text-xs uppercase tracking-widest transition-all">
                Registrar Período de Obra
              </button>
            </form>
          </div>

          {/* Lista de obras ativas/futuras */}
          <div className="bg-white p-8 rounded-[3rem] shadow-xl border border-slate-100 flex flex-col">
            <div className="flex items-center gap-3 mb-6">
              <HardHat size={22} className="text-amber-500" />
              <h2 className="text-xl font-black text-slate-800 uppercase tracking-tight">Obras Registradas</h2>
            </div>
            <div className="space-y-3 overflow-y-auto max-h-[400px] pr-2 custom-scrollbar">
              {obras.length === 0 ? (
                <p className="text-sm font-bold text-slate-400 text-center py-6">Nenhum período de obra registrado.</p>
              ) : (
                obras.map(o => {
                  const amb = ambientes.find(a => a.id === o.ambiente_id);
                  const hoje = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Sao_Paulo' }).format(new Date());
                  const ativa = o.data_inicio <= hoje && o.data_fim >= hoje;
                  const futura = o.data_inicio > hoje;
                  return (
                    <div key={o.id} className={`p-4 rounded-2xl border flex items-start justify-between gap-3 ${ativa ? 'bg-amber-50 border-amber-300' : futura ? 'bg-blue-50 border-blue-200' : 'bg-slate-50 border-slate-200 opacity-60'}`}>
                      <div className="flex-1">
                        <div className="flex items-center gap-2 mb-1">
                          <p className="font-black text-slate-800 uppercase text-sm">{amb?.nome || '—'}</p>
                          {ativa && <span className="bg-amber-400 text-white text-[8px] font-black px-1.5 py-0.5 rounded uppercase">Ativa</span>}
                          {futura && <span className="bg-blue-400 text-white text-[8px] font-black px-1.5 py-0.5 rounded uppercase">Futura</span>}
                          {!ativa && !futura && <span className="bg-slate-400 text-white text-[8px] font-black px-1.5 py-0.5 rounded uppercase">Encerrada</span>}
                        </div>
                        <p className="text-xs font-bold text-slate-600">{o.data_inicio.split('-').reverse().join('/')} → {o.data_fim.split('-').reverse().join('/')}</p>
                        {o.descricao && <p className="text-xs text-slate-500 mt-0.5 italic">{o.descricao}</p>}
                      </div>
                      <button onClick={() => handleDeletarObra(o.id)} className="p-2 text-red-400 hover:bg-red-50 hover:text-red-600 rounded-lg transition-colors shrink-0" title="Remover">
                        <Trash2 size={16} />
                      </button>
                    </div>
                  );
                })
              )}
            </div>
          </div>
        </div>
        </>
      )}

      {/* CONTEÚDO DA ABA: QR CODES (SÓ PARA ADMIN) */}
      {activeTab === 'qrcodes' && userRole === 'regional_admin' && (
        <QRCodesTab ambientes={ambientes} />
      )}

    </div>
  );
}

function QRCodesTab({ ambientes }: { ambientes: Ambiente[] }) {
  const [copiedId, setCopiedId] = React.useState<string | null>(null);
  const [baseUrl, setBaseUrl] = React.useState(() => origemPublicaApp());
  const canvasRefs = React.useRef<Record<string, HTMLCanvasElement | null>>({});

  function getAgendaUrl(id: string) {
    return `${baseUrl}?agenda=${id}`;
  }

  function copyUrl(id: string) {
    navigator.clipboard.writeText(getAgendaUrl(id));
    setCopiedId(id);
    setTimeout(() => setCopiedId(null), 2000);
  }

  function printQR(ambiente: Ambiente) {
    const canvas = canvasRefs.current[ambiente.id];
    if (!canvas) return;
    const qrDataUrl = canvas.toDataURL('image/png');
    const url = getAgendaUrl(ambiente.id);
    const html = `<!DOCTYPE html>
<html lang="pt-BR">
<head>
  <meta charset="UTF-8"/>
  <title>QR Code — ${ambiente.nome}</title>
  <style>
    * { margin: 0; padding: 0; box-sizing: border-box; }
    body { font-family: Arial, sans-serif; background: #fff; display: flex; align-items: center; justify-content: center; min-height: 100vh; }
    .page { width: 794px; min-height: 1123px; padding: 60px 80px; display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 32px; border: 2px solid #e2e8f0; }
    .badge { background: #4f46e5; color: white; font-size: 11px; font-weight: 900; letter-spacing: 0.15em; text-transform: uppercase; padding: 6px 18px; border-radius: 999px; }
    h1 { font-size: 42px; font-weight: 900; color: #0f172a; text-transform: uppercase; letter-spacing: -0.02em; text-align: center; line-height: 1.1; }
    .capacity { font-size: 16px; color: #64748b; font-weight: 700; }
    .qr-wrap { padding: 24px; border: 2px solid #e2e8f0; border-radius: 24px; background: #fff; box-shadow: 0 8px 32px rgba(0,0,0,0.08); }
    .qr-wrap img { display: block; width: 280px; height: 280px; }
    .instructions { text-align: center; }
    .instructions p { font-size: 18px; font-weight: 700; color: #334155; line-height: 1.5; }
    .instructions small { font-size: 13px; color: #94a3b8; font-weight: 600; display: block; margin-top: 4px; word-break: break-all; }
    .footer { font-size: 11px; color: #cbd5e1; font-weight: 700; letter-spacing: 0.1em; text-transform: uppercase; margin-top: 16px; }
    @media print { .page { border: none; } }
  </style>
</head>
<body>
  <div class="page">
    <span class="badge">SGE-GSU · Reservas de Ambiente</span>
    <h1>${ambiente.nome}</h1>
    <p class="capacity">Capacidade: ${ambiente.capacidade} pessoas</p>
    <div class="qr-wrap">
      <img src="${qrDataUrl}" alt="QR Code"/>
    </div>
    <div class="instructions">
      <p>Escaneie o QR Code para consultar<br/>a agenda de reservas deste ambiente</p>
      <small>${url}</small>
    </div>
    <p class="footer">SGE-GSU Intelligence II</p>
  </div>
  <script>window.onload = () => { window.print(); }<\/script>
</body>
</html>`;
    const blob = new Blob([html], { type: 'text/html' });
    const blobUrl = URL.createObjectURL(blob);
    const win = window.open(blobUrl, '_blank', 'width=794,height=1123');
    if (win) win.addEventListener('unload', () => URL.revokeObjectURL(blobUrl));
  }

  return (
    <div className="space-y-6">
      <div className="bg-white p-6 rounded-[2.5rem] shadow-xl border border-slate-100">
        <h2 className="text-xl font-black text-slate-800 uppercase tracking-tight mb-1">QR Codes dos Ambientes</h2>
        <p className="text-sm text-slate-500 font-semibold mb-5">
          Imprima e afixe na porta de cada ambiente para consulta pública da agenda.
        </p>
        <div className="mb-4">
          <label className="block text-xs font-black text-slate-500 uppercase tracking-widest mb-1.5">URL Base do Sistema</label>
          <input
            type="url"
            value={baseUrl}
            onChange={e => setBaseUrl(e.target.value)}
            className="w-full bg-slate-50 border border-slate-200 rounded-xl px-4 py-2.5 font-mono text-sm font-bold focus:ring-2 focus:ring-indigo-500 outline-none"
            placeholder="https://seu-sistema.com"
          />
          <p className="text-xs text-slate-400 font-semibold mt-1">Ajuste para a URL de produção se necessário.</p>
        </div>
      </div>

      {ambientes.length === 0 ? (
        <div className="text-center py-12 text-slate-400 font-bold">Nenhum ambiente cadastrado.</div>
      ) : (
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-6">
          {ambientes.map(a => (
            <div key={a.id} className="bg-white rounded-[2rem] border border-slate-100 shadow-xl p-6 flex flex-col items-center gap-4">
              <div className="text-center">
                <p className="font-black text-slate-800 uppercase tracking-tight text-base leading-tight">{a.nome}</p>
                <p className="text-xs text-slate-400 font-bold mt-0.5">{a.capacidade} pessoas</p>
              </div>

              <div className="p-3 bg-white border border-slate-100 rounded-2xl shadow-sm">
                <QRCodeCanvas
                  ref={(el: HTMLCanvasElement | null) => { canvasRefs.current[a.id] = el; }}
                  value={getAgendaUrl(a.id)}
                  size={160}
                  level="M"
                  marginSize={0}
                />
              </div>

              <p className="text-[10px] text-slate-400 font-mono text-center break-all leading-snug">
                {getAgendaUrl(a.id)}
              </p>

              <div className="flex gap-2 w-full">
                <button
                  onClick={() => copyUrl(a.id)}
                  className="flex-1 flex items-center justify-center gap-1.5 py-2 bg-slate-100 hover:bg-slate-200 text-slate-600 rounded-xl text-xs font-black uppercase tracking-widest transition-all"
                >
                  {copiedId === a.id ? <><CheckCheck size={14} className="text-green-600"/> Copiado</> : <><Copy size={14}/> Copiar URL</>}
                </button>
                <button
                  onClick={() => printQR(a)}
                  className="flex-1 flex items-center justify-center gap-1.5 py-2 bg-indigo-600 hover:bg-indigo-700 text-white rounded-xl text-xs font-black uppercase tracking-widest transition-all"
                >
                  <Printer size={14}/> Imprimir
                </button>
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

// Botão visual padronizado para as três abinhas de cima
function TabButton({ active, onClick, icon, label }: any) {
  return (
    <button onClick={onClick} className={`px-6 py-3 flex items-center gap-2 rounded-[1.2rem] text-xs font-black uppercase tracking-widest transition-all ${active ? 'bg-white text-indigo-600 shadow-xl shadow-indigo-100' : 'text-slate-400 hover:text-slate-600'}`}>
      {icon} {label}
    </button>
  );
}