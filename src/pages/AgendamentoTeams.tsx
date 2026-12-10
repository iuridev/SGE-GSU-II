import { useEffect, useMemo, useState } from 'react';
import { supabase } from '../lib/supabase';
import { resolveViewRole, isReadOnlyRole } from '../lib/roles';
import {
  Video, CalendarClock, Clock, CheckCircle2, XCircle, RefreshCw, Trash2, Plus,
  Loader2, X, Phone, User, ExternalLink, CalendarPlus, Building2, Ban, Info,
} from 'lucide-react';

// Agendamento de atendimento via Teams (SEOM/SEFISC). Tabelas
// teams_disponibilidades (horários abertos pela regional) e teams_agendamentos
// (solicitações das escolas). Regras de permissão e de horário livre ficam no
// banco (RLS + trigger + índice único) — ver migration 20261210020000.

type Setor = 'SEOM' | 'SEFISC';
type StatusAg = 'PENDENTE' | 'DEFERIDO' | 'INDEFERIDO' | 'CANCELADO';

interface Disponibilidade {
  id: string;
  setor: Setor;
  inicio: string;
  fim: string;
  ativo: boolean;
}

interface Agendamento {
  id: string;
  created_at: string;
  school_id: string;
  solicitante_nome: string | null;
  contato_nome: string;
  contato_telefone: string;
  disponibilidade_id: string;
  setor: Setor;
  inicio: string;
  fim: string;
  assunto: string;
  status: StatusAg;
  resposta: string | null;
  link_teams: string | null;
  remarcado_de: string | null;
  analisado_por_nome: string | null;
  analisado_em: string | null;
  schools?: { name: string } | null;
}

const SETORES: Setor[] = ['SEOM', 'SEFISC'];

const STATUS_INFO: Record<StatusAg, { label: string; cls: string }> = {
  PENDENTE: { label: 'Aguardando análise', cls: 'bg-amber-50 text-amber-700 border-amber-200' },
  DEFERIDO: { label: 'Confirmado', cls: 'bg-emerald-50 text-emerald-700 border-emerald-200' },
  INDEFERIDO: { label: 'Indeferido', cls: 'bg-red-50 text-red-700 border-red-200' },
  CANCELADO: { label: 'Cancelado', cls: 'bg-slate-100 text-slate-500 border-slate-200' },
};

const DIAS_SEMANA = ['Dom', 'Seg', 'Ter', 'Qua', 'Qui', 'Sex', 'Sáb'];

const fmtDia = (iso: string) => new Date(iso).toLocaleDateString('pt-BR', { weekday: 'long', day: '2-digit', month: '2-digit', year: 'numeric' });
const fmtHora = (iso: string) => new Date(iso).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' });
const fmtDataHora = (iso: string) => `${new Date(iso).toLocaleDateString('pt-BR')} ${fmtHora(iso)}`;
const chaveDia = (iso: string) => new Date(iso).toLocaleDateString('en-CA');
const hojeIso = () => new Date().toLocaleDateString('en-CA');

function agruparPorDia<T extends { inicio: string }>(lista: T[]): [string, T[]][] {
  const mapa = new Map<string, T[]>();
  for (const item of lista) {
    const k = chaveDia(item.inicio);
    if (!mapa.has(k)) mapa.set(k, []);
    mapa.get(k)!.push(item);
  }
  return Array.from(mapa.entries());
}

function mensagemErro(e: any): string {
  if (e?.code === '23505') return 'Esse horário acabou de ser reservado por outra escola. Escolha outro.';
  return e?.message || String(e);
}

function linkValido(url: string): string {
  const u = url.trim();
  if (!u) return '';
  return /^https?:\/\//i.test(u) ? u : `https://${u}`;
}

export default function AgendamentoTeams() {
  const [loading, setLoading] = useState(true);
  const [role, setRole] = useState('');
  const [readOnly, setReadOnly] = useState(false);
  const [userId, setUserId] = useState('');
  const [userNome, setUserNome] = useState('');
  const [schoolId, setSchoolId] = useState<string | null>(null);
  const [schoolNome, setSchoolNome] = useState('');

  const [disponibilidades, setDisponibilidades] = useState<Disponibilidade[]>([]);
  const [ocupados, setOcupados] = useState<Set<string>>(new Set());
  const [agendamentos, setAgendamentos] = useState<Agendamento[]>([]);
  const [erro, setErro] = useState<string | null>(null);

  const isAdmin = role === 'regional_admin';
  const podeEscrever = !readOnly;

  useEffect(() => { carregar(); }, []);

  async function carregar() {
    setLoading(true);
    setErro(null);
    try {
      const { data: { user } } = await supabase.auth.getUser();
      if (!user) return;
      const { data: profile } = await (supabase as any).from('profiles').select('role, school_id, full_name').eq('id', user.id).single();
      const r = resolveViewRole(profile?.role || '');
      setRole(r);
      setReadOnly(isReadOnlyRole(profile?.role || ''));
      setUserId(user.id);
      setUserNome(profile?.full_name || user.email || '');
      setSchoolId(profile?.school_id || null);
      if (r === 'school_manager' && profile?.school_id) {
        const { data: esc } = await (supabase as any).from('schools').select('name').eq('id', profile.school_id).single();
        setSchoolNome(esc?.name || '');
      }
      await recarregarDados();
    } catch (e) {
      setErro(mensagemErro(e));
    } finally {
      setLoading(false);
    }
  }

  async function recarregarDados() {
    const desde = new Date(Date.now() - 86400000).toISOString();
    const [disp, ocup, ag] = await Promise.all([
      (supabase as any).from('teams_disponibilidades').select('id, setor, inicio, fim, ativo').gte('inicio', desde).order('inicio'),
      (supabase as any).rpc('teams_horarios_ocupados'),
      (supabase as any).from('teams_agendamentos').select('*, schools(name)').order('inicio', { ascending: false }).limit(1000),
    ]);
    if (disp.error) throw disp.error;
    if (ag.error) throw ag.error;
    setDisponibilidades(disp.data || []);
    // setof uuid pode vir como ["id", ...] ou [{ teams_horarios_ocupados: "id" }].
    setOcupados(new Set<string>(((ocup.data || []) as unknown[]).map(x =>
      typeof x === 'string' ? x : String(Object.values(x as Record<string, unknown>)[0]))));
    setAgendamentos(ag.data || []);
  }

  if (loading) {
    return <div className="flex items-center justify-center py-24"><Loader2 className="animate-spin text-indigo-500" size={28} /></div>;
  }

  return (
    <div className="min-h-screen bg-slate-50/80 pb-16">
      <div className="bg-white border-b border-slate-200/80 shadow-sm mb-6">
        <div className="px-4 sm:px-6 py-4 flex items-center gap-3">
          <div className="w-10 h-10 bg-gradient-to-br from-indigo-500 to-violet-600 rounded-xl flex items-center justify-center shadow-lg shadow-indigo-200 shrink-0">
            <Video size={20} className="text-white" />
          </div>
          <div>
            <h1 className="text-lg font-bold text-slate-900 leading-tight tracking-tight">Agendamento de Atendimento via Teams</h1>
            <p className="text-xs text-slate-400 font-medium">
              {isAdmin ? 'Horários disponíveis e análise das solicitações — SEOM / SEFISC' : `SEOM / SEFISC${schoolNome ? ` — ${schoolNome}` : ''}`}
            </p>
          </div>
        </div>
      </div>

      <div className="px-4 sm:px-6 space-y-6">
        {erro && (
          <div className="p-3 rounded-xl bg-red-50 border border-red-100 text-sm text-red-700 flex items-start gap-2">
            <XCircle size={16} className="mt-0.5 shrink-0" /> {erro}
          </div>
        )}

        {isAdmin ? (
          <VisaoAdmin
            disponibilidades={disponibilidades}
            agendamentos={agendamentos}
            podeEscrever={podeEscrever}
            userId={userId}
            userNome={userNome}
            recarregar={recarregarDados}
          />
        ) : role === 'school_manager' && schoolId ? (
          <VisaoEscola
            schoolId={schoolId}
            userNome={userNome}
            disponibilidades={disponibilidades}
            ocupados={ocupados}
            agendamentos={agendamentos}
            recarregar={recarregarDados}
          />
        ) : (
          <p className="text-sm text-slate-500 bg-white rounded-2xl border border-slate-100 p-6 text-center">
            Página disponível para gestores de escola (solicitar) e administração regional (analisar).
          </p>
        )}
      </div>
    </div>
  );
}

// ─────────────────────────────────────────────────────────────────────────────
// Escola
// ─────────────────────────────────────────────────────────────────────────────

function VisaoEscola({ schoolId, userNome, disponibilidades, ocupados, agendamentos, recarregar }: {
  schoolId: string;
  userNome: string;
  disponibilidades: Disponibilidade[];
  ocupados: Set<string>;
  agendamentos: Agendamento[];
  recarregar: () => Promise<void>;
}) {
  const [setor, setSetor] = useState<Setor | null>(null);
  const [slot, setSlot] = useState<Disponibilidade | null>(null);
  const [assunto, setAssunto] = useState('');
  const [contatoNome, setContatoNome] = useState(userNome);
  const [telefone, setTelefone] = useState('');
  const [salvando, setSalvando] = useState(false);
  const [msg, setMsg] = useState<{ tipo: 'ok' | 'erro'; texto: string } | null>(null);
  const [cancelando, setCancelando] = useState<string | null>(null);

  const livres = useMemo(() => {
    const agora = Date.now();
    return disponibilidades.filter(d => d.ativo && d.setor === setor && new Date(d.inicio).getTime() > agora && !ocupados.has(d.id));
  }, [disponibilidades, ocupados, setor]);

  const meus = useMemo(() => agendamentos.filter(a => a.school_id === schoolId), [agendamentos, schoolId]);
  const agora = Date.now();
  const proximos = meus.filter(a => (a.status === 'PENDENTE' || a.status === 'DEFERIDO') && new Date(a.fim).getTime() > agora)
    .slice().sort((a, b) => a.inicio.localeCompare(b.inicio));
  const historico = meus.filter(a => !proximos.includes(a));

  async function solicitar(e: React.FormEvent) {
    e.preventDefault();
    if (!slot) return;
    if (!assunto.trim() || !contatoNome.trim() || !telefone.trim()) {
      setMsg({ tipo: 'erro', texto: 'Preencha o assunto, o nome e o telefone de contato.' });
      return;
    }
    setSalvando(true);
    setMsg(null);
    const { data: criado, error } = await (supabase as any).from('teams_agendamentos').insert([{
      school_id: schoolId,
      solicitante_nome: userNome,
      contato_nome: contatoNome.trim(),
      contato_telefone: telefone.trim(),
      disponibilidade_id: slot.id,
      setor: slot.setor,
      inicio: slot.inicio,
      fim: slot.fim,
      assunto: assunto.trim(),
    }]).select('id').single();
    setSalvando(false);
    if (error) {
      setMsg({ tipo: 'erro', texto: mensagemErro(error) });
      await recarregar();
      setSlot(null);
      return;
    }
    // Avisa o setor por e-mail. Falha no e-mail não desfaz a solicitação: ela
    // já aparece na página da regional.
    if (criado?.id) {
      supabase.functions.invoke('send-outage-email', {
        body: { type: 'TEAMS_AGENDAMENTO', data: { agendamentoId: criado.id } },
      }).then(({ error: errEmail }) => {
        if (errEmail) console.error('Falha ao enviar e-mail do agendamento Teams:', errEmail);
      });
    }
    setMsg({ tipo: 'ok', texto: `Solicitação enviada para ${fmtDia(slot.inicio)}, às ${fmtHora(slot.inicio)}. A regional vai analisar e confirmar, ou propor outra data.` });
    setSlot(null);
    setAssunto('');
    await recarregar();
  }

  async function cancelar(a: Agendamento) {
    if (!confirm(`Cancelar o atendimento com a ${a.setor} em ${fmtDataHora(a.inicio)}?`)) return;
    setCancelando(a.id);
    const { error } = await (supabase as any).from('teams_agendamentos').update({ status: 'CANCELADO' }).eq('id', a.id);
    setCancelando(null);
    if (error) { alert('Erro ao cancelar: ' + mensagemErro(error)); return; }
    await recarregar();
  }

  return (
    <>
      <div className="bg-white rounded-2xl border border-slate-100 shadow-sm p-5 space-y-5">
        <div>
          <h3 className="text-sm font-bold text-slate-800 flex items-center gap-2"><CalendarPlus size={17} className="text-indigo-500" /> Solicitar atendimento</h3>
          <p className="text-xs text-slate-400 mt-1">Escolha o setor e um dos horários disponíveis. O atendimento só fica confirmado depois da análise da regional, que pode propor outra data.</p>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          {SETORES.map(s => (
            <button
              key={s}
              type="button"
              onClick={() => { setSetor(s); setSlot(null); setMsg(null); }}
              className={`p-4 rounded-xl border-2 text-left transition-all ${setor === s ? 'border-indigo-600 bg-indigo-50' : 'border-slate-100 bg-slate-50 hover:border-slate-200'}`}
            >
              <p className={`text-sm font-bold ${setor === s ? 'text-indigo-700' : 'text-slate-700'}`}>Atendimento com a {s}</p>
            </button>
          ))}
        </div>

        {msg && (
          <div className={`p-3 rounded-xl text-sm flex items-start gap-2 ${msg.tipo === 'ok' ? 'bg-emerald-50 border border-emerald-100 text-emerald-700' : 'bg-red-50 border border-red-100 text-red-700'}`}>
            {msg.tipo === 'ok' ? <CheckCircle2 size={16} className="mt-0.5 shrink-0" /> : <XCircle size={16} className="mt-0.5 shrink-0" />}
            {msg.texto}
          </div>
        )}

        {setor && (
          livres.length === 0 ? (
            <p className="text-sm text-slate-400 text-center py-6">Nenhum horário disponível com a {setor} no momento. Tente novamente mais tarde.</p>
          ) : (
            <div className="space-y-3">
              {agruparPorDia(livres).map(([dia, slots]) => (
                <div key={dia}>
                  <p className="text-xs font-bold text-slate-500 uppercase tracking-wide mb-1.5">{fmtDia(slots[0].inicio)}</p>
                  <div className="flex flex-wrap gap-2">
                    {slots.map(s => (
                      <button
                        key={s.id}
                        type="button"
                        onClick={() => { setSlot(s); setMsg(null); }}
                        className={`px-3 py-2 rounded-lg text-sm font-semibold border transition-all ${slot?.id === s.id ? 'bg-indigo-600 border-indigo-600 text-white shadow' : 'bg-white border-slate-200 text-slate-700 hover:border-indigo-300'}`}
                      >
                        {fmtHora(s.inicio)} – {fmtHora(s.fim)}
                      </button>
                    ))}
                  </div>
                </div>
              ))}
            </div>
          )
        )}

        {slot && (
          <form onSubmit={solicitar} className="p-4 rounded-xl bg-indigo-50/60 border border-indigo-100 space-y-3">
            <p className="text-sm font-semibold text-indigo-800">
              {slot.setor} · {fmtDia(slot.inicio)} · {fmtHora(slot.inicio)} – {fmtHora(slot.fim)}
            </p>
            <div className="space-y-1.5">
              <label className="text-xs font-semibold text-slate-500 uppercase tracking-wider">Assunto do atendimento *</label>
              <textarea
                rows={3}
                className="w-full px-3 py-2 bg-white border border-slate-200 rounded-lg text-sm outline-none focus:border-indigo-400"
                placeholder="Descreva o que a escola precisa tratar"
                value={assunto}
                onChange={e => setAssunto(e.target.value)}
              />
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div className="space-y-1.5">
                <label className="text-xs font-semibold text-slate-500 uppercase tracking-wider">Quem vai participar *</label>
                <input className="w-full p-2.5 bg-white border border-slate-200 rounded-lg text-sm outline-none focus:border-indigo-400" value={contatoNome} onChange={e => setContatoNome(e.target.value)} />
              </div>
              <div className="space-y-1.5">
                <label className="text-xs font-semibold text-slate-500 uppercase tracking-wider">Telefone de contato *</label>
                <input className="w-full p-2.5 bg-white border border-slate-200 rounded-lg text-sm outline-none focus:border-indigo-400" placeholder="(11) 90000-0000" value={telefone} onChange={e => setTelefone(e.target.value)} />
              </div>
            </div>
            <div className="flex justify-end gap-2">
              <button type="button" onClick={() => setSlot(null)} className="px-4 py-2 text-sm font-semibold rounded-lg text-slate-600 hover:bg-white">Voltar</button>
              <button type="submit" disabled={salvando} className="inline-flex items-center gap-2 px-4 py-2 text-sm font-semibold rounded-lg bg-indigo-600 text-white hover:bg-indigo-700 disabled:opacity-60">
                {salvando ? <Loader2 size={15} className="animate-spin" /> : <CalendarClock size={15} />} Solicitar agendamento
              </button>
            </div>
          </form>
        )}
      </div>

      <div className="bg-white rounded-2xl border border-slate-100 shadow-sm p-5">
        <h3 className="text-sm font-bold text-slate-800 mb-3">Meus agendamentos</h3>
        {proximos.length === 0 && historico.length === 0 ? (
          <p className="text-sm text-slate-400 text-center py-4">Nenhuma solicitação ainda.</p>
        ) : (
          <div className="space-y-2">
            {[...proximos, ...historico].map(a => (
              <CartaoAgendamento key={a.id} a={a}>
                {(a.status === 'PENDENTE' || a.status === 'DEFERIDO') && new Date(a.inicio).getTime() > Date.now() && (
                  <button
                    type="button"
                    onClick={() => cancelar(a)}
                    disabled={cancelando === a.id}
                    className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-semibold text-slate-500 hover:text-red-600 hover:bg-red-50 rounded-lg disabled:opacity-50"
                  >
                    {cancelando === a.id ? <Loader2 size={13} className="animate-spin" /> : <Ban size={13} />} Cancelar
                  </button>
                )}
              </CartaoAgendamento>
            ))}
          </div>
        )}
      </div>
    </>
  );
}

function CartaoAgendamento({ a, mostrarEscola, children }: { a: Agendamento; mostrarEscola?: boolean; children?: React.ReactNode }) {
  const st = STATUS_INFO[a.status];
  return (
    <div className="p-3.5 rounded-xl border border-slate-100 bg-slate-50/60">
      <div className="flex flex-col sm:flex-row sm:items-start gap-3">
        <div className="flex-1 min-w-0 space-y-1">
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-xs font-bold px-2 py-0.5 rounded-md bg-indigo-100 text-indigo-700">{a.setor}</span>
            {mostrarEscola && (
              <span className="text-xs font-bold text-slate-700 flex items-center gap-1"><Building2 size={12} className="text-slate-400" />{a.schools?.name || 'Escola'}</span>
            )}
            <span className="text-xs font-semibold text-slate-700 flex items-center gap-1">
              <Clock size={12} className="text-slate-400" /> {fmtDia(a.inicio)}, {fmtHora(a.inicio)} – {fmtHora(a.fim)}
            </span>
            <span className={`text-[11px] font-semibold px-2 py-0.5 rounded-full border ${st.cls}`}>{st.label}</span>
          </div>
          <p className="text-sm text-slate-700 whitespace-pre-line">{a.assunto}</p>
          <p className="text-[11px] text-slate-400 flex flex-wrap gap-x-3">
            <span className="flex items-center gap-1"><User size={11} /> {a.contato_nome}</span>
            <span className="flex items-center gap-1"><Phone size={11} /> {a.contato_telefone}</span>
            <span>solicitado em {fmtDataHora(a.created_at)}</span>
          </p>
          {a.remarcado_de && (
            <p className="text-xs text-amber-700 flex items-center gap-1">
              <RefreshCw size={12} /> Remarcado pela regional (horário original: {fmtDataHora(a.remarcado_de)})
            </p>
          )}
          {a.resposta && (
            <p className="text-xs text-slate-600 bg-white border border-slate-100 rounded-lg px-2.5 py-1.5">
              <strong>Regional:</strong> {a.resposta}
            </p>
          )}
          {a.status === 'DEFERIDO' && a.link_teams && (
            <a href={a.link_teams} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 text-xs font-semibold text-indigo-600 hover:underline">
              <ExternalLink size={12} /> Entrar na reunião do Teams
            </a>
          )}
        </div>
        {children && <div className="flex flex-wrap gap-1 sm:shrink-0">{children}</div>}
      </div>
    </div>
  );
}

// ─────────────────────────────────────────────────────────────────────────────
// Regional
// ─────────────────────────────────────────────────────────────────────────────

type Acao = { tipo: 'deferir' | 'indeferir' | 'remarcar' | 'cancelar'; ag: Agendamento };

function VisaoAdmin({ disponibilidades, agendamentos, podeEscrever, userId, userNome, recarregar }: {
  disponibilidades: Disponibilidade[];
  agendamentos: Agendamento[];
  podeEscrever: boolean;
  userId: string;
  userNome: string;
  recarregar: () => Promise<void>;
}) {
  const [aba, setAba] = useState<'solicitacoes' | 'horarios'>('solicitacoes');
  const [filtro, setFiltro] = useState<'pendentes' | 'confirmados' | 'todos'>('pendentes');
  const [filtroSetor, setFiltroSetor] = useState<'' | Setor>('');
  const [acao, setAcao] = useState<Acao | null>(null);

  const agora = Date.now();
  const pendentes = agendamentos.filter(a => a.status === 'PENDENTE').slice().sort((a, b) => a.inicio.localeCompare(b.inicio));
  const confirmados = agendamentos.filter(a => a.status === 'DEFERIDO' && new Date(a.fim).getTime() > agora).slice().sort((a, b) => a.inicio.localeCompare(b.inicio));
  const listaBase = filtro === 'pendentes' ? pendentes : filtro === 'confirmados' ? confirmados : agendamentos;
  const lista = filtroSetor ? listaBase.filter(a => a.setor === filtroSetor) : listaBase;

  return (
    <>
      <div className="flex gap-2">
        {([
          ['solicitacoes', `Solicitações${pendentes.length ? ` (${pendentes.length} pendente${pendentes.length !== 1 ? 's' : ''})` : ''}`],
          ['horarios', 'Horários disponíveis'],
        ] as const).map(([id, label]) => (
          <button
            key={id}
            type="button"
            onClick={() => setAba(id)}
            className={`px-4 py-2 rounded-xl text-sm font-semibold transition-all ${aba === id ? 'bg-indigo-600 text-white shadow-md shadow-indigo-200' : 'bg-white text-slate-600 border border-slate-200 hover:bg-slate-50'}`}
          >
            {label}
          </button>
        ))}
      </div>

      {aba === 'solicitacoes' ? (
        <div className="bg-white rounded-2xl border border-slate-100 shadow-sm p-5 space-y-4">
          <div className="flex flex-wrap items-center gap-2">
            {([
              ['pendentes', `Aguardando análise (${pendentes.length})`],
              ['confirmados', `Confirmados — próximos (${confirmados.length})`],
              ['todos', 'Todos'],
            ] as const).map(([id, label]) => (
              <button
                key={id}
                type="button"
                onClick={() => setFiltro(id)}
                className={`px-3 py-1.5 rounded-lg text-xs font-semibold border ${filtro === id ? 'bg-slate-900 text-white border-slate-900' : 'bg-white text-slate-500 border-slate-200 hover:border-slate-300'}`}
              >
                {label}
              </button>
            ))}
            <select
              className="ml-auto p-1.5 text-xs border border-slate-200 rounded-lg bg-white text-slate-600"
              value={filtroSetor}
              onChange={e => setFiltroSetor(e.target.value as '' | Setor)}
            >
              <option value="">SEOM e SEFISC</option>
              <option value="SEOM">SEOM</option>
              <option value="SEFISC">SEFISC</option>
            </select>
          </div>

          {lista.length === 0 ? (
            <p className="text-sm text-slate-400 text-center py-6">Nenhuma solicitação nesta lista.</p>
          ) : (
            <div className="space-y-2">
              {lista.map(a => (
                <CartaoAgendamento key={a.id} a={a} mostrarEscola>
                  {podeEscrever && a.status === 'PENDENTE' && (
                    <>
                      <BotaoAcao onClick={() => setAcao({ tipo: 'deferir', ag: a })} cls="text-emerald-700 hover:bg-emerald-50" icon={<CheckCircle2 size={13} />}>Deferir</BotaoAcao>
                      <BotaoAcao onClick={() => setAcao({ tipo: 'remarcar', ag: a })} cls="text-amber-700 hover:bg-amber-50" icon={<RefreshCw size={13} />}>Remarcar</BotaoAcao>
                      <BotaoAcao onClick={() => setAcao({ tipo: 'indeferir', ag: a })} cls="text-red-600 hover:bg-red-50" icon={<XCircle size={13} />}>Indeferir</BotaoAcao>
                    </>
                  )}
                  {podeEscrever && a.status === 'DEFERIDO' && new Date(a.fim).getTime() > agora && (
                    <>
                      <BotaoAcao onClick={() => setAcao({ tipo: 'deferir', ag: a })} cls="text-indigo-600 hover:bg-indigo-50" icon={<Video size={13} />}>Link / obs.</BotaoAcao>
                      <BotaoAcao onClick={() => setAcao({ tipo: 'remarcar', ag: a })} cls="text-amber-700 hover:bg-amber-50" icon={<RefreshCw size={13} />}>Remarcar</BotaoAcao>
                      <BotaoAcao onClick={() => setAcao({ tipo: 'cancelar', ag: a })} cls="text-slate-500 hover:bg-slate-100" icon={<Ban size={13} />}>Cancelar</BotaoAcao>
                    </>
                  )}
                </CartaoAgendamento>
              ))}
            </div>
          )}
        </div>
      ) : (
        <GestaoHorarios disponibilidades={disponibilidades} agendamentos={agendamentos} podeEscrever={podeEscrever} userId={userId} recarregar={recarregar} />
      )}

      {acao && (
        <ModalAcao
          acao={acao}
          disponibilidades={disponibilidades}
          agendamentos={agendamentos}
          userId={userId}
          userNome={userNome}
          onClose={() => setAcao(null)}
          onDone={async () => { setAcao(null); await recarregar(); }}
        />
      )}
    </>
  );
}

function BotaoAcao({ onClick, cls, icon, children }: { onClick: () => void; cls: string; icon: React.ReactNode; children: React.ReactNode }) {
  return (
    <button type="button" onClick={onClick} className={`inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-semibold rounded-lg transition-all ${cls}`}>
      {icon} {children}
    </button>
  );
}

function ModalAcao({ acao, disponibilidades, agendamentos, userId, userNome, onClose, onDone }: {
  acao: Acao;
  disponibilidades: Disponibilidade[];
  agendamentos: Agendamento[];
  userId: string;
  userNome: string;
  onClose: () => void;
  onDone: () => Promise<void>;
}) {
  const { tipo, ag } = acao;
  const [resposta, setResposta] = useState(tipo === 'deferir' ? (ag.resposta || '') : '');
  const [link, setLink] = useState(ag.link_teams || '');
  const [slotId, setSlotId] = useState('');
  const [novoDia, setNovoDia] = useState('');
  const [novoIni, setNovoIni] = useState('');
  const [novoFim, setNovoFim] = useState('');
  const [salvando, setSalvando] = useState(false);
  const [erro, setErro] = useState<string | null>(null);

  // Horários livres do mesmo setor para remarcar.
  const ocupadosAdm = useMemo(() => new Set(agendamentos.filter(a => a.status === 'PENDENTE' || a.status === 'DEFERIDO').map(a => a.disponibilidade_id)), [agendamentos]);
  const livres = useMemo(() => {
    const agora = Date.now();
    return disponibilidades.filter(d => d.ativo && d.setor === ag.setor && new Date(d.inicio).getTime() > agora && !ocupadosAdm.has(d.id));
  }, [disponibilidades, ocupadosAdm, ag.setor]);

  const titulos = { deferir: ag.status === 'DEFERIDO' ? 'Link do Teams e observação' : 'Deferir agendamento', indeferir: 'Indeferir solicitação', remarcar: 'Remarcar para outra data', cancelar: 'Cancelar atendimento confirmado' };

  async function salvar() {
    setErro(null);
    if ((tipo === 'indeferir' || tipo === 'remarcar' || tipo === 'cancelar') && !resposta.trim()) {
      setErro('Informe o motivo para a escola.');
      return;
    }
    const analise = { analisado_por: userId, analisado_por_nome: userNome, analisado_em: new Date().toISOString() };
    setSalvando(true);
    try {
      if (tipo === 'deferir') {
        const { error } = await (supabase as any).from('teams_agendamentos')
          .update({ status: 'DEFERIDO', resposta: resposta.trim() || null, link_teams: linkValido(link) || null, ...analise }).eq('id', ag.id);
        if (error) throw error;
      } else if (tipo === 'indeferir' || tipo === 'cancelar') {
        const { error } = await (supabase as any).from('teams_agendamentos')
          .update({ status: tipo === 'indeferir' ? 'INDEFERIDO' : 'CANCELADO', resposta: resposta.trim(), ...analise }).eq('id', ag.id);
        if (error) throw error;
      } else {
        let destino = slotId;
        if (!destino) {
          if (!novoDia || !novoIni || !novoFim) throw new Error('Escolha um horário livre ou informe dia, hora de início e de fim.');
          const inicio = new Date(`${novoDia}T${novoIni}:00`);
          const fim = new Date(`${novoDia}T${novoFim}:00`);
          if (fim <= inicio) throw new Error('A hora de fim precisa ser depois da hora de início.');
          if (inicio.getTime() <= Date.now()) throw new Error('O novo horário precisa ser no futuro.');
          const { data: criado, error: errCria } = await (supabase as any).from('teams_disponibilidades')
            .insert([{ setor: ag.setor, inicio: inicio.toISOString(), fim: fim.toISOString(), created_by: userId }]).select('id').single();
          if (errCria) {
            if (errCria.code === '23505') throw new Error(`Já existe um horário da ${ag.setor} começando nesse momento: escolha-o na lista de horários livres.`);
            throw errCria;
          }
          destino = criado.id;
        }
        const { error } = await (supabase as any).from('teams_agendamentos').update({
          disponibilidade_id: destino,
          status: 'DEFERIDO',
          remarcado_de: ag.remarcado_de || ag.inicio,
          resposta: resposta.trim(),
          link_teams: linkValido(link) || null,
          ...analise,
        }).eq('id', ag.id);
        if (error) throw error;
      }
      await onDone();
    } catch (e) {
      setErro(mensagemErro(e));
    } finally {
      setSalvando(false);
    }
  }

  const inputCls = 'w-full p-2.5 bg-white border border-slate-200 rounded-lg text-sm outline-none focus:border-indigo-400';

  return (
    <div className="fixed inset-0 z-50 bg-slate-900/40 flex items-center justify-center p-4" onClick={onClose}>
      <div className="bg-white rounded-2xl shadow-xl w-full max-w-lg max-h-[90vh] overflow-y-auto" onClick={e => e.stopPropagation()}>
        <div className="flex items-center justify-between px-5 py-4 border-b border-slate-100">
          <h3 className="text-sm font-bold text-slate-800">{titulos[tipo]}</h3>
          <button type="button" onClick={onClose} className="p-1.5 text-slate-400 hover:bg-slate-100 rounded-lg"><X size={16} /></button>
        </div>
        <div className="p-5 space-y-4">
          <div className="text-xs text-slate-500 bg-slate-50 rounded-lg p-3">
            <p className="font-bold text-slate-700">{ag.schools?.name} · {ag.setor}</p>
            <p>{fmtDia(ag.inicio)}, {fmtHora(ag.inicio)} – {fmtHora(ag.fim)}</p>
            <p className="mt-1 whitespace-pre-line">{ag.assunto}</p>
          </div>

          {tipo === 'remarcar' && (
            <div className="space-y-2">
              <label className="text-xs font-semibold text-slate-500 uppercase tracking-wider">Novo horário</label>
              {livres.length > 0 && (
                <select className={inputCls} value={slotId} onChange={e => setSlotId(e.target.value)}>
                  <option value="">— Outro horário (informar abaixo) —</option>
                  {livres.map(d => (
                    <option key={d.id} value={d.id}>{fmtDia(d.inicio)} · {fmtHora(d.inicio)} – {fmtHora(d.fim)}</option>
                  ))}
                </select>
              )}
              {!slotId && (
                <div className="grid grid-cols-3 gap-2">
                  <input type="date" className={inputCls} min={hojeIso()} value={novoDia} onChange={e => setNovoDia(e.target.value)} />
                  <input type="time" className={inputCls} value={novoIni} onChange={e => setNovoIni(e.target.value)} />
                  <input type="time" className={inputCls} value={novoFim} onChange={e => setNovoFim(e.target.value)} />
                </div>
              )}
              {!slotId && <p className="text-[11px] text-slate-400">Um horário informado aqui é criado na disponibilidade da {ag.setor} e já fica reservado para esta escola.</p>}
            </div>
          )}

          {(tipo === 'deferir' || tipo === 'remarcar') && (
            <div className="space-y-1.5">
              <label className="text-xs font-semibold text-slate-500 uppercase tracking-wider">Link da reunião no Teams (opcional)</label>
              <input className={inputCls} placeholder="https://teams.microsoft.com/..." value={link} onChange={e => setLink(e.target.value)} />
            </div>
          )}

          <div className="space-y-1.5">
            <label className="text-xs font-semibold text-slate-500 uppercase tracking-wider">
              {tipo === 'deferir' ? 'Observação para a escola (opcional)' : 'Motivo para a escola *'}
            </label>
            <textarea rows={3} className={inputCls} value={resposta} onChange={e => setResposta(e.target.value)}
              placeholder={tipo === 'remarcar' ? 'Ex.: nesse dia a equipe estará em visita às escolas.' : ''} />
          </div>

          {erro && <p className="text-sm text-red-600">{erro}</p>}
        </div>
        <div className="flex justify-end gap-2 px-5 py-4 border-t border-slate-100">
          <button type="button" onClick={onClose} className="px-4 py-2 text-sm font-semibold rounded-lg text-slate-600 hover:bg-slate-100">Fechar</button>
          <button type="button" onClick={salvar} disabled={salvando} className="inline-flex items-center gap-2 px-4 py-2 text-sm font-semibold rounded-lg bg-indigo-600 text-white hover:bg-indigo-700 disabled:opacity-60">
            {salvando && <Loader2 size={15} className="animate-spin" />} Confirmar
          </button>
        </div>
      </div>
    </div>
  );
}

function GestaoHorarios({ disponibilidades, agendamentos, podeEscrever, userId, recarregar }: {
  disponibilidades: Disponibilidade[];
  agendamentos: Agendamento[];
  podeEscrever: boolean;
  userId: string;
  recarregar: () => Promise<void>;
}) {
  const [setor, setSetor] = useState<Setor>('SEOM');
  const [dataIni, setDataIni] = useState(hojeIso());
  const [dataFim, setDataFim] = useState(hojeIso());
  const [dias, setDias] = useState<number[]>([1, 2, 3, 4, 5]);
  const [horaIni, setHoraIni] = useState('09:00');
  const [horaFim, setHoraFim] = useState('12:00');
  const [duracao, setDuracao] = useState(30);
  const [salvando, setSalvando] = useState(false);
  const [msg, setMsg] = useState<{ tipo: 'ok' | 'erro'; texto: string } | null>(null);
  const [filtroSetor, setFiltroSetor] = useState<'' | Setor>('');
  const [excluindo, setExcluindo] = useState<string | null>(null);

  const ocupacao = useMemo(() => {
    const m = new Map<string, Agendamento>();
    agendamentos.filter(a => a.status === 'PENDENTE' || a.status === 'DEFERIDO').forEach(a => m.set(a.disponibilidade_id, a));
    return m;
  }, [agendamentos]);

  const gerados = useMemo(() => {
    const lista: { inicio: Date; fim: Date }[] = [];
    if (!dataIni || !dataFim || !horaIni || !horaFim || duracao < 5) return lista;
    const d = new Date(`${dataIni}T12:00:00`);
    const ultimo = new Date(`${dataFim}T12:00:00`);
    let guarda = 0;
    while (d <= ultimo && guarda < 400) {
      guarda++;
      if (dias.includes(d.getDay())) {
        const dia = d.toLocaleDateString('en-CA');
        let ini = new Date(`${dia}T${horaIni}:00`);
        const limite = new Date(`${dia}T${horaFim}:00`);
        while (ini.getTime() + duracao * 60000 <= limite.getTime()) {
          const fim = new Date(ini.getTime() + duracao * 60000);
          if (ini.getTime() > Date.now()) lista.push({ inicio: ini, fim });
          ini = fim;
        }
      }
      d.setDate(d.getDate() + 1);
    }
    return lista;
  }, [dataIni, dataFim, dias, horaIni, horaFim, duracao]);

  async function criar() {
    if (gerados.length === 0) { setMsg({ tipo: 'erro', texto: 'Nenhum horário futuro gerado com esses dados.' }); return; }
    setSalvando(true);
    setMsg(null);
    const linhas = gerados.map(g => ({ setor, inicio: g.inicio.toISOString(), fim: g.fim.toISOString(), created_by: userId }));
    const { data, error } = await (supabase as any).from('teams_disponibilidades')
      .upsert(linhas, { onConflict: 'setor,inicio', ignoreDuplicates: true }).select('id');
    setSalvando(false);
    if (error) { setMsg({ tipo: 'erro', texto: mensagemErro(error) }); return; }
    const novos = (data || []).length;
    setMsg({ tipo: 'ok', texto: `${novos} horário${novos !== 1 ? 's' : ''} da ${setor} criado${novos !== 1 ? 's' : ''}${novos < linhas.length ? ` (${linhas.length - novos} já existia${linhas.length - novos !== 1 ? 'm' : ''})` : ''}.` });
    await recarregar();
  }

  async function excluir(d: Disponibilidade) {
    setExcluindo(d.id);
    let { error } = await (supabase as any).from('teams_disponibilidades').delete().eq('id', d.id);
    // Horário com histórico (solicitação cancelada/indeferida) não pode ser
    // apagado: só sai da oferta.
    if (error?.code === '23503') {
      ({ error } = await (supabase as any).from('teams_disponibilidades').update({ ativo: false }).eq('id', d.id));
    }
    setExcluindo(null);
    if (error) { alert('Erro ao remover horário: ' + mensagemErro(error)); return; }
    await recarregar();
  }

  const futuros = disponibilidades
    .filter(d => d.ativo && new Date(d.fim).getTime() > Date.now())
    .filter(d => !filtroSetor || d.setor === filtroSetor);

  const inputCls = 'w-full p-2.5 bg-white border border-slate-200 rounded-lg text-sm outline-none focus:border-indigo-400';

  return (
    <>
      {podeEscrever && (
        <div className="bg-white rounded-2xl border border-slate-100 shadow-sm p-5 space-y-4">
          <div>
            <h3 className="text-sm font-bold text-slate-800 flex items-center gap-2"><Plus size={16} className="text-indigo-500" /> Abrir horários para agendamento</h3>
            <p className="text-xs text-slate-400 mt-1">Gera horários do período escolhido, nos dias da semana marcados, dentro da janela informada e com a duração de cada atendimento. As escolas só conseguem agendar nesses horários.</p>
          </div>
          <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3">
            <div className="space-y-1">
              <label className="text-[11px] font-semibold text-slate-500 uppercase">Setor</label>
              <select className={inputCls} value={setor} onChange={e => setSetor(e.target.value as Setor)}>
                <option value="SEOM">SEOM</option>
                <option value="SEFISC">SEFISC</option>
              </select>
            </div>
            <div className="space-y-1">
              <label className="text-[11px] font-semibold text-slate-500 uppercase">De</label>
              <input type="date" className={inputCls} min={hojeIso()} value={dataIni} onChange={e => { setDataIni(e.target.value); if (e.target.value > dataFim) setDataFim(e.target.value); }} />
            </div>
            <div className="space-y-1">
              <label className="text-[11px] font-semibold text-slate-500 uppercase">Até</label>
              <input type="date" className={inputCls} min={dataIni} value={dataFim} onChange={e => setDataFim(e.target.value)} />
            </div>
            <div className="space-y-1">
              <label className="text-[11px] font-semibold text-slate-500 uppercase">Das</label>
              <input type="time" className={inputCls} value={horaIni} onChange={e => setHoraIni(e.target.value)} />
            </div>
            <div className="space-y-1">
              <label className="text-[11px] font-semibold text-slate-500 uppercase">Até as</label>
              <input type="time" className={inputCls} value={horaFim} onChange={e => setHoraFim(e.target.value)} />
            </div>
            <div className="space-y-1">
              <label className="text-[11px] font-semibold text-slate-500 uppercase">Duração (min)</label>
              <input type="number" min={5} step={5} className={inputCls} value={duracao} onChange={e => setDuracao(Number(e.target.value) || 0)} />
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {DIAS_SEMANA.map((nome, idx) => (
              <button
                key={nome}
                type="button"
                onClick={() => setDias(prev => prev.includes(idx) ? prev.filter(x => x !== idx) : [...prev, idx])}
                className={`px-3 py-1.5 rounded-lg text-xs font-semibold border ${dias.includes(idx) ? 'bg-indigo-600 text-white border-indigo-600' : 'bg-white text-slate-500 border-slate-200'}`}
              >
                {nome}
              </button>
            ))}
            <span className="text-xs text-slate-500 ml-auto">{gerados.length} horário{gerados.length !== 1 ? 's' : ''} a criar</span>
            <button type="button" onClick={criar} disabled={salvando || gerados.length === 0} className="inline-flex items-center gap-2 px-4 py-2 text-sm font-semibold rounded-lg bg-indigo-600 text-white hover:bg-indigo-700 disabled:opacity-50">
              {salvando ? <Loader2 size={15} className="animate-spin" /> : <CalendarPlus size={15} />} Criar horários
            </button>
          </div>
          {msg && <p className={`text-sm ${msg.tipo === 'ok' ? 'text-emerald-600' : 'text-red-600'}`}>{msg.texto}</p>}
        </div>
      )}

      <div className="bg-white rounded-2xl border border-slate-100 shadow-sm p-5 space-y-4">
        <div className="flex items-center gap-2">
          <h3 className="text-sm font-bold text-slate-800">Próximos horários</h3>
          <select className="ml-auto p-1.5 text-xs border border-slate-200 rounded-lg bg-white text-slate-600" value={filtroSetor} onChange={e => setFiltroSetor(e.target.value as '' | Setor)}>
            <option value="">SEOM e SEFISC</option>
            <option value="SEOM">SEOM</option>
            <option value="SEFISC">SEFISC</option>
          </select>
        </div>
        {futuros.length === 0 ? (
          <p className="text-sm text-slate-400 text-center py-6 flex items-center justify-center gap-2"><Info size={15} /> Nenhum horário aberto. As escolas não conseguem agendar até você criar horários.</p>
        ) : (
          <div className="space-y-4">
            {agruparPorDia(futuros).map(([dia, slots]) => (
              <div key={dia}>
                <p className="text-xs font-bold text-slate-500 uppercase tracking-wide mb-1.5">{fmtDia(slots[0].inicio)}</p>
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2">
                  {slots.map(d => {
                    const ag = ocupacao.get(d.id);
                    return (
                      <div key={d.id} className={`flex items-center gap-2 px-3 py-2 rounded-lg border text-xs ${ag ? (ag.status === 'DEFERIDO' ? 'bg-emerald-50 border-emerald-100' : 'bg-amber-50 border-amber-100') : 'bg-slate-50 border-slate-100'}`}>
                        <span className="font-bold text-slate-700">{fmtHora(d.inicio)}–{fmtHora(d.fim)}</span>
                        <span className="font-semibold text-indigo-600">{d.setor}</span>
                        <span className="flex-1 min-w-0 truncate text-slate-500" title={ag?.schools?.name || ''}>
                          {ag ? `${ag.status === 'DEFERIDO' ? 'Confirmado' : 'Pendente'}: ${ag.schools?.name || 'escola'}` : 'Livre'}
                        </span>
                        {podeEscrever && !ag && (
                          <button type="button" onClick={() => excluir(d)} disabled={excluindo === d.id} title="Remover horário" className="p-1 text-slate-400 hover:text-red-600 rounded disabled:opacity-50">
                            {excluindo === d.id ? <Loader2 size={13} className="animate-spin" /> : <Trash2 size={13} />}
                          </button>
                        )}
                      </div>
                    );
                  })}
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
    </>
  );
}
