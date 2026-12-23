import { App as CapApp } from '@capacitor/app';
import React, { useState, useEffect, useRef } from 'react';
//import { useNavigate } from 'react-router-dom';
import { supabase } from './lib/supabase';
import { resolveViewRole, isReadOnlyRole } from './lib/roles';
import { selectEmLotes } from './lib/consultaEmLotes';
import {
  LayoutDashboard, Waves, ShieldCheck, ArrowRightLeft,
  Building2, UserCog, LogOut, Menu,
  BookOpen, Calendar, Car, Building,
  AlertTriangle, Scan, ShoppingBag, Trophy, Package,
  Star, ArrowUpCircle, HardHat, TreeDeciduous, Ticket,
  School, Map, ShieldAlert, ChevronLeft, Flame, ChevronDown,
  Bell, MessageSquare, CheckCircle, ClipboardList,
  Wrench, Search, CalendarCheck, BarChart2, Megaphone, DoorOpen, ClipboardCheck, Target,
  CalendarDays, FileSignature, Bot, HelpCircle, Stamp, Phone, Landmark, Award, UserCheck, CalendarRange, Recycle, Armchair, Mail, Video, Palette
} from 'lucide-react';
import { AgendaUnificadaModal } from './components/AgendaUnificadaModal';
import { useTemaSazonal, NeveNatal, LuzesNatal } from './components/TemaSazonal';
import { TemaSistema } from './pages/TemaSistema';
import { AlertaEscolaModal } from './components/AlertaEscolaModal';
import { ImpactoOcorrenciasModal } from './components/ImpactoOcorrenciasModal';

import { Dashboard } from './pages/Dashboard';
import { ConsumoAgua } from './pages/ConsumoAgua';
import { Zeladoria } from './pages/Zeladoria';
import { Remanejamento } from './pages/Remanejamento';
import { Escola } from './pages/escola';
import { Usuario } from './pages/Usuario';
import { Login } from './pages/Login';
import { Fiscalizacao } from './pages/fiscalizacao';
import FiscalizacaoElevadores from './pages/FiscalizacaoElevadores';
import { Tutoriais } from './pages/Tutoriais';
import { Reunioes } from './pages/Reunioes';
import { AgendamentoCarros } from './pages/AgendamentoCarros';
import { AgendamentoAmbientes } from './pages/AgendamentoAmbientes';
import { Demanda } from './pages/Demanda';
import RaioXEscola from './pages/RaioXEscola';
import { Aquisicao } from './pages/Aquisicao';
import { RankingEscolas } from './pages/RankingEscolas';
import { PatrimonioProcessos } from './pages/PatrimonioProcessos';
import { EscolasPrioritarias } from './pages/EscolasPrioritarias';
import { Elevador } from './pages/Elevador';
import { Obras } from './pages/Obras';
import ManejoArboreo from './pages/ManejoArboreo';
import { Chamados } from './pages/Chamados';
import ChamadosTelefonicos from './pages/ChamadosTelefonicos';
import ListaEscolas from './pages/escolasbombril';
import EducacaoPatrimonial from './pages/EducacaoPatrimonial';
import CadastroFurtos from './pages/Furtos';
import Plantas from './pages/Plantas';
import Servicos from './pages/Servicos';
import FiscalizacaoURE from './pages/FiscalizacaoURE';
import ListagemPatrimonio from './pages/ListagemPatrimonio';
import Avcb from './pages/avcb';
import RelatorioAtividades from './pages/atividades';
import VincularSetores from './pages/VincularSetores';
import Chat from './pages/chat';
import Fluxo from './pages/fluxo';
import { AgendamentoNovo } from './pages/AgendamentoNovo';
import Portaria from './pages/Portaria';
import RelatorioPortaria from './pages/RelatorioPortaria';
import RelatorioFiscalizacao from './pages/RelatorioFiscalizacao';
import RelatorioUtilidade from './pages/RelatorioUtilidade';
import FinanceiroAgua from './pages/ImportacaoFinanceiro';
import MinhasTarefas from './pages/MinhasTarefas';
import VistoriasPrediaisDashboard from './pages/biPredial'
import Almoxarifado from './pages/Almoxarifado';
import PrevisaoObrasFDE from './pages/PrevisaoObrasFDE';
import { PainelGerencial } from './pages/PainelGerencial';
import EstacionamentoCarros from './pages/EstacionamentoCarros';
import Comunicados from './pages/Comunicados';
import { AgendaPublica } from './pages/AgendaPublica';
import { FormularioDuvidas } from './pages/FormularioDuvidas';
import DuvidasEscolas from './pages/DuvidasEscolas';
import VisitasEscolares from './pages/VisitasEscolares';
import CronogramaSetor from './pages/CronogramaSetor';
import EmailsEnviados from './pages/EmailsEnviados';
import AgendamentoTeams from './pages/AgendamentoTeams';
import Sefisc from './pages/Sefisc';
import PatrimonioSalas from './pages/PatrimonioSalas';
import InserviveisUre from './pages/InserviveisUre';
import GuiaDoacaoPatrimonio from './pages/GuiaDoacaoPatrimonio';
import GuiaDoacaoInservivel from './pages/GuiaDoacaoInservivel';
import { GuiaPublica, guiaPublicoDaUrl } from './pages/GuiaPublica';
import AtendimentoPatrimonio from './pages/AtendimentoPatrimonio';
import ReformaFunap from './pages/ReformaFunap';
import MetricasAcesso from './pages/MetricasAcesso';
import AcompanhamentoObras from './pages/AcompanhamentoObras';
import PlanoAcao from './pages/PlanoAcao';
import PendenciasSemanais, { MOSTRAR_MANEJO } from './pages/PendenciasSemanais';
import Assinaturas from './pages/Assinaturas';
import AssistenteValidacao from './pages/AssistenteValidacao';
import AssistenteFAQ from './pages/AssistenteFAQ';
import RegularizacaoImoveis from './pages/RegularizacaoImoveis';
import AcompanhamentoSamPatrimonio from './pages/AcompanhamentoSamPatrimonio';
import SelosExcelencia from './pages/SelosExcelencia';
import PlanejamentoConjuntos from './pages/PlanejamentoConjuntos';
import GestaoSupervisores from './pages/GestaoSupervisores';
import { SelosTopo } from './components/SelosTopo';
import AssistenteFlutuante from './components/AssistenteFlutuante';
import { FunapReminderModal } from './components/FunapReminderModal';
import { AlertaAguaPendenteModal } from './components/AlertaAguaPendenteModal';
import { Toaster } from 'react-hot-toast';



interface MenuItem {
  id: string;
  label: string;
  icon: React.ReactNode;
  roles: string[];
}

interface MenuGroup {
  title: string;
  items: MenuItem[];
}

interface AppNotification {
  id: string;
  conversa_id: string;
  protocolo: string;
  type: 'conclusion' | 'chat' | 'chamado' | 'chamado_update' | 'assinatura_pendente';
  count?: number;
  text: string;
  allMsgIds: string[];
}

const AVISOS_DISPENSADOS_KEY = 'sge_avisos_dispensados';

function lerAvisosDispensados(): string[] {
  try {
    const raw = localStorage.getItem(AVISOS_DISPENSADOS_KEY);
    const lista = raw ? JSON.parse(raw) : [];
    return Array.isArray(lista) ? lista : [];
  } catch {
    return [];
  }
}

function salvarAvisosDispensados(ids: string[]) {
  try {
    // Limita o tamanho para o storage não crescer indefinidamente.
    localStorage.setItem(AVISOS_DISPENSADOS_KEY, JSON.stringify(Array.from(new Set(ids)).slice(-500)));
  } catch { /* storage indisponível: o aviso apenas volta no próximo refresh */ }
}

// Itens fixos no topo do menu, nesta ordem, para quem tiver acesso a eles
// (fora dos grupos e dos favoritos). O Cronograma só é visível ao regional_admin.
const PINNED_TOP_IDS = ['dashboard', 'cronograma-setor'];

const MENU_GROUPS: MenuGroup[] = [
  {
    title: 'PRINCIPAL',
    items: [
      { id: 'ambientes-novo', label: 'Reservas Ambiente NOVO', icon: <Building size={20} className="text-emerald-500" />, roles: ['regional_admin', 'supervisor', 'dirigente', 'ure_servico', 'ure_eec'] },
      { id: 'dashboard', label: 'Painel Geral', icon: <LayoutDashboard size={20} />, roles: ['regional_admin', 'school_manager', 'supervisor', 'dirigente', 'ure_servico', 'ure_eec'] },
      { id: 'comunicados', label: 'Comunicados', icon: <Megaphone size={20} className="text-amber-500" />, roles: ['regional_admin'] },
      { id: 'minhas-tarefas', label: 'Agenda Funcional', icon: <CalendarCheck size={20} />, roles: ['regional_admin', 'supervisor', 'dirigente', 'ure_servico', 'ure_eec'] },
      //{ id: 'atividades', label: 'Atividades - SEOM/SEFISC', icon: <ClipboardList size={20} className="text-slate-400" />, roles: ['regional_admin', 'dirigente'] },
      { id: 'tutoriais', label: 'Manuais e Tutoriais', icon: <BookOpen size={20} />, roles: ['regional_admin', 'school_manager', 'supervisor', 'dirigente'] },
      { id: 'selos-excelencia', label: 'Selos de Excelência', icon: <Award size={20} className="text-amber-500" />, roles: ['regional_admin', 'school_manager', 'supervisor', 'dirigente'] },

    ]
  },
  {
    title: 'PLANO DE AÇÃO',
    items: [
      { id: 'plano-acao', label: 'Plano de Ação – Cadastro e Monitoramento de Metas', icon: <Target size={20} className="text-indigo-500" />, roles: ['regional_admin', 'supervisor', 'dirigente', 'ure_servico', 'ure_ecc'] },
      { id: 'pendencias-semanais', label: `Pendências Semanais – Água${MOSTRAR_MANEJO ? ' e Manejo Arbóreo' : ''}`, icon: <ClipboardCheck size={20} className="text-rose-500" />, roles: ['regional_admin', 'school_manager', 'supervisor', 'dirigente'] },
    ]
  },
  {
    title: 'INFRAESTRUTURA',
    items: [
      { id: 'vistorias-prediais-dashboard', label: 'BI Predial', icon: <ClipboardList size={20} className="text-blue-500" />, roles: ['regional_admin', 'dirigente', 'supervisor', 'ure_servico', 'ure_ecc', 'school_manager'] },
      { id: 'obras', label: 'Obras e Reformas', icon: <HardHat size={20} className="text-orange-500" />, roles: ['regional_admin', 'supervisor', 'dirigente', 'school_manager'] },
      { id: 'acompanhamento-obras', label: 'Acompanhamento Semanal de Obras', icon: <ClipboardCheck size={20} className="text-orange-500" />, roles: ['regional_admin', 'supervisor', 'dirigente', 'school_manager'] },
      //{ id: 'previsao-obras-fde', label: 'Previsão de Obras FDE', icon: <HardHat size={20} className="text-amber-500" />, roles: ['regional_admin', 'supervisor', 'dirigente', 'ure_servico'] },
      { id: 'servicos', label: 'Intervenção URE', icon: <Wrench size={20} className="text-slate-400" />, roles: ['regional_admin', 'supervisor', 'dirigente'] },
      { id: 'manejo', label: 'Manejo Arbóreo', icon: <TreeDeciduous size={20} className="text-emerald-500" />, roles: ['regional_admin', 'school_manager', 'supervisor', 'dirigente'] },
      { id: 'plantas', label: 'Plantas Prediais', icon: <Map size={20} />, roles: ['regional_admin', 'school_manager', 'supervisor', 'dirigente'] },
      { id: 'regularizacao-imoveis', label: 'Regularização de Imóveis', icon: <Landmark size={20} className="text-amber-700" />, roles: ['regional_admin', 'supervisor', 'dirigente'] },
      { id: 'avcb', label: 'AVCB', icon: <Flame size={20} className="text-red-500" />, roles: ['regional_admin', 'supervisor', 'dirigente'] },
      { id: 'prioritarias', label: 'Escolas Prioritárias', icon: <Star size={20} className="text-amber-500" />, roles: ['regional_admin', 'dirigente'] },
      { id: 'ranking', label: 'Ranking de Escolas', icon: <Trophy size={20} className="text-amber-500" />, roles: ['regional_admin', 'school_manager', 'supervisor', 'dirigente'] },
    ]
  },
  {
    title: 'ELEVADORES',
    items: [
      { id: 'elevadores', label: 'Gestão de Elevadores', icon: <ArrowUpCircle size={20} className="text-blue-500" />, roles: ['regional_admin', 'supervisor', 'dirigente'] },
      { id: 'fiscalizacao-elevadores', label: 'Fiscalização de Elevadores', icon: <ArrowUpCircle size={20} className="text-blue-500" />, roles: ['regional_admin', 'school_manager', 'supervisor', 'dirigente', 'ure_servico'] },
      { id: 'chamados-telefonicos', label: 'Chamado Elevador', icon: <Phone size={20} className="text-pink-500" />, roles: ['regional_admin', 'school_manager', 'supervisor', 'dirigente'] },
    ]
  },
  {
    title: 'FISCALIZAÇÃO',
    items: [
      { id: 'consumo', label: 'Consumo de Água', icon: <Waves size={20} />, roles: ['regional_admin', 'school_manager', 'supervisor', 'dirigente'] },
      { id: 'financeiro-agua', label: 'Importação Financeiro (SABESP)', icon: <Waves size={20} />, roles: ['regional_admin'] },
      { id: 'fiscalizacao', label: 'Fiscalização de Serviços Terceirizados', icon: <ClipboardCheck size={20} className="text-blue-500" />, roles: ['regional_admin', 'school_manager', 'supervisor', 'dirigente', 'ure_servico'] },
      //{ id: 'fiscalizacaoURE', label: 'Limpeza URE', icon: <ClipboardCheck size={20} className="text-teal-500" />, roles: ['regional_admin'] },
      { id: 'zeladoria', label: 'Zeladoria', icon: <ShieldCheck size={20} />, roles: ['regional_admin', 'school_manager', 'supervisor', 'dirigente'] },
      { id: 'visitas-escolares', label: 'Visitas às Escolas', icon: <School size={20} className="text-teal-500" />, roles: ['regional_admin'] },
      { id: 'cronograma-setor', label: 'Cronograma SEOM/SEFISC', icon: <CalendarRange size={20} className="text-blue-500" />, roles: ['regional_admin'] },
      { id: 'sefisc', label: 'SEFISC', icon: <ClipboardCheck size={20} className="text-blue-700" />, roles: ['regional_admin'] },
      { id: 'duvidas-escolas', label: 'Dúvidas das Escolas', icon: <HelpCircle size={20} className="text-indigo-500" />, roles: ['regional_admin'] },
    ]
  },
  {
    title: 'PATRIMÔNIO',
    items: [
      { id: 'guia-doacao-patrimonio', label: 'Guia de Doação de Material Permanente', icon: <Stamp size={20} className="text-amber-600" />, roles: ['regional_admin', 'school_manager', 'supervisor', 'dirigente'] },
      { id: 'guia-doacao-inservivel', label: 'Guia de Doação de Inservível à APM', icon: <Recycle size={20} className="text-orange-600" />, roles: ['regional_admin', 'school_manager', 'supervisor', 'dirigente'] },
      { id: 'atendimento-patrimonio', label: 'Atendimento Patrimônio', icon: <MessageSquare size={20} className="text-teal-500" />, roles: ['regional_admin', 'school_manager', 'supervisor'] },
      { id: 'planejamento-conjuntos', label: 'Planejamento de Conjuntos (Cadeira + Carteira)', icon: <Armchair size={20} className="text-blue-600" />, roles: ['regional_admin', 'school_manager', 'supervisor', 'dirigente'] },
      { id: 'reforma-funap', label: 'Reforma FUNAP (Carteiras/Cadeiras)', icon: <Wrench size={20} className="text-green-600" />, roles: ['regional_admin', 'school_manager', 'supervisor', 'dirigente'] },
      { id: 'educacao-patrimonial', label: 'Educação Patrimonial', icon: <ShieldAlert size={20} className="text-orange-500" />, roles: ['regional_admin', 'school_manager', 'supervisor', 'dirigente'] },
      { id: 'acompanhamento-sam', label: 'Acompanhamento SAM (Semanal)', icon: <ClipboardCheck size={20} className="text-blue-600" />, roles: ['regional_admin', 'school_manager', 'supervisor', 'dirigente'] },
      { id: 'patrimonio', label: 'Processos Patrimônio', icon: <Package size={20} className="text-blue-500" />, roles: ['regional_admin', 'school_manager', 'supervisor', 'dirigente'] },
      { id: 'aquisicao', label: 'Aquisição de Itens', icon: <ShoppingBag size={20} className="text-emerald-500" />, roles: ['regional_admin', 'school_manager', 'supervisor', 'dirigente'] },
      { id: 'remanejamento', label: 'Remanejamento', icon: <ArrowRightLeft size={20} />, roles: ['regional_admin', 'school_manager', 'supervisor', 'dirigente'] },
      { id: 'furtos', label: 'Cadastro de Furtos', icon: <ShieldAlert size={20} className="text-red-500" />, roles: ['regional_admin', 'supervisor', 'dirigente'] },
      { id: 'patrimonio-salas', label: 'Salas de Trabalho', icon: <DoorOpen size={20} className="text-teal-500" />, roles: ['regional_admin', 'ure_servico'] },
      { id: 'inserviveis-ure', label: 'Inservíveis da URE', icon: <Recycle size={20} className="text-red-500" />, roles: ['regional_admin', 'ure_servico'] },
      //{ id: 'listchapa', label: 'Listar Patrimônio', icon: <Package size={20} className="text-red-500" />, roles: ['regional_admin', 'school_manager', 'supervisor', 'dirigente'] },
    ]
  },
  {
    title: 'DOCUMENTOS',
    items: [
      { id: 'emails-enviados', label: 'E-mails Enviados (Numeração)', icon: <Mail size={20} className="text-blue-500" />, roles: ['regional_admin'] },
      { id: 'assinaturas', label: 'Assinatura de Documentos', icon: <FileSignature size={20} className="text-indigo-500" />, roles: ['regional_admin', 'school_manager', 'supervisor', 'dirigente', 'ure_servico', 'ure_ecc'] },
    ]
  },
  {
    title: 'ATENDIMENTO',
    items: [
      { id: 'agendamento-teams', label: 'Agendamento Teams (SEOM/SEFISC)', icon: <Video size={20} className="text-indigo-500" />, roles: ['regional_admin', 'school_manager'] },
      { id: 'chat', label: 'Chat', icon: <Ticket size={20} className="text-pink-500" />, roles: ['regional_admin', 'school_manager', 'dirigente'] },
      { id: 'assistente-validacao', label: 'Assistente IA – Validação', icon: <Bot size={20} className="text-blue-500" />, roles: ['regional_admin'] },
      { id: 'assistente-faq', label: 'Assistente IA – Base de Conhecimento', icon: <BookOpen size={20} className="text-blue-500" />, roles: ['regional_admin'] },
      { id: 'chamados', label: 'Central de Chamados', icon: <Ticket size={20} className="text-pink-500" />, roles: ['regional_admin', 'school_manager', 'supervisor', 'dirigente'] },
      { id: 'demandas', label: 'Demandas / E-mails', icon: <AlertTriangle size={20} className="text-red-500" />, roles: ['regional_admin', 'school_manager', 'dirigente'] },
    ]
  },
  {
    title: 'GESTÃO DA URE',
    items: [
      { id: 'ambientes-novo', label: 'Reservas Ambiente NOVO', icon: <Building size={20} className="text-emerald-500" />, roles: ['regional_admin', 'supervisor', 'dirigente', 'ure_servico', 'ure_eec'] },
      //{ id: 'ambientes', label: 'Reservas Antigo', icon: <Building size={20} />, roles: ['regional_admin', 'supervisor', 'dirigente'] },
      { id: 'carros', label: 'Carros Oficiais', icon: <Car size={20} />, roles: ['regional_admin', 'supervisor', 'dirigente'] },
      { id: 'estacionamento', label: 'Controle de Estacionamento', icon: <Car size={20} className="text-indigo-400" />, roles: ['regional_admin', 'supervisor', 'dirigente'] },
      { id: 'reunioes', label: 'Calendário', icon: <Calendar size={20} />, roles: ['regional_admin', 'school_manager', 'supervisor', 'dirigente'] },
    ]
  },
  {
    title: 'RELATÓRIOS',
    items: [
      { id: 'painel-gerencial', label: 'Painel Gerencial (Impressão)', icon: <BarChart2 size={20} className="text-orange-500" />, roles: ['regional_admin', 'dirigente'] },
      { id: 'raiox', label: 'Raio-X / Vistoria', icon: <Scan size={20} className="text-indigo-500" />, roles: ['regional_admin', 'supervisor', 'dirigente'] },
      //{ id: 'relatorio-fiscalizacao', label: 'Relatórios de Fiscalização', icon: <ClipboardList size={20} className="text-blue-500" />, roles: ['regional_admin', 'dirigente', 'supervisor', 'ure_servico', 'ure_eec'] },
      //{ id: 'relatorio-acesso', label: 'Relatórios de Acesso', icon: <ClipboardList size={20} className="text-blue-500" />, roles: ['regional_admin', 'dirigente', 'supervisor', 'ure_servico', 'ure_eec'] },
      { id: 'relatorio-utilidade', label: 'Relatórios de Consumo', icon: <ClipboardList size={20} className="text-blue-500" />, roles: ['regional_admin', 'dirigente', 'supervisor', 'ure_servico', 'ure_eec'] },
      { id: 'metricas-acesso', label: 'Métricas de Acesso', icon: <BarChart2 size={20} className="text-teal-500" />, roles: ['regional_admin', 'dirigente', 'supervisor', 'ure_servico', 'ure_ecc'] },
    ]
  },
  {
    title: 'SISTEMA',
    items: [
      { id: 'escolas', label: 'Escolas (Detalhes)', icon: <Building2 size={20} />, roles: ['regional_admin', 'school_manager', 'supervisor', 'dirigente', 'ure_servico', 'ure_ecc'] },
      { id: 'lista-escolas', label: 'Lista de Escolas', icon: <School size={20} />, roles: ['regional_admin'] },
      { id: 'usuarios', label: 'Gestão de Usuários', icon: <UserCog size={20} />, roles: ['regional_admin'] },
      { id: 'supervisores', label: 'Gestão de Supervisores', icon: <UserCheck size={20} className="text-indigo-500" />, roles: ['regional_admin'] },
      { id: 'chefes', label: 'Chefes', icon: <BookOpen size={20} />, roles: ['regional_admin'] },
      { id: 'tema-sistema', label: 'Tema do Sistema', icon: <Palette size={20} className="text-pink-500" />, roles: ['regional_admin'] },
    ]
  },
   {
    title: 'SEAFIN-SECOMSE',
    items: [
      { id: 'almoxarifado', label: 'Almoxarifado', icon: <Package size={20} className="text-amber-500" />, roles: ['regional_admin', 'dirigente', 'ure_servico', 'supervisor', 'ure_eec'] },
      //{ id: 'entrada', label: 'Entrada no Prédio', icon: <Building size={20} className="text-emerald-500" />, roles: ['regional_admin', 'dirigente', 'ure_servico'] },

    ]
  },
];

// Métricas de Acesso (src/pages/MetricasAcesso.tsx): id de sessão de acesso,
// gravado em todo evento para dar para agrupá-los depois e calcular tempo de
// uso. Usa localStorage (não sessionStorage) de propósito: precisa ter a
// mesma persistência da sessão do Supabase Auth (que também é localStorage),
// senão fechar a aba/matar o app Android e reabrir com a sessão ainda válida
// parece "login novo" pro rastreamento mesmo sem reautenticação de verdade,
// inflando a contagem de logins de quem reabre com frequência. Recriado
// sempre que não existe (login novo de fato, ou já não existia mais por
// causa de um logout).
const ACCESS_SESSION_KEY = 'sge_access_session_id';
function getAccessSessionId(): string {
  let id = localStorage.getItem(ACCESS_SESSION_KEY);
  if (!id) {
    id = crypto.randomUUID();
    localStorage.setItem(ACCESS_SESSION_KEY, id);
  }
  return id;
}
function clearAccessSessionId() {
  localStorage.removeItem(ACCESS_SESSION_KEY);
}

// Grava um evento de login, navegação de página ou logout. Falha de rede/RLS
// aqui nunca deve travar o app, só loga.
async function logAccess(userId: string, eventType: 'login' | 'page_view' | 'logout', page?: string) {
  try {
    await (supabase as any).from('access_logs').insert([{
      user_id: userId, event_type: eventType, page: page || null, session_id: getAccessSessionId(),
    }]);
  } catch (err) {
    console.error('Erro ao registrar métrica de acesso:', err);
  }
}

const isHomolog = import.meta.env.VITE_APP_ENV === 'homolog';
const HomologBanner = () => (
  <div className="fixed top-0 inset-x-0 z-[9999] h-7 flex items-center justify-center bg-amber-500 text-white text-[11px] sm:text-xs font-black uppercase tracking-wider shadow-md print:hidden">
    ⚠️ Ambiente de homologação — não é o sistema em produção
  </div>
);

export default function App() {
  //const navigate = useNavigate();
  const [session, setSession] = useState<any>(null);
  const [userRole, setUserRole] = useState<string>('');
  const [isReadOnlyUser, setIsReadOnlyUser] = useState(false);
  const [currentPage, setCurrentPage] = useState(() => {
    const h = window.location.hash;
    if (h.startsWith('#/')) return decodeURIComponent(h.slice(2)) || 'dashboard';
    return localStorage.getItem('sge_page') || 'dashboard';
  });
  const [isSidebarOpen, setIsSidebarOpen] = useState(true);
  const [isCollapsed, setIsCollapsed] = useState(false);
  const [loading, setLoading] = useState(true);
  const [expandedGroups, setExpandedGroups] = useState<string[]>(['PRINCIPAL']);
  const [searchQuery, setSearchQuery] = useState('');
  const [favorites, setFavorites] = useState<string[]>([]);

  const [notifications, setNotifications] = useState<AppNotification[]>([]);
  const [showDropdown, setShowDropdown] = useState(false);
  const [showAgenda, setShowAgenda] = useState(false);
  const temaSazonal = useTemaSazonal();

  // Refs para o Capacitor acessar o estado atual sem precisar recriar o listener
  const currentPageRef = useRef(currentPage);
  const showDropdownRef = useRef(showDropdown);
  // Guarda o id do usuário logado para poder gravar o evento de logout: quando
  // a sessão vira null (clique em "Sair" ou expiração), session.user.id já não
  // existe mais.
  const lastUserIdRef = useRef<string | null>(null);

  useEffect(() => {
    currentPageRef.current = currentPage;
    showDropdownRef.current = showDropdown;
  }, [currentPage, showDropdown]);

  useEffect(() => {
    localStorage.setItem('sge_page', currentPage);
    if (session && window.location.hash !== `#/${currentPage}`) {
      window.history.replaceState(null, '', `#/${currentPage}`);
    }
  }, [currentPage, session]);

  useEffect(() => {
    if (!session?.user?.id) return;
    logAccess(session.user.id, 'page_view', currentPage);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [currentPage, session?.user?.id]);

  // "Ainda aqui": sem isso, o tempo de sessão calculado em Métricas de Acesso
  // ficaria zerado sempre que o usuário ficasse parado numa única página em
  // vez de navegar — o cronômetro só avança com eventos registrados. Ignora
  // enquanto a aba está em segundo plano para não contar tempo com o app
  // minimizado como "uso".
  useEffect(() => {
    if (!session?.user?.id) return;
    const userId = session.user.id;
    const interval = setInterval(() => {
      if (document.visibilityState === 'visible') {
        logAccess(userId, 'page_view', currentPageRef.current);
      }
    }, 5 * 60 * 1000);
    return () => clearInterval(interval);
  }, [session?.user?.id]);

  // ==========================================
  // CAPACITOR: CONTROLE DO BOTÃO VOLTAR (ANDROID)
  // ==========================================
  useEffect(() => {
    CapApp.addListener('backButton', () => {
      if (showDropdownRef.current) {
        // Se o sino de notificações estiver aberto, fecha ele
        setShowDropdown(false);
      } else if (currentPageRef.current !== 'dashboard') {
        // Se estiver em qualquer outra página, volta pro dashboard
        setCurrentPage('dashboard');
      } else {
        // Se já estiver no dashboard, fecha o aplicativo nativamente
        CapApp.exitApp();
      }
    });

    return () => {
      CapApp.removeAllListeners();
    };
  }, []);

  useEffect(() => {
    supabase.auth.getSession().then(({ data: { session } }) => {
      setSession(session);
      if (session) fetchUserRole(session.user.id);
      else setLoading(false);
    });

    const { data: { subscription } } = supabase.auth.onAuthStateChange((event, session) => {
      setSession(session);
      if (session) {
        lastUserIdRef.current = session.user.id;
        fetchUserRole(session.user.id);
        // O supabase-js dispara 'SIGNED_IN' não só num login de fato, mas também
        // sempre que recupera uma sessão válida do storage ao carregar a página
        // (F5, nova aba, ou reabrir o app Android depois de morto em segundo
        // plano) — então 'SIGNED_IN' sozinho não distingue as duas coisas.
        // ACCESS_SESSION_KEY (localStorage) já existir é o sinal de que a
        // sessão já estava ativa antes deste evento, ou seja: não é login novo.
        if (event === 'SIGNED_IN' && !localStorage.getItem(ACCESS_SESSION_KEY)) {
          logAccess(session.user.id, 'login');
        }
      } else {
        // Cobre tanto o clique em "Sair do Sistema" quanto uma sessão que
        // expirou sozinha — os dois casos chegam aqui com session === null.
        if (lastUserIdRef.current) {
          logAccess(lastUserIdRef.current, 'logout');
          lastUserIdRef.current = null;
        }
        clearAccessSessionId();
        setUserRole('');
        setLoading(false);
      }
    });

    return () => subscription.unsubscribe();
  }, []);

  useEffect(() => {
    const activeGroup = MENU_GROUPS.find(group =>
      group.items.some(item => item.id === currentPage)
    );
    if (activeGroup) {
      setExpandedGroups(prev =>
        prev.includes(activeGroup.title) ? prev : [...prev, activeGroup.title]
      );
    }
  }, [currentPage]);

  // ==========================================
  // EFEITO DE NOTIFICAÇÕES (CHAT + CHAMADOS)
  // ==========================================
  useEffect(() => {
    if (!session || !userRole) return;

    let userId = session.user.id;

    async function fetchNotifications() {
      try {
        const groupedNotifs: AppNotification[] = [];

        // 1. BUSCA NOTIFICAÇÕES DE CHAT (MENSAGENS)
        let queryConvs = supabase.from('conversas').select('id, protocolo, status');
        if (userRole !== 'regional_admin') {
           queryConvs = queryConvs.or(`participante1_id.eq.${userId},participante2_id.eq.${userId}`);
        }

        const { data: conversas, error: convError } = await queryConvs as any;
        if (convError) console.error("❌ Erro ao buscar conversas:", convError);

        const conversaIds = conversas?.map((c: any) => c.id) || [];

        if (conversaIds.length > 0) {

          // Lotes: com todas as conversas da regional a URL do filtro `in`
          // estourava e a busca voltava 400. O não-lido também já é filtrado
          // no banco para não baixar o histórico inteiro de mensagens.
          const { data: msgs, error: msgError } = await selectEmLotes<any>(conversaIds, (lote) =>
            (supabase as any)
              .from('messages')
              .select('id, content, is_read, sender_id, conversa_id')
              .in('conversa_id', lote)
              .neq('sender_id', userId)
              .or('is_read.is.null,is_read.eq.false')
          );

          if (msgError) console.error("❌ Erro ao buscar mensagens:", msgError);

          const unreadMsgs = (msgs || []).filter((m: any) =>
             m.is_read === false || m.is_read === null || m.is_read === 'false'
          );

          if (unreadMsgs.length > 0) {
            conversas.forEach((conv: any) => {
              const unreadForConv = unreadMsgs.filter((m: any) => m.conversa_id === conv.id);
              if (unreadForConv.length > 0) {
                const conclusionMsg = unreadForConv.find((m: any) => m.content?.includes('⚠️ Este atendimento foi finalizado'));
                const numeroProtocolo = conv.protocolo || 'Geral';

                if (conclusionMsg) {
                  groupedNotifs.push({
                    id: conclusionMsg.id,
                    conversa_id: conv.id,
                    protocolo: numeroProtocolo,
                    type: 'conclusion',
                    text: `A conversa do protocolo ${numeroProtocolo} foi concluída pelo administrador.`,
                    allMsgIds: unreadForConv.map((m: any) => m.id)
                  });
                } else {
                  groupedNotifs.push({
                    id: unreadForConv[0].id,
                    conversa_id: conv.id,
                    protocolo: numeroProtocolo,
                    type: 'chat',
                    count: unreadForConv.length,
                    text: `Você tem ${unreadForConv.length} nova(s) mensagem(ns) no protocolo ${numeroProtocolo}.`,
                    allMsgIds: unreadForConv.map((m: any) => m.id)
                  });
                }
              }
            });
          }
        }

        // 2. BUSCA NOTIFICAÇÕES DE NOVOS CHAMADOS ABERTOS (APENAS ADMIN)
        if (userRole === 'regional_admin') {
          const { data: chamadosAbertos } = await (supabase as any)
            .from('internal_tickets')
            .select('id, protocol, department')
            .eq('status', 'ABERTO');

          if (chamadosAbertos && chamadosAbertos.length > 0) {
            chamadosAbertos.forEach((chamado: any) => {
              groupedNotifs.push({
                id: chamado.id,
                conversa_id: chamado.id,
                protocolo: chamado.protocol,
                type: 'chamado',
                text: `Novo chamado pendente para a mesa ${chamado.department}.`,
                allMsgIds: [chamado.id]
              });
            });
          }
        }

        // 3. BUSCA NOTIFICAÇÕES DE RESPOSTAS E CONCLUSÕES DE CHAMADOS
        let myTicketsQuery = supabase.from('internal_tickets').select('id, protocol');
        if (userRole !== 'regional_admin') {
            myTicketsQuery = myTicketsQuery.eq('created_by', userId);
        }
        const { data: myTickets } = await myTicketsQuery as any;

        if (myTickets && myTickets.length > 0) {
            const ticketIds = myTickets.map((t: any) => t.id);
            // Mesmo motivo do chat: o admin enxerga todos os chamados.
            const { data: unreadTicketMsgs } = await selectEmLotes<any>(ticketIds, (lote) =>
                (supabase as any)
                    .from('ticket_messages')
                    .select('*')
                    .in('ticket_id', lote)
                    .neq('user_id', userId)
                    .or('is_read.is.null,is_read.eq.false')
            );

            const unreadTktFiltered = (unreadTicketMsgs || []).filter((m: any) =>
               m.is_read === false || m.is_read === null || m.is_read === 'false'
            );

            if (unreadTktFiltered.length > 0) {
                myTickets.forEach((ticket: any) => {
                    const unreadForThisTicket = unreadTktFiltered.filter((m: any) => m.ticket_id === ticket.id);
                    if (unreadForThisTicket.length > 0) {
                        const isConclusion = unreadForThisTicket.some((m: any) => m.type === 'STATUS_CHANGE');
                        groupedNotifs.push({
                            id: unreadForThisTicket[0].id,
                            conversa_id: ticket.id,
                            protocolo: ticket.protocol,
                            type: 'chamado_update',
                            text: isConclusion
                                ? `O chamado ${ticket.protocol} foi atualizado/concluído.`
                                : `Você tem uma nova mensagem no chamado ${ticket.protocol}.`,
                            allMsgIds: unreadForThisTicket.map((m: any) => m.id)
                        });
                    }
                });
            }
        }

        // 4. BUSCA DOCUMENTOS PENDENTES DA MINHA ASSINATURA
        const { data: assinaturasPendentes } = await (supabase as any)
          .from('signature_signers')
          .select('id, document_id, signature_documents(titulo)')
          .eq('profile_id', userId)
          .eq('status', 'pendente');

        if (assinaturasPendentes && assinaturasPendentes.length > 0) {
          assinaturasPendentes.forEach((pendencia: any) => {
            groupedNotifs.push({
              id: pendencia.id,
              conversa_id: pendencia.document_id,
              protocolo: pendencia.signature_documents?.titulo || '',
              type: 'assinatura_pendente',
              text: `Você tem um documento pendente de assinatura: "${pendencia.signature_documents?.titulo || 'sem título'}".`,
              allMsgIds: [pendencia.id]
            });
          });
        }

        // Avisos derivados de estado (chamado aberto / assinatura pendente) não têm
        // "lido" no banco; os dispensados via "Limpar" ficam guardados localmente.
        const dispensados = lerAvisosDispensados();
        setNotifications(groupedNotifs.filter(n =>
          !((n.type === 'chamado' || n.type === 'assinatura_pendente') && dispensados.includes(n.id))
        ));

      } catch (err) {
        console.error("❌ ERRO FATAL no Sino:", err);
      }
    }

    fetchNotifications();

    const channel = supabase
      .channel('app-notifs-global')
      .on('postgres_changes', { event: '*', schema: 'public', table: 'messages' }, fetchNotifications)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'conversas' }, fetchNotifications)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'internal_tickets' }, fetchNotifications)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'ticket_messages' }, fetchNotifications)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'signature_signers' }, fetchNotifications)
      .subscribe();

    return () => { supabase.removeChannel(channel); };
  }, [session, userRole]);

  // ==========================================
  // MARCAR COMO LIDO
  // ==========================================
  const markAsRead = async (notif: AppNotification) => {
    setNotifications(prev => prev.filter(n => n.id !== notif.id));

    if (notifications.length <= 1) {
       setShowDropdown(false);
    }

    try {
      if (notif.type === 'chamado') {
         setCurrentPage('chamados');
         setShowDropdown(false);
         return;
      }

      if (notif.type === 'chat' || notif.type === 'conclusion') {
          await (supabase as any)
            .from('messages')
            .update({ is_read: true })
            .in('id', notif.allMsgIds);

          if (notif.type === 'chat') {
            setCurrentPage('chat');
            setShowDropdown(false);
          }
          return;
      }

      if (notif.type === 'chamado_update') {
          await (supabase as any)
            .from('ticket_messages')
            .update({ is_read: true })
            .in('id', notif.allMsgIds);

          setCurrentPage('chamados');
          setShowDropdown(false);
          return;
      }

      if (notif.type === 'assinatura_pendente') {
          setCurrentPage('assinaturas');
          setShowDropdown(false);
          return;
      }
    } catch (err) {
      console.error("Erro fatal ao limpar a notificação", err);
    }
  };

  const limparTodasNotificacoes = async () => {
    const atuais = notifications;
    setNotifications([]);
    setShowDropdown(false);

    try {
      const msgIds = atuais
        .filter(n => n.type === 'chat' || n.type === 'conclusion')
        .flatMap(n => n.allMsgIds);
      const ticketMsgIds = atuais
        .filter(n => n.type === 'chamado_update')
        .flatMap(n => n.allMsgIds);

      if (msgIds.length > 0) {
        await (supabase as any).from('messages').update({ is_read: true }).in('id', msgIds);
      }
      if (ticketMsgIds.length > 0) {
        await (supabase as any).from('ticket_messages').update({ is_read: true }).in('id', ticketMsgIds);
      }

      const derivados = atuais
        .filter(n => n.type === 'chamado' || n.type === 'assinatura_pendente')
        .map(n => n.id);
      if (derivados.length > 0) {
        salvarAvisosDispensados([...lerAvisosDispensados(), ...derivados]);
      }
    } catch (err) {
      console.error("Erro ao limpar notificações", err);
    }
  };

  async function fetchUserRole(userId: string) {
    try {
      const { data } = await (supabase as any).from('profiles').select('role, favorite_pages').eq('id', userId).single();
      if (data && data.role) {
        setIsReadOnlyUser(isReadOnlyRole(data.role));
        setUserRole(resolveViewRole(data.role));
      } else {
        setIsReadOnlyUser(false);
        setUserRole('escola');
      }
      setFavorites(Array.isArray(data?.favorite_pages) ? data.favorite_pages : []);
    } catch (error) {
      setIsReadOnlyUser(false);
      setUserRole('escola');
    } finally {
      setLoading(false);
    }
  }

  const handleLogout = async () => {
    await supabase.auth.signOut();
    window.location.href = '/';
  };

  const toggleGroup = (title: string) => {
    setExpandedGroups(prev => prev.includes(title) ? prev.filter(g => g !== title) : [...prev, title]);
  };

  const navLinkClick = (id: string, after?: () => void) => (e: React.MouseEvent) => {
    if (e.ctrlKey || e.metaKey || e.shiftKey || e.button !== 0) return; // deixa o navegador abrir em nova aba
    e.preventDefault();
    setCurrentPage(id);
    after?.();
    if (window.innerWidth < 1024) setIsSidebarOpen(false);
  };

  const toggleFavorite = async (id: string, e: React.MouseEvent) => {
    e.stopPropagation();
    e.preventDefault();
    const previous = favorites;
    const updated = previous.includes(id) ? previous.filter(f => f !== id) : [...previous, id];
    setFavorites(updated);
    const { error } = await (supabase as any).rpc('set_my_favorite_pages', { pages: updated });
    if (error) {
      console.error('Erro ao salvar favorito:', error);
      setFavorites(previous);
    }
  };

  const renderContent = () => {
    switch (currentPage) {
      case 'dashboard': return <Dashboard onNavigate={setCurrentPage} />;
      case 'raiox': return <RaioXEscola />;
      case 'ranking': return <RankingEscolas />;
      case 'reunioes': return <Reunioes />;
      case 'demandas': return <Demanda />;
      case 'aquisicao': return <Aquisicao />;
      case 'patrimonio': return <PatrimonioProcessos />;
      case 'acompanhamento-sam': return <AcompanhamentoSamPatrimonio />;
      case 'prioritarias': return <EscolasPrioritarias />;
      case 'elevadores': return <Elevador />;
      case 'obras': return <Obras />;
      case 'manejo': return <ManejoArboreo />;
      case 'pendencias-semanais': return <PendenciasSemanais />;
      case 'carros': return <AgendamentoCarros userRole={userRole} />;
      case 'estacionamento': return <EstacionamentoCarros />;
      case 'ambientes': return <AgendamentoAmbientes />;
      case 'tutoriais': return <Tutoriais />;
      case 'fiscalizacao': return <Fiscalizacao />;
      case 'fiscalizacao-elevadores': return <FiscalizacaoElevadores />;
      case 'consumo': return <ConsumoAgua />;
      case 'zeladoria': return <Zeladoria />;
      case 'remanejamento': return <Remanejamento />;
      case 'escolas': return <Escola />;
      case 'lista-escolas': return <ListaEscolas />;
      case 'educacao-patrimonial': return <EducacaoPatrimonial />;
      case 'usuarios': return <Usuario />;
      case 'chamados': return <Chamados />;
      case 'chamados-telefonicos': return <ChamadosTelefonicos />;
      case 'plantas': return <Plantas />;
      case 'servicos': return <Servicos />;
      case 'fiscalizacaoURE': return <FiscalizacaoURE />;
      case 'furtos': return <CadastroFurtos />;
      case 'listchapa': return <ListagemPatrimonio />;
      case 'avcb': return <Avcb />;
      case 'atividades': return <RelatorioAtividades />;
      case 'chefes': return <VincularSetores />;
      case 'ambientes-novo': return <AgendamentoNovo />;
      case 'chat': return <Chat />;
      case 'entrada': return <Portaria />;
      case 'relatorio-acesso': return <RelatorioPortaria />;
      case 'relatorio-fiscalizacao': return <RelatorioFiscalizacao />;
      case 'relatorio-utilidade': return <RelatorioUtilidade />;
      case 'financeiro-agua': return <FinanceiroAgua />;
      case 'fluxo': return <Fluxo />;
      case 'almoxarifado': return <Almoxarifado />;
      case 'vistorias-prediais-dashboard': return <VistoriasPrediaisDashboard/>;
      case 'minhas-tarefas': return <MinhasTarefas/>;
      case 'previsao-obras-fde': return <PrevisaoObrasFDE />;
      case 'painel-gerencial': return <PainelGerencial />;
      case 'comunicados': return <Comunicados />;
      case 'visitas-escolares': return <VisitasEscolares />;
      case 'cronograma-setor': return <CronogramaSetor />;
      case 'emails-enviados': return <EmailsEnviados />;
      case 'agendamento-teams': return <AgendamentoTeams />;
      case 'tema-sistema': return <TemaSistema />;
      case 'sefisc': return <Sefisc />;
      case 'duvidas-escolas': return <DuvidasEscolas />;
      case 'regularizacao-imoveis': return <RegularizacaoImoveis />;
      case 'acompanhamento-obras': return <AcompanhamentoObras />;
      case 'patrimonio-salas': return <PatrimonioSalas />;
      case 'inserviveis-ure': return <InserviveisUre />;
      case 'guia-doacao-patrimonio': return <GuiaDoacaoPatrimonio />;
      case 'guia-doacao-inservivel': return <GuiaDoacaoInservivel />;
      case 'atendimento-patrimonio': return <AtendimentoPatrimonio onNavigate={setCurrentPage} />;
      case 'reforma-funap': return <ReformaFunap />;
      case 'planejamento-conjuntos': return <PlanejamentoConjuntos />;
      case 'metricas-acesso': return <MetricasAcesso />;
      case 'plano-acao': return <PlanoAcao />;
      case 'assinaturas': return <Assinaturas />;
      case 'assistente-validacao': return <AssistenteValidacao />;
      case 'assistente-faq': return <AssistenteFAQ />;
      case 'selos-excelencia': return <SelosExcelencia />;
      case 'supervisores': return <GestaoSupervisores />;
      default: return <Dashboard />;
    }
  };

  const publicAgendaId = new URLSearchParams(window.location.search).get('agenda');
  if (publicAgendaId) return <AgendaPublica ambienteId={publicAgendaId} />;

  const isDuvidasPublicas = new URLSearchParams(window.location.search).get('duvidas') === '1';
  if (isDuvidasPublicas) return <FormularioDuvidas />;

  const guiaPublico = guiaPublicoDaUrl();
  if (guiaPublico) return <GuiaPublica guia={guiaPublico} />;

  if (loading) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-slate-50">
        {isHomolog && <HomologBanner />}
        <div className="w-12 h-12 border-4 border-blue-600 border-t-transparent rounded-full animate-spin"></div>
      </div>
    );
  }

  if (!session) return <>{isHomolog && <HomologBanner />}{temaSazonal === 'natal' && <NeveNatal />}<Login /></>;

  const unreadCount = notifications.length;

  const allVisibleItems = MENU_GROUPS.flatMap(g => g.items).filter(item => item.roles.includes(userRole));
  const searchResults = searchQuery.trim()
    ? allVisibleItems.filter(item => item.label.toLowerCase().includes(searchQuery.toLowerCase()))
    : [];
  const favoriteItems = favorites
    .map(id => allVisibleItems.find(item => item.id === id))
    .filter((item): item is MenuItem => !!item && !PINNED_TOP_IDS.includes(item.id));
  const pinnedItems = PINNED_TOP_IDS
    .map(id => allVisibleItems.find(item => item.id === id))
    .filter((item): item is MenuItem => !!item);

  return (
    <div className={`altura-tela overflow-hidden bg-[#f8fafc] flex font-sans text-slate-900 print:bg-white print:block print:h-auto print:overflow-visible ${isHomolog ? 'pt-7' : ''}`}>
      {isHomolog && <HomologBanner />}
      <Toaster position="top-right" toastOptions={{ style: { zIndex: 99999 } }} />
      <FunapReminderModal currentPage={currentPage} onNavigate={setCurrentPage} />
      <AlertaAguaPendenteModal currentPage={currentPage} onNavigate={setCurrentPage} />
      <AlertaEscolaModal />
      <ImpactoOcorrenciasModal />
      {showAgenda && <AgendaUnificadaModal onClose={() => setShowAgenda(false)} />}
      {temaSazonal === 'natal' && <NeveNatal />}

      <aside className={`fixed inset-y-0 left-0 z-50 bg-[#0B1120] text-white transform transition-all duration-300 ease-in-out flex flex-col shadow-2xl ${isSidebarOpen ? 'translate-x-0' : '-translate-x-full'} lg:relative lg:translate-x-0 print:hidden ${isCollapsed ? 'w-20' : 'w-72'}`}>
        <div className="h-20 flex items-center justify-between px-4 border-b border-slate-800/50 shrink-0">
          {!isCollapsed && (
            <div className="flex items-center gap-3 overflow-hidden">
              <div className="w-10 h-10 bg-blue-600 rounded-xl flex items-center justify-center shadow-lg shadow-blue-500/20 text-white flex-shrink-0">
                {temaSazonal === 'natal' ? <span className="text-2xl leading-none" aria-hidden="true">🎄</span> : <Building2 size={22} />}
              </div>
              <div className="flex flex-col min-w-0">
                <h1 className="text-lg font-black tracking-tight leading-none truncate">SGE-GSU</h1>
                <p className="text-[10px] text-slate-400 font-bold uppercase tracking-widest mt-1 truncate">{temaSazonal === 'natal' ? 'Boas Festas! ✨' : 'Intelligence II'}</p>
              </div>
            </div>
          )}
          <button onClick={() => setIsCollapsed(!isCollapsed)} className={`p-1.5 rounded-lg hover:bg-slate-800 text-slate-400 hover:text-white transition-colors hidden lg:block ${isCollapsed ? 'mx-auto mt-2' : ''}`}>
            {isCollapsed ? <Menu size={20} /> : <ChevronLeft size={20} />}
          </button>
        </div>

        <nav className="flex-1 py-4 flex flex-col px-3 overflow-y-auto custom-scrollbar">
          {!isCollapsed && (
            <div className="mb-3 px-1">
              <div className="relative">
                <Search size={14} className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-500 pointer-events-none" />
                <input
                  type="text"
                  placeholder="Buscar..."
                  value={searchQuery}
                  onChange={e => setSearchQuery(e.target.value)}
                  className="w-full bg-slate-800/50 text-sm text-slate-200 placeholder-slate-500 rounded-lg pl-8 pr-3 py-2 border border-slate-700/50 focus:outline-none focus:border-blue-500/50 focus:bg-slate-800 transition-colors"
                />
              </div>
            </div>
          )}

          {searchQuery.trim() ? (
            <div className="flex flex-col gap-1 mt-1">
              {searchResults.length > 0 ? searchResults.map(item => (
                <a
                  key={item.id}
                  href={`#/${item.id}`}
                  onClick={navLinkClick(item.id, () => setSearchQuery(''))}
                  className={`w-full flex items-center gap-3 px-3 py-2.5 rounded-lg transition-all duration-200 group ${currentPage === item.id ? 'bg-blue-600 text-white shadow-md' : 'text-slate-400 hover:bg-slate-800/50 hover:text-slate-200'}`}
                >
                  <div className={`${currentPage === item.id ? 'text-white' : 'text-slate-400 group-hover:text-blue-400'} transition-colors flex-shrink-0`}>{item.icon}</div>
                  <span className="font-medium whitespace-nowrap text-sm text-left truncate flex-1">{item.label}</span>
                  <Star
                    size={14}
                    onClick={(e) => toggleFavorite(item.id, e)}
                    className={`flex-shrink-0 transition-all ${favorites.includes(item.id) ? 'fill-amber-400 text-amber-400' : 'text-slate-600 opacity-0 group-hover:opacity-100 hover:text-amber-400'}`}
                  />
                </a>
              )) : (
                <p className="text-xs text-slate-500 text-center py-6">Nenhum resultado encontrado.</p>
              )}
            </div>
          ) : (
            <>
              {pinnedItems.length > 0 && (
                <div className="flex flex-col gap-1 mb-1">
                  {pinnedItems.map(item => (
                    <a key={`pin-${item.id}`} href={`#/${item.id}`} onClick={navLinkClick(item.id)} title={isCollapsed ? item.label : undefined} className={`w-full flex items-center ${isCollapsed ? 'justify-center' : 'gap-3'} px-3 py-2.5 rounded-lg transition-all duration-200 group ${currentPage === item.id ? 'bg-blue-600 text-white shadow-md' : 'text-slate-400 hover:bg-slate-800/50 hover:text-slate-200'}`}>
                      <div className={`${currentPage === item.id ? 'text-white' : 'text-slate-400 group-hover:text-blue-400'} transition-colors flex-shrink-0`}>{item.icon}</div>
                      {!isCollapsed && <span className="font-medium whitespace-nowrap text-sm text-left truncate flex-1">{item.label}</span>}
                    </a>
                  ))}
                </div>
              )}

              {favoriteItems.length > 0 && (
                <div className="mb-1">
                  {!isCollapsed ? (
                    <div className="w-full flex items-center px-3 py-2 mt-2">
                      <p className="text-[11px] font-bold text-amber-500 uppercase tracking-wider flex items-center gap-1.5">
                        <Star size={12} className="fill-amber-500 text-amber-500" /> Favoritos
                      </p>
                    </div>
                  ) : <div className="h-px bg-slate-800 my-4 mx-2"></div>}

                  <div className="flex flex-col gap-1 mt-1">
                    {favoriteItems.map((item) => (
                      <a key={`fav-${item.id}`} href={`#/${item.id}`} onClick={navLinkClick(item.id)} title={isCollapsed ? item.label : undefined} className={`w-full flex items-center ${isCollapsed ? 'justify-center' : 'gap-3'} px-3 py-2.5 rounded-lg transition-all duration-200 group ${currentPage === item.id ? 'bg-blue-600 text-white shadow-md' : 'text-slate-400 hover:bg-slate-800/50 hover:text-slate-200'}`}>
                        <div className={`${currentPage === item.id ? 'text-white' : 'text-slate-400 group-hover:text-blue-400'} transition-colors flex-shrink-0`}>{item.icon}</div>
                        {!isCollapsed && <span className="font-medium whitespace-nowrap text-sm text-left truncate flex-1">{item.label}</span>}
                        {!isCollapsed && (
                          <Star
                            size={14}
                            onClick={(e) => toggleFavorite(item.id, e)}
                            className="flex-shrink-0 fill-amber-400 text-amber-400 hover:scale-110 transition-transform"
                          />
                        )}
                      </a>
                    ))}
                  </div>
                </div>
              )}

              {MENU_GROUPS.map((group, groupIndex) => {
                const visibleItems = group.items.filter(item => item.roles.includes(userRole) && !PINNED_TOP_IDS.includes(item.id));
                if (visibleItems.length === 0) return null;

                const isOpen = expandedGroups.includes(group.title);

                return (
                  <div key={groupIndex} className="mb-1">
                    {!isCollapsed ? (
                      <button onClick={() => toggleGroup(group.title)} className="w-full flex items-center justify-between px-3 py-2 mt-2 rounded-lg hover:bg-slate-800/30 transition-colors group">
                        <p className="text-[11px] font-bold text-slate-500 uppercase tracking-wider group-hover:text-slate-300 transition-colors">{group.title}</p>
                        <ChevronDown size={14} className={`text-slate-500 transition-transform duration-300 ${isOpen ? 'rotate-180' : ''}`} />
                      </button>
                    ) : <div className="h-px bg-slate-800 my-4 mx-2"></div>}

                    <div className={`flex flex-col gap-1 overflow-hidden transition-all duration-300 ease-in-out ${!isCollapsed && !isOpen ? 'max-h-0 opacity-0' : 'max-h-[1000px] opacity-100 mt-1'}`}>
                      {visibleItems.map((item) => (
                        <a key={item.id} href={`#/${item.id}`} onClick={navLinkClick(item.id)} title={isCollapsed ? item.label : undefined} className={`w-full flex items-center ${isCollapsed ? 'justify-center' : 'gap-3'} px-3 py-2.5 rounded-lg transition-all duration-200 group ${currentPage === item.id ? 'bg-blue-600 text-white shadow-md' : 'text-slate-400 hover:bg-slate-800/50 hover:text-slate-200'}`}>
                          <div className={`${currentPage === item.id ? 'text-white' : 'text-slate-400 group-hover:text-blue-400'} transition-colors flex-shrink-0`}>{item.icon}</div>
                          {!isCollapsed && <span className="font-medium whitespace-nowrap text-sm text-left truncate flex-1">{item.label}</span>}
                          {!isCollapsed && (
                            <Star
                              size={14}
                              onClick={(e) => toggleFavorite(item.id, e)}
                              className={`flex-shrink-0 transition-all ${favorites.includes(item.id) ? 'fill-amber-400 text-amber-400' : 'text-slate-600 opacity-0 group-hover:opacity-100 hover:text-amber-400'}`}
                            />
                          )}
                        </a>
                      ))}
                    </div>
                  </div>
                );
              })}
            </>
          )}
        </nav>

        <div className="p-4 border-t border-slate-800/50 shrink-0 bg-[#0B1120]">
          <button onClick={handleLogout} className={`flex items-center ${isCollapsed ? 'justify-center' : 'gap-3'} w-full text-slate-400 hover:text-red-400 hover:bg-slate-800/50 p-2.5 rounded-lg transition-colors font-medium`} title="Encerrar Sessão">
            <LogOut size={20} />
            {!isCollapsed && <span>Sair do Sistema</span>}
          </button>
        </div>
      </aside>

      {isSidebarOpen && <div className="fixed inset-0 bg-slate-900/50 z-40 lg:hidden backdrop-blur-sm print:hidden" onClick={() => setIsSidebarOpen(false)} />}

      <main className="flex-1 flex flex-col min-w-0 overflow-hidden altura-tela print:h-auto print:overflow-visible print:w-full print:block">
        <header className="tema-header h-20 bg-white border-b border-slate-200 flex items-center justify-between px-6 lg:px-8 shrink-0 relative z-40 print:hidden shadow-sm">
          {temaSazonal === 'natal' && <LuzesNatal />}

          <div className="flex items-center gap-4">
            <button onClick={() => setIsSidebarOpen(!isSidebarOpen)} className="p-2 hover:bg-slate-50 rounded-xl text-slate-500 lg:hidden">
              <Menu size={24} />
            </button>
            <h2 className="hidden sm:block text-sm font-black text-slate-400 uppercase tracking-[0.2em]">
              {MENU_GROUPS.flatMap(g => g.items).find(i => i.id === currentPage)?.label || 'Painel'}
            </h2>
          </div>

          <div className="flex items-center gap-4 lg:gap-6">

            {/* SELOS DE EXCELÊNCIA DA ESCOLA (ano corrente) */}
            {userRole === 'school_manager' && (
              <SelosTopo userId={session.user.id} onAbrirGaleria={() => setCurrentPage('selos-excelencia')} />
            )}

            {/* NOTIFICAÇÕES (O SINO) */}
            <div className="relative">
              <button onClick={() => setShowDropdown(!showDropdown)} className={`relative p-2.5 rounded-xl transition-all ${unreadCount > 0 ? 'bg-blue-50 text-blue-600' : 'hover:bg-slate-100 text-slate-500'}`}>
                <Bell size={22} strokeWidth={2.5} />
                {unreadCount > 0 && (
                  <span className="absolute -top-1 -right-1 flex h-5 w-5 items-center justify-center rounded-full bg-red-600 text-[10px] font-bold text-white ring-2 ring-white">
                    {unreadCount > 9 ? '9+' : unreadCount}
                  </span>
                )}
              </button>

              {/* DROPDOWN COM 4 TIPOS DE MENSAGENS */}
              {showDropdown && (
                <>
                  <div className="fixed inset-0 z-10" onClick={() => setShowDropdown(false)}></div>
                  <div className="absolute right-0 mt-3 w-80 bg-white rounded-2xl shadow-2xl border border-slate-100 py-3 z-20 animate-in fade-in zoom-in-95 duration-200">
                    <div className="px-4 pb-2 border-b border-slate-50 mb-2 flex items-center justify-between">
                      <p className="text-xs font-black text-slate-400 uppercase tracking-widest">Central de Avisos</p>
                      {unreadCount > 0 && (
                        <button
                          onClick={limparTodasNotificacoes}
                          className="text-[10px] font-bold text-slate-400 hover:text-red-500 uppercase tracking-widest transition-colors"
                        >
                          Limpar
                        </button>
                      )}
                    </div>

                    {unreadCount > 0 ? (
                      <div className="max-h-80 overflow-y-auto custom-scrollbar">
                        {notifications.map(notif => (
                          <div key={notif.id} className="w-full text-left flex items-start gap-4 px-4 py-4 hover:bg-slate-50 border-b border-slate-50 transition-colors last:border-0">

                            {/* ALERTA 1: NOVO CHAMADO (Aparece apenas para Admin) */}
                            {notif.type === 'chamado' ? (
                              <>
                                <div className="w-10 h-10 bg-orange-100 text-orange-600 rounded-xl flex items-center justify-center shrink-0 mt-1">
                                  <Ticket size={20} />
                                </div>
                                <div className="flex-1 cursor-pointer group" onClick={() => markAsRead(notif)}>
                                  <p className="text-sm font-bold text-slate-800 group-hover:text-orange-600 transition-colors">Novo Chamado ({notif.protocolo})</p>
                                  <p className="text-xs text-slate-500 leading-snug mt-0.5">{notif.text}</p>
                                  <p className="mt-2 text-[10px] font-bold text-orange-500 uppercase tracking-widest group-hover:underline">Acessar Chamados &rarr;</p>
                                </div>
                              </>

                            // ALERTA 2: RESPOSTA/CONCLUSÃO DE CHAMADO PARA QUEM ABRIU
                            ) : notif.type === 'chamado_update' ? (
                              <>
                                <div className="w-10 h-10 bg-indigo-100 text-indigo-600 rounded-xl flex items-center justify-center shrink-0 mt-1">
                                  <Ticket size={20} />
                                </div>
                                <div className="flex-1 cursor-pointer group" onClick={() => markAsRead(notif)}>
                                  <p className="text-sm font-bold text-slate-800 group-hover:text-indigo-600 transition-colors">Atualização de Chamado</p>
                                  <p className="text-xs text-slate-500 leading-snug mt-0.5">{notif.text}</p>
                                  <p className="mt-2 text-[10px] font-bold text-indigo-500 uppercase tracking-widest group-hover:underline">Acessar Chamado &rarr;</p>
                                </div>
                              </>

                            // ALERTA 3: CONCLUSÃO DE CHAT
                            ) : notif.type === 'conclusion' ? (
                              <>
                                <div className="w-10 h-10 bg-emerald-100 text-emerald-600 rounded-xl flex items-center justify-center shrink-0 mt-1">
                                  <CheckCircle size={20} />
                                </div>
                                <div className="flex-1">
                                  <p className="text-sm font-bold text-slate-800">Atendimento Finalizado</p>
                                  <p className="text-xs text-slate-500 leading-snug mt-0.5">{notif.text}</p>
                                  <button onClick={() => markAsRead(notif)} className="mt-3 text-[10px] font-bold uppercase tracking-widest bg-emerald-500 hover:bg-emerald-600 text-white px-4 py-1.5 rounded-lg transition-colors shadow-sm">
                                    Tomar Ciência
                                  </button>
                                </div>
                              </>

                            // ALERTA 5: DOCUMENTO PENDENTE DE ASSINATURA
                            ) : notif.type === 'assinatura_pendente' ? (
                              <>
                                <div className="w-10 h-10 bg-indigo-100 text-indigo-600 rounded-xl flex items-center justify-center shrink-0 mt-1">
                                  <FileSignature size={20} />
                                </div>
                                <div className="flex-1 cursor-pointer group" onClick={() => markAsRead(notif)}>
                                  <p className="text-sm font-bold text-slate-800 group-hover:text-indigo-600 transition-colors">Documento Pendente de Assinatura</p>
                                  <p className="text-xs text-slate-500 leading-snug mt-0.5">{notif.text}</p>
                                  <p className="mt-2 text-[10px] font-bold text-indigo-500 uppercase tracking-widest group-hover:underline">Assinar Documento &rarr;</p>
                                </div>
                              </>

                            // ALERTA 4: MENSAGEM COMUM DE CHAT
                            ) : (
                              <>
                                <div className="w-10 h-10 bg-blue-100 text-blue-600 rounded-xl flex items-center justify-center shrink-0 mt-1">
                                  <MessageSquare size={20} />
                                </div>
                                <div className="flex-1 cursor-pointer group" onClick={() => markAsRead(notif)}>
                                  <p className="text-sm font-bold text-slate-800 group-hover:text-blue-600 transition-colors">Novas Mensagens</p>
                                  <p className="text-xs text-slate-500 leading-snug mt-0.5">{notif.text}</p>
                                  <p className="mt-2 text-[10px] font-bold text-blue-500 uppercase tracking-widest group-hover:underline">Acessar Chat &rarr;</p>
                                </div>
                              </>
                            )}
                          </div>
                        ))}
                      </div>
                    ) : (
                      <div className="py-8 text-center">
                        <Bell size={32} className="mx-auto text-slate-200 mb-3" />
                        <p className="text-sm text-slate-400 font-medium">Tudo em dia por aqui!</p>
                      </div>
                    )}
                  </div>
                </>
              )}
            </div>

            {/* AGENDA UNIFICADA — todos os agendamentos (ambientes, carros,
                reuniões, visita técnica, obras, visitas escolares) num só
                calendário. Não aparece para school_manager. */}
            {userRole !== 'school_manager' && (
              <button
                onClick={() => setShowAgenda(true)}
                title="Agenda Unificada"
                className="p-2.5 rounded-xl hover:bg-slate-100 text-slate-500 transition-all"
              >
                <CalendarDays size={22} strokeWidth={2.5} />
              </button>
            )}

            {/* PERFIL DO USUÁRIO */}
            <div className="flex items-center gap-3 pl-4 border-l border-slate-200">
               <div className="text-right hidden sm:block">
                 <p className="text-xs font-black text-slate-900 uppercase truncate max-w-[150px]">
                   {session.user.email?.split('@')[0]}
                 </p>
                 <p className="text-[10px] font-bold text-blue-600 uppercase tracking-widest mt-0.5">
                   {isReadOnlyUser ? 'Chefe de Departamento' :
                    userRole === 'regional_admin' ? 'Administrador' :
                    userRole === 'supervisor' ? 'Supervisor' :
                    userRole === 'dirigente' ? 'Dirigente' : 'Gestor Unidade'}
                 </p>
                 {isReadOnlyUser && (
                   <p className="text-[9px] font-black text-amber-600 uppercase tracking-widest mt-0.5">
                     Somente Leitura
                   </p>
                 )}
               </div>
               <div className="w-10 h-10 bg-slate-100 rounded-full border-2 border-white shadow-sm flex items-center justify-center font-black text-blue-600">
                 {session.user.email?.charAt(0).toUpperCase()}
               </div>
            </div>
          </div>
        </header>

        <div className={`flex-1 overflow-y-auto p-4 md:p-8 ${['visitas-escolares', 'patrimonio-salas', 'inserviveis-ure'].includes(currentPage) ? 'visible-scrollbar' : 'custom-scrollbar'} bg-[#f8fafc] print:p-0 print:bg-white print:overflow-visible print:w-full`}>
          <div className="max-w-7xl mx-auto print:max-w-none print:w-full">
            {renderContent()}
          </div>
        </div>
      </main>

      <a
        href="https://ureguarulhossul.com/biguarulhossulacessopublico"
        target="_blank"
        rel="noopener noreferrer"
        title="Acesso Público - URE Guarulhos Sul"
        className="fixed bottom-6 right-6 z-50 w-16 h-16 rounded-full shadow-xl hover:shadow-2xl transition-all duration-200 hover:scale-110 overflow-hidden print:hidden"
      >
        <img src="/ure-logo.png" alt="URE Guarulhos Sul" className="w-full h-full object-cover" />
      </a>

      {userRole === 'school_manager' && <AssistenteFlutuante />}
    </div>
  );
}
