import { useState, useEffect } from 'react';
import { X, Zap, Send, Loader2, CheckCircle2, ClipboardCheck, Building2 } from 'lucide-react';
import { supabase } from '../lib/supabase';
import { ContatoSolicitanteFields } from './ContatoSolicitanteFields';
import {
  type ContatoSolicitante, CONTATO_VAZIO,
  validarContato, formatarTelefone, registrarContatoEscola,
} from '../lib/contatosEscola';

interface PowerOutageModalProps {
  isOpen: boolean;
  onClose: () => void;
  schoolName: string;
  schoolId: string | null;
  userName: string;
  edpCode: string;
}

interface SchoolOption {
  id: string;
  name: string;
  edp_installation_id: string;
}

export function PowerOutageModal({ isOpen, onClose, schoolName, schoolId, userName, edpCode }: PowerOutageModalProps) {
  const [formData, setFormData] = useState({
    q1_disjuntor: '',
    q2_vizinhanca: '',
    q3_abrangencia: '',
    q3_descricao: '',
    obs: ''
  });

  const [contato, setContato] = useState<ContatoSolicitante>(CONTATO_VAZIO);

  const [loading, setLoading] = useState(false);
  const [sent, setSent] = useState(false);

  // Estados para Admin selecionar escola
  const [schoolsList, setSchoolsList] = useState<SchoolOption[]>([]);
  const [selectedSchoolId, setSelectedSchoolId] = useState<string>(schoolId || '');
  const [selectedSchoolName, setSelectedSchoolName] = useState<string>(schoolName || '');
  const [selectedEdp, setSelectedEdp] = useState<string>(edpCode || '');

  // Busca lista de escolas se for Admin (não tem schoolId fixo)
  useEffect(() => {
    if (isOpen && !schoolId) {
      fetchSchools();
    }
  }, [isOpen, schoolId]);

  // Sincroniza estados se os props mudarem (ex: usuário comum logado)
  useEffect(() => {
    if (schoolId) {
      setSelectedSchoolId(schoolId);
      setSelectedSchoolName(schoolName);
      setSelectedEdp(edpCode);
    }
  }, [schoolId, schoolName, edpCode]);

  async function fetchSchools() {
    try {
      const { data, error } = await (supabase as any)
        .from('schools')
        .select('id, name, edp_installation_id')
        .order('name');
      
      if (error) throw error;
      setSchoolsList(data || []);
    } catch (err) {
      console.error("Erro ao carregar escolas:", err);
    }
  }

  const handleSchoolChange = (e: React.ChangeEvent<HTMLSelectElement>) => {
    const sId = e.target.value;
    setSelectedSchoolId(sId);
    const school = schoolsList.find(s => s.id === sId);
    if (school) {
      setSelectedSchoolName(school.name);
      setSelectedEdp(school.edp_installation_id || 'N/A');
    }
  };

  const formatReport = () => {
    return `1 - Verificou o Disjuntor? O problema foi resolvido? ${formData.q1_disjuntor}
    
2 - Verificou a Vizinhança? O problema foi resolvido? ${formData.q2_vizinhanca}

3 - A falta de energia é apenas no prédio ou na região? ${formData.q3_abrangencia}

4 - Descrição da Situação:
${formData.q3_descricao}

Observações: ${formData.obs.trim() || '—'}`.trim();
  };

  const handleSendNotification = async () => {
    if (!selectedSchoolId) {
      alert("Por favor, selecione uma unidade escolar.");
      return;
    }

    if (!formData.q1_disjuntor || !formData.q2_vizinhanca || !formData.q3_abrangencia || !formData.q3_descricao.trim()) {
      alert("Por favor, responda todas as perguntas do checklist antes de enviar.");
      return;
    }

    const erroContato = validarContato(contato);
    if (erroContato) {
      alert(erroContato);
      return;
    }
    
    setLoading(true);
    try {
      const { data, error } = await supabase.functions.invoke('send-outage-email', {
        body: { 
          type: 'POWER_OUTAGE',
          schoolName: selectedSchoolName,
          schoolId: selectedSchoolId,
          userName,
          data: { 
            notes: formatReport(),
            edpCode: selectedEdp,
            contato: { nome: contato.nome.trim(), cargo: contato.cargo.trim(), telefone: formatarTelefone(contato.telefone) }
          }
        }
      });

      if (error) {
        const msg = data?.error || error.message || "Erro desconhecido no servidor.";
        throw new Error(msg);
      }

      // Salva o contato no cadastro da escola (sem duplicar). Não bloqueia
      // a notificação, que já foi enviada.
      try {
        await registrarContatoEscola(selectedSchoolId, contato, 'POWER_OUTAGE');
      } catch (err) {
        console.error('Erro ao salvar contato da escola:', err);
      }

      setSent(true);
      setTimeout(() => {
        onClose();
        setSent(false);
        setFormData({ q1_disjuntor: '', q2_vizinhanca: '', q3_abrangencia: '', q3_descricao: '', obs: '' });
        setContato(CONTATO_VAZIO);
      }, 3000);
    } catch (error: any) {
      alert("ERRO NO ENVIO:\n" + error.message);
    } finally {
      setLoading(false);
    }
  };

  if (!isOpen) return null;

  return (
    <div className="fixed inset-0 z-[100] flex items-center justify-center bg-slate-900/70 backdrop-blur-sm p-4">
      <div className="bg-white rounded-[2.5rem] w-full max-w-2xl shadow-2xl overflow-hidden border border-white animate-in zoom-in-95 duration-200">
        
        <div className="p-8 border-b border-slate-100 flex justify-between items-center bg-slate-900 text-white">
          <div className="flex items-center gap-4">
            <div className="w-12 h-12 bg-amber-400 rounded-2xl flex items-center justify-center text-slate-900 shadow-lg shadow-amber-500/20">
              <Zap size={24} />
            </div>
            <div>
              <h2 className="text-xl font-black uppercase tracking-tight">Queda de Energia</h2>
              <p className="text-[10px] text-amber-400 font-bold uppercase tracking-widest mt-1">Protocolo SEOM - Manutenção</p>
            </div>
          </div>
          <button onClick={onClose} className="p-2 hover:bg-white/10 rounded-full text-slate-400"><X size={24} /></button>
        </div>

        <div className="p-8 space-y-6 max-h-[75vh] overflow-y-auto custom-scrollbar">
          {sent ? (
            <div className="py-12 text-center space-y-4 animate-in fade-in">
              <div className="w-20 h-20 bg-emerald-100 text-emerald-600 rounded-full flex items-center justify-center mx-auto animate-bounce"><CheckCircle2 size={40} /></div>
              <h3 className="text-2xl font-black text-slate-800 tracking-tight">Notificação Enviada!</h3>
              <p className="text-slate-500 font-medium px-10">O chamado foi registrado com sucesso nas estatísticas da unidade.</p>
            </div>
          ) : (
            <>
              {/* Seletor de Escola para Admin */}
              {!schoolId && (
                <div className="p-6 bg-slate-50 rounded-3xl border-2 border-slate-100">
                  <label className="text-[10px] font-black text-slate-400 uppercase tracking-widest ml-1 mb-2 block flex items-center gap-2">
                    <Building2 size={12}/> Selecione a Unidade Escolar
                  </label>
                  <select 
                    required 
                    className="w-full p-4 rounded-2xl border-2 border-slate-200 font-bold text-slate-700 focus:border-amber-500 outline-none transition-all"
                    value={selectedSchoolId}
                    onChange={handleSchoolChange}
                  >
                    <option value="">-- Selecione na lista --</option>
                    {schoolsList.map(s => <option key={s.id} value={s.id}>{s.name}</option>)}
                  </select>
                </div>
              )}

              <div className="flex flex-col md:flex-row gap-4">
                <div className="flex-1 bg-slate-50 p-4 rounded-2xl border border-slate-100">
                  <p className="text-[10px] font-black text-slate-400 uppercase mb-1">Unidade Escolar</p>
                  <p className="text-[13px] font-bold text-slate-700 truncate uppercase">{selectedSchoolName || 'Nenhuma selecionada'}</p>
                </div>
                <div className="w-full md:w-48 bg-amber-50 p-4 rounded-2xl border border-amber-100 text-center">
                  <p className="text-[10px] font-black text-amber-600 uppercase mb-1">Instalação EDP</p>
                  <p className="text-[13px] font-bold text-slate-700 font-mono">{selectedEdp || '---'}</p>
                </div>
              </div>

              <div className="space-y-5">
                <div className="flex items-center gap-2 text-slate-800 font-black uppercase text-[10px] tracking-[0.2em] mb-2">
                  <ClipboardCheck size={14} className="text-amber-500" /> Checklist Obrigatório
                </div>

                <div className="space-y-4">
                  <QuestionCard 
                    number="1"
                    title="Verifique o Disjuntor"
                    desc="O disjuntor caiu? Desligue e ligue-o novamente. O problema foi resolvido?"
                    value={formData.q1_disjuntor}
                    onChange={(v: string) => setFormData({...formData, q1_disjuntor: v})}
                  />
                  <QuestionCard 
                    number="2"
                    title="Verifique a Vizinhança"
                    desc="Postes da rua e vizinhos também estão sem luz? O problema foi resolvido?"
                    value={formData.q2_vizinhanca}
                    onChange={(v: string) => setFormData({...formData, q2_vizinhanca: v})}
                  />
                  <QuestionCard
                    number="3"
                    title="Abrangência da Falta"
                    desc="A falta de energia é apenas no prédio da escola ou atinge a região (rua/bairro)?"
                    options={[
                      { value: 'APENAS NO PRÉDIO', label: 'APENAS NO PRÉDIO', active: 'bg-blue-600 border-blue-600 text-white' },
                      { value: 'NA REGIÃO', label: 'NA REGIÃO', active: 'bg-amber-500 border-amber-500 text-white' },
                    ]}
                    value={formData.q3_abrangencia}
                    onChange={(v: string) => setFormData({...formData, q3_abrangencia: v})}
                  />
                  <div className="space-y-2">
                    <label className="text-[10px] font-black text-slate-500 uppercase ml-1">4 - Descrição da Situação:</label>
                    <textarea 
                      className="w-full p-4 bg-slate-50 border-2 border-slate-100 rounded-2xl focus:border-amber-500 focus:bg-white outline-none transition-all text-sm font-medium min-h-[120px]"
                      placeholder="Descreva detalhes do ocorrido..."
                      value={formData.q3_descricao}
                      onChange={(e) => setFormData({...formData, q3_descricao: e.target.value})}
                    />
                  </div>
                  <div className="space-y-2">
                    <label className="text-[10px] font-black text-slate-500 uppercase ml-1">Observações (opcional)</label>
                    <textarea
                      rows={3}
                      maxLength={1000}
                      className="w-full p-4 bg-slate-50 border-2 border-slate-100 rounded-2xl focus:border-amber-500 focus:bg-white outline-none transition-all text-sm font-medium resize-y"
                      placeholder="Algo mais que a Regional precise saber?"
                      value={formData.obs}
                      onChange={(e) => setFormData({...formData, obs: e.target.value})}
                    />
                  </div>
                </div>
              </div>

              {selectedSchoolId && (
                <ContatoSolicitanteFields schoolId={selectedSchoolId} value={contato} onChange={setContato} accent="amber" />
              )}

              <div className="pt-4">
                <button onClick={handleSendNotification} disabled={loading} className="w-full py-4 bg-slate-900 text-white rounded-2xl font-black shadow-lg hover:bg-black flex items-center justify-center gap-3 transition-all active:scale-95 disabled:opacity-50">
                  {loading ? <><Loader2 className="animate-spin" size={20} /> ENVIANDO...</> : <><Send size={20} /> ENVIAR NOTIFICAÇÃO POR E-MAIL</>}
                </button>
              </div>
            </>
          )}
        </div>
      </div>
    </div>
  );
}

type OpcaoResposta = { value: string; label: string; active: string };

const OPCOES_SIM_NAO: OpcaoResposta[] = [
  { value: 'SIM', label: 'SIM', active: 'bg-blue-600 border-blue-600 text-white' },
  { value: 'NÃO', label: 'NÃO', active: 'bg-red-500 border-red-500 text-white' },
];

function QuestionCard({ number, title, desc, value, onChange, options = OPCOES_SIM_NAO }: { number: string, title: string, desc: string, value: string, onChange: (v: string) => void, options?: OpcaoResposta[] }) {
  return (
    <div className="p-5 bg-slate-50 rounded-2xl border border-slate-100 space-y-3">
      <div className="flex items-start gap-3">
        <span className="w-6 h-6 bg-slate-900 text-white rounded-lg flex items-center justify-center text-[10px] font-black shrink-0">{number}</span>
        <div>
          <p className="text-sm font-black text-slate-800 uppercase leading-none mb-1">{title}</p>
          <p className="text-xs text-slate-500 font-medium leading-relaxed">{desc}</p>
        </div>
      </div>
      <div className="flex flex-wrap gap-2 pl-9">
        {options.map(o => (
          <button key={o.value} type="button" onClick={() => onChange(o.value)} className={`px-6 py-2 rounded-xl text-[10px] font-black border-2 transition-all ${value === o.value ? o.active : 'bg-white border-slate-200 text-slate-400'}`}>{o.label}</button>
        ))}
      </div>
    </div>
  );
}