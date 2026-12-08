import { useState, useEffect, useMemo, useCallback } from 'react';
import toast from 'react-hot-toast';
import {
  Mail, Plus, X, Loader2, Search, RefreshCw, Copy, Pencil, Trash2, ExternalLink, School, Hash, CalendarDays, Users, Check,
} from 'lucide-react';
import { supabase } from '../lib/supabase';
import { isReadOnlyRole } from '../lib/roles';
import {
  referencia, proximoNumero, numeroEmUso, buscarEmails, ordenarEmails, setoresDisponiveis, normalizarSetor,
  resumoDestinatarios, enviadoParaEscola, normalizar, type EmailEnviado,
} from '../lib/emailsEnviados';
import { listarEmails, criarEmail, editarEmail, excluirEmail, type DadosEmail } from '../lib/emailsEnviadosApi';

// E-mails enviados às escolas (regional_admin): cada e-mail tem numeração
// própria por setor e ano ("E-mail SEOM nº 07/2026"). Serve para reservar o
// próximo número antes de enviar e, depois, achar rápido qual número foi o
// e-mail de um assunto para indicar à escola. Dados na planilha Google (aba
// Emails_Enviados) — ver supabase/functions/emails-enviados-planilha.

interface EscolaOption { id: string; name: string }

interface FormState {
  id: string | null;
  setor: string;
  setorNovo: string;
  ano: number;
  numero: string; // vazio = automático
  data_envio: string;
  assunto: string;
  corpo: string;
  todas_escolas: boolean;
  escolaIds: string[];
  destinatarios_outros: string;
  observacoes: string;
}

const OUTRO = '__outro__';
const hojeISO = () => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};
const formatarData = (iso: string) => (/^\d{4}-\d{2}-\d{2}$/.test(iso) ? iso.split('-').reverse().join('/') : iso || '—');

const inputCls = 'w-full px-3 py-2 border border-slate-200 rounded-lg text-sm focus:outline-none focus:ring-2 focus:ring-blue-500/30 focus:border-blue-400 bg-white';
const labelCls = 'block text-xs font-semibold text-slate-600 mb-1';

const SETOR_COR: Record<string, string> = {
  SEOM: 'bg-orange-100 text-orange-700 border-orange-200',
  SEFISC: 'bg-cyan-100 text-cyan-700 border-cyan-200',
};
const corSetor = (s: string) => SETOR_COR[s] ?? 'bg-violet-100 text-violet-700 border-violet-200';

async function copiar(texto: string, aviso = 'Copiado!') {
  try {
    await navigator.clipboard.writeText(texto);
    toast.success(aviso);
  } catch {
    toast.error('Não foi possível copiar.');
  }
}

function Modal({ titulo, onClose, children, largura = 'max-w-2xl' }: { titulo: string; onClose: () => void; children: React.ReactNode; largura?: string }) {
  return (
    <div className="fixed inset-0 z-[60] bg-slate-900/50 backdrop-blur-sm flex items-start sm:items-center justify-center p-4 overflow-y-auto print:hidden" onClick={onClose}>
      <div className={`bg-white rounded-2xl shadow-2xl w-full ${largura} my-8`} onClick={e => e.stopPropagation()}>
        <div className="flex items-center justify-between px-5 py-4 border-b border-slate-100">
          <h2 className="text-base font-bold text-slate-800">{titulo}</h2>
          <button onClick={onClose} className="p-1.5 rounded-lg text-slate-400 hover:bg-slate-100 hover:text-slate-600" aria-label="Fechar">
            <X size={18} />
          </button>
        </div>
        <div className="p-5">{children}</div>
      </div>
    </div>
  );
}

function RefBadge({ e, grande = false }: { e: Pick<EmailEnviado, 'setor' | 'numero' | 'ano'>; grande?: boolean }) {
  return (
    <span className={`inline-flex items-center rounded-lg border font-black whitespace-nowrap ${corSetor(e.setor)} ${grande ? 'px-3 py-1.5 text-base' : 'px-2 py-0.5 text-xs'}`}>
      {referencia(e)}
    </span>
  );
}

export default function EmailsEnviados() {
  const anoAtual = new Date().getFullYear();

  const [emails, setEmails] = useState<EmailEnviado[]>([]);
  const [planilhaUrl, setPlanilhaUrl] = useState('');
  const [escolas, setEscolas] = useState<EscolaOption[]>([]);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [readOnly, setReadOnly] = useState(false);

  const [busca, setBusca] = useState('');
  const [filtroSetor, setFiltroSetor] = useState('TODOS');
  const [filtroAno, setFiltroAno] = useState<number | 'TODOS'>(anoAtual);
  const [filtroEscola, setFiltroEscola] = useState('');

  const [form, setForm] = useState<FormState | null>(null);
  const [buscaEscola, setBuscaEscola] = useState('');
  const [detalheId, setDetalheId] = useState<string | null>(null);

  const carregar = useCallback(async () => {
    setLoading(true);
    try {
      const r = await listarEmails();
      setEmails(r.emails);
      setPlanilhaUrl(r.planilhaUrl);
    } catch (e) {
      console.error(e);
      toast.error(`Não foi possível carregar os e-mails: ${e instanceof Error ? e.message : e}`);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    (async () => {
      const { data: { user } } = await supabase.auth.getUser();
      if (user) {
        const { data: profile } = await (supabase as any).from('profiles').select('role').eq('id', user.id).single();
        setReadOnly(isReadOnlyRole(profile?.role || ''));
      }
    })();
    (async () => {
      const { data } = await supabase.from('schools').select('id, name').order('name');
      if (data) setEscolas((data as EscolaOption[]).filter(e => normalizar(e.name) !== 'unidade regional de ensino'));
    })();
    carregar();
  }, [carregar]);

  // ── Derivados ─────────────────────────────────────────────────────────────

  const setores = useMemo(() => setoresDisponiveis(emails), [emails]);
  const anos = useMemo(() => Array.from(new Set([anoAtual, ...emails.map(e => e.ano)])).sort((a, b) => b - a), [emails, anoAtual]);

  const filtrados = useMemo(() => ordenarEmails(buscarEmails(
    emails.filter(e =>
      (filtroSetor === 'TODOS' || e.setor === filtroSetor) &&
      (filtroAno === 'TODOS' || e.ano === filtroAno) &&
      (!filtroEscola || enviadoParaEscola(e, filtroEscola))),
    busca,
  )), [emails, filtroSetor, filtroAno, filtroEscola, busca]);

  const detalhe = useMemo(() => emails.find(e => e.id === detalheId) ?? null, [emails, detalheId]);

  // ── Formulário ────────────────────────────────────────────────────────────

  const novo = (setor = 'SEOM') => {
    setBuscaEscola('');
    setForm({
      id: null, setor, setorNovo: '', ano: anoAtual, numero: '', data_envio: hojeISO(), assunto: '', corpo: '',
      todas_escolas: true, escolaIds: [], destinatarios_outros: '', observacoes: '',
    });
  };

  const editar = (e: EmailEnviado) => {
    setBuscaEscola('');
    setDetalheId(null);
    setForm({
      id: e.id, setor: e.setor, setorNovo: '', ano: e.ano, numero: String(e.numero), data_envio: e.data_envio,
      assunto: e.assunto, corpo: e.corpo, todas_escolas: e.todas_escolas, escolaIds: e.escolas.map(x => x.id),
      destinatarios_outros: e.destinatarios_outros, observacoes: e.observacoes,
    });
  };

  const setorForm = form ? (form.setor === OUTRO ? normalizarSetor(form.setorNovo) : form.setor) : '';
  const numeroAuto = form ? proximoNumero(emails, setorForm, form.ano) : 1;
  const numeroForm = form && form.numero.trim() ? Number(form.numero) : (form?.id ? NaN : numeroAuto);
  const numeroDuplicado = !!form && Number.isInteger(numeroForm) && numeroEmUso(emails, setorForm, form.ano, numeroForm, form.id);

  const escolasFiltradas = useMemo(() => {
    const t = normalizar(buscaEscola);
    return t ? escolas.filter(e => normalizar(e.name).includes(t)) : escolas;
  }, [escolas, buscaEscola]);

  const salvar = async () => {
    if (!form) return;
    if (!setorForm) return void toast.error('Informe o setor.');
    if (!form.assunto.trim()) return void toast.error('Informe o assunto.');
    if (form.numero.trim() && !(Number.isInteger(Number(form.numero)) && Number(form.numero) >= 1)) return void toast.error('Número inválido.');
    if (form.id && !form.numero.trim()) return void toast.error('Informe o número.');
    if (numeroDuplicado) return void toast.error(`${referencia({ setor: setorForm, numero: numeroForm, ano: form.ano })} já está registrado.`);
    if (!form.todas_escolas && !form.escolaIds.length && !form.destinatarios_outros.trim()) return void toast.error('Selecione as escolas destinatárias.');

    const porId = new Map(escolas.map(e => [e.id, e.name]));
    const anteriores = form.id ? (emails.find(e => e.id === form.id)?.escolas ?? []) : [];
    const dados: DadosEmail = {
      setor: setorForm,
      ano: form.ano,
      numero: form.numero.trim() ? Number(form.numero) : null,
      data_envio: form.data_envio,
      assunto: form.assunto.trim(),
      corpo: form.corpo,
      todas_escolas: form.todas_escolas,
      escolas: form.todas_escolas ? [] : form.escolaIds.map(id => ({ id, nome: porId.get(id) ?? anteriores.find(x => x.id === id)?.nome ?? id })),
      destinatarios_outros: form.destinatarios_outros,
      observacoes: form.observacoes,
    };

    setSaving(true);
    try {
      if (form.id) {
        const r = await editarEmail(form.id, dados);
        toast.success(`${r.referencia} atualizado.`);
        await carregar();
        setDetalheId(form.id);
      } else {
        const r = await criarEmail(dados);
        await carregar();
        setDetalheId(r.id);
        copiar(r.referencia, `${r.referencia} registrado e copiado!`);
      }
      setForm(null);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'Não foi possível salvar.');
    } finally {
      setSaving(false);
    }
  };

  const excluir = async (e: EmailEnviado) => {
    if (!window.confirm(`Excluir o registro "${referencia(e)}"? O número fica livre para ser usado de novo.`)) return;
    try {
      await excluirEmail(e.id);
      toast.success(`${referencia(e)} excluído.`);
      setDetalheId(null);
      await carregar();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Não foi possível excluir.');
    }
  };

  // ── Render ────────────────────────────────────────────────────────────────

  return (
    <div className="space-y-6">
      {/* Cabeçalho */}
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
        <div className="flex items-center gap-3">
          <div className="p-3 rounded-2xl bg-blue-600 text-white shadow-lg shadow-blue-600/20"><Mail size={24} /></div>
          <div>
            <h1 className="text-2xl font-black text-slate-800">E-mails Enviados às Escolas</h1>
            <p className="text-sm text-slate-500">Numeração por setor e ano — reserve o próximo número e encontre rápido qual e-mail indicar à escola.</p>
          </div>
        </div>
        <div className="flex flex-wrap gap-2">
          <button onClick={carregar} disabled={loading} className="inline-flex items-center gap-2 px-3 py-2 rounded-xl border border-slate-200 bg-white text-sm font-semibold text-slate-600 hover:bg-slate-50 disabled:opacity-50">
            <RefreshCw size={16} className={loading ? 'animate-spin' : ''} /> Atualizar
          </button>
          {planilhaUrl && (
            <a href={planilhaUrl} target="_blank" rel="noreferrer" className="inline-flex items-center gap-2 px-3 py-2 rounded-xl border border-slate-200 bg-white text-sm font-semibold text-slate-600 hover:bg-slate-50">
              <ExternalLink size={16} /> Planilha
            </a>
          )}
          {!readOnly && (
            <button onClick={() => novo()} className="inline-flex items-center gap-2 px-4 py-2 rounded-xl bg-blue-600 text-white text-sm font-bold hover:bg-blue-700 shadow-sm">
              <Plus size={16} /> Registrar e-mail
            </button>
          )}
        </div>
      </div>

      {/* Próximos números */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
        {setores.map(s => {
          const prox = { setor: s, numero: proximoNumero(emails, s, anoAtual), ano: anoAtual };
          const total = emails.filter(e => e.setor === s && e.ano === anoAtual).length;
          return (
            <div key={s} className="bg-white rounded-2xl border border-slate-200 p-4 shadow-sm">
              <div className="flex items-center justify-between mb-2">
                <span className="text-[11px] font-bold uppercase tracking-wider text-slate-400">Próximo nº {s}</span>
                <span className="text-[11px] text-slate-400">{total} em {anoAtual}</span>
              </div>
              <div className="text-lg font-black text-slate-800">{loading ? '…' : referencia(prox)}</div>
              <div className="flex gap-2 mt-3">
                <button onClick={() => copiar(referencia(prox))} disabled={loading} className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-slate-200 text-xs font-semibold text-slate-600 hover:bg-slate-50 disabled:opacity-50">
                  <Copy size={13} /> Copiar
                </button>
                {!readOnly && (
                  <button onClick={() => novo(s)} disabled={loading} className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-blue-50 border border-blue-200 text-xs font-semibold text-blue-700 hover:bg-blue-100 disabled:opacity-50">
                    <Plus size={13} /> Registrar
                  </button>
                )}
              </div>
            </div>
          );
        })}
      </div>

      {/* Filtros */}
      <div className="bg-white rounded-2xl border border-slate-200 p-4 shadow-sm space-y-3">
        <div className="relative">
          <Search size={18} className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
          <input
            value={busca}
            onChange={e => setBusca(e.target.value)}
            placeholder="Buscar por assunto, palavra do texto, escola ou número (ex.: caixa d'água · SEOM 07 · 12/2026)"
            className="w-full pl-10 pr-10 py-3 border border-slate-200 rounded-xl text-sm focus:outline-none focus:ring-2 focus:ring-blue-500/30 focus:border-blue-400"
            autoFocus
          />
          {busca && (
            <button onClick={() => setBusca('')} className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600" aria-label="Limpar busca"><X size={16} /></button>
          )}
        </div>
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
          <select value={filtroSetor} onChange={e => setFiltroSetor(e.target.value)} className={inputCls}>
            <option value="TODOS">Todos os setores</option>
            {setores.map(s => <option key={s} value={s}>{s}</option>)}
          </select>
          <select value={filtroAno} onChange={e => setFiltroAno(e.target.value === 'TODOS' ? 'TODOS' : Number(e.target.value))} className={inputCls}>
            <option value="TODOS">Todos os anos</option>
            {anos.map(a => <option key={a} value={a}>{a}</option>)}
          </select>
          <select value={filtroEscola} onChange={e => setFiltroEscola(e.target.value)} className={inputCls}>
            <option value="">Todas as escolas</option>
            {escolas.map(e => <option key={e.id} value={e.id}>{e.name}</option>)}
          </select>
        </div>
      </div>

      {/* Lista */}
      <div className="bg-white rounded-2xl border border-slate-200 shadow-sm overflow-hidden">
        <div className="px-4 py-3 border-b border-slate-100 text-xs font-semibold text-slate-500">
          {loading ? 'Carregando…' : `${filtrados.length} e-mail(s)`}
        </div>
        {loading ? (
          <div className="flex justify-center py-16"><Loader2 className="animate-spin text-blue-500" size={28} /></div>
        ) : filtrados.length === 0 ? (
          <div className="text-center py-16 text-sm text-slate-400">
            {emails.length === 0 ? 'Nenhum e-mail registrado ainda.' : 'Nenhum e-mail encontrado com esses filtros.'}
          </div>
        ) : (
          <ul className="divide-y divide-slate-100">
            {filtrados.map(e => (
              <li key={e.id}>
                <div className="flex items-start gap-3 px-4 py-3 hover:bg-slate-50 cursor-pointer" onClick={() => setDetalheId(e.id)}>
                  <div className="flex-1 min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <RefBadge e={e} />
                      <span className="text-xs text-slate-400 inline-flex items-center gap-1"><CalendarDays size={12} /> {formatarData(e.data_envio)}</span>
                    </div>
                    <div className="mt-1 font-semibold text-slate-800 truncate">{e.assunto}</div>
                    {e.corpo && <div className="text-xs text-slate-500 line-clamp-1">{e.corpo}</div>}
                    <div className="mt-1 text-xs text-slate-500 inline-flex items-center gap-1"><Users size={12} /> {resumoDestinatarios(e)}</div>
                  </div>
                  <button
                    onClick={ev => { ev.stopPropagation(); copiar(`${referencia(e)} – ${e.assunto}`); }}
                    className="shrink-0 p-2 rounded-lg text-slate-400 hover:bg-blue-50 hover:text-blue-600"
                    title="Copiar referência e assunto"
                  >
                    <Copy size={16} />
                  </button>
                </div>
              </li>
            ))}
          </ul>
        )}
      </div>

      {/* Detalhe */}
      {detalhe && (
        <Modal titulo="E-mail enviado" onClose={() => setDetalheId(null)}>
          <div className="space-y-4">
            <div className="flex flex-wrap items-center gap-2">
              <RefBadge e={detalhe} grande />
              <span className="text-sm text-slate-500">enviado em {formatarData(detalhe.data_envio)}</span>
            </div>
            <div className="flex flex-wrap gap-2">
              <button onClick={() => copiar(referencia(detalhe))} className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg border border-slate-200 text-xs font-semibold text-slate-600 hover:bg-slate-50"><Hash size={13} /> Copiar número</button>
              <button onClick={() => copiar(`${referencia(detalhe)} – ${detalhe.assunto}`)} className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg border border-slate-200 text-xs font-semibold text-slate-600 hover:bg-slate-50"><Copy size={13} /> Copiar número + assunto</button>
              {detalhe.corpo && <button onClick={() => copiar(detalhe.corpo)} className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg border border-slate-200 text-xs font-semibold text-slate-600 hover:bg-slate-50"><Copy size={13} /> Copiar texto</button>}
            </div>
            <div>
              <div className={labelCls}>Assunto</div>
              <div className="font-semibold text-slate-800">{detalhe.assunto}</div>
            </div>
            <div>
              <div className={labelCls}>Destinatários</div>
              {detalhe.todas_escolas && <div className="text-sm text-slate-700">Todas as escolas</div>}
              {!detalhe.todas_escolas && detalhe.escolas.length > 0 && (
                <div className="flex flex-wrap gap-1.5">
                  {detalhe.escolas.map(x => <span key={x.id} className="px-2 py-0.5 rounded-md bg-slate-100 text-xs text-slate-700">{x.nome}</span>)}
                </div>
              )}
              {detalhe.destinatarios_outros && <div className="text-sm text-slate-700 mt-1">{detalhe.destinatarios_outros}</div>}
            </div>
            {detalhe.corpo && (
              <div>
                <div className={labelCls}>Texto</div>
                <div className="text-sm text-slate-700 whitespace-pre-wrap bg-slate-50 border border-slate-100 rounded-xl p-3 max-h-96 overflow-y-auto">{detalhe.corpo}</div>
              </div>
            )}
            {detalhe.observacoes && (
              <div>
                <div className={labelCls}>Observações</div>
                <div className="text-sm text-slate-700 whitespace-pre-wrap">{detalhe.observacoes}</div>
              </div>
            )}
            <div className="text-[11px] text-slate-400">
              Registrado por {detalhe.criado_por || '—'}{detalhe.criado_em ? ` em ${new Date(detalhe.criado_em).toLocaleString('pt-BR')}` : ''}
              {detalhe.atualizado_em && ` · editado por ${detalhe.atualizado_por} em ${new Date(detalhe.atualizado_em).toLocaleString('pt-BR')}`}
            </div>
            {!readOnly && (
              <div className="flex justify-between pt-2 border-t border-slate-100">
                <button onClick={() => excluir(detalhe)} className="inline-flex items-center gap-1 px-3 py-2 rounded-lg text-sm font-semibold text-red-600 hover:bg-red-50"><Trash2 size={15} /> Excluir</button>
                <button onClick={() => editar(detalhe)} className="inline-flex items-center gap-1 px-4 py-2 rounded-lg bg-blue-600 text-white text-sm font-bold hover:bg-blue-700"><Pencil size={15} /> Editar</button>
              </div>
            )}
          </div>
        </Modal>
      )}

      {/* Formulário */}
      {form && (
        <Modal titulo={form.id ? 'Editar e-mail' : 'Registrar e-mail enviado'} onClose={() => !saving && setForm(null)}>
          <div className="space-y-4">
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
              <div className="col-span-2 sm:col-span-1">
                <label className={labelCls}>Setor</label>
                <select value={form.setor} onChange={e => setForm({ ...form, setor: e.target.value })} className={inputCls}>
                  {setores.map(s => <option key={s} value={s}>{s}</option>)}
                  <option value={OUTRO}>Outro…</option>
                </select>
                {form.setor === OUTRO && (
                  <input value={form.setorNovo} onChange={e => setForm({ ...form, setorNovo: e.target.value })} placeholder="Sigla (ex.: SEFIN)" className={`${inputCls} mt-2`} maxLength={20} />
                )}
              </div>
              <div>
                <label className={labelCls}>Ano</label>
                <input type="number" value={form.ano} onChange={e => setForm({ ...form, ano: Number(e.target.value) })} className={inputCls} min={2000} max={2100} />
              </div>
              <div>
                <label className={labelCls}>Número</label>
                <input
                  type="number" min={1} value={form.numero}
                  onChange={e => setForm({ ...form, numero: e.target.value })}
                  placeholder={form.id ? '' : `Auto: ${numeroAuto}`}
                  className={`${inputCls} ${numeroDuplicado ? 'border-red-400 ring-2 ring-red-200' : ''}`}
                />
              </div>
              <div>
                <label className={labelCls}>Data de envio</label>
                <input type="date" value={form.data_envio} onChange={e => setForm({ ...form, data_envio: e.target.value })} className={inputCls} />
              </div>
            </div>

            {setorForm && Number.isInteger(numeroForm) && (
              <div className={`flex flex-wrap items-center justify-between gap-2 rounded-xl border px-3 py-2 ${numeroDuplicado ? 'bg-red-50 border-red-200' : 'bg-blue-50 border-blue-100'}`}>
                <div className="text-sm">
                  <span className="text-slate-500">{numeroDuplicado ? 'Já registrado: ' : 'Este e-mail será: '}</span>
                  <strong className={numeroDuplicado ? 'text-red-700' : 'text-blue-800'}>{referencia({ setor: setorForm, numero: numeroForm, ano: form.ano })}</strong>
                </div>
                {!numeroDuplicado && (
                  <button type="button" onClick={() => copiar(`${referencia({ setor: setorForm, numero: numeroForm, ano: form.ano })}${form.assunto.trim() ? ` – ${form.assunto.trim()}` : ''}`)} className="inline-flex items-center gap-1 text-xs font-semibold text-blue-700 hover:underline">
                    <Copy size={13} /> Copiar para o assunto do e-mail
                  </button>
                )}
              </div>
            )}

            <div>
              <label className={labelCls}>Assunto</label>
              <input value={form.assunto} onChange={e => setForm({ ...form, assunto: e.target.value })} className={inputCls} placeholder="Ex.: Limpeza semestral das caixas d'água" maxLength={1000} />
            </div>
            <div>
              <label className={labelCls}>Texto do e-mail</label>
              <textarea value={form.corpo} onChange={e => setForm({ ...form, corpo: e.target.value })} rows={8} className={inputCls} placeholder="Cole aqui o texto enviado — ele entra na busca." maxLength={45000} />
            </div>

            <div>
              <label className={labelCls}>Destinatários</label>
              <div className="flex gap-2 mb-2">
                <button type="button" onClick={() => setForm({ ...form, todas_escolas: true })} className={`px-3 py-1.5 rounded-lg border text-xs font-semibold ${form.todas_escolas ? 'bg-blue-600 text-white border-blue-600' : 'bg-white text-slate-600 border-slate-200'}`}>Todas as escolas</button>
                <button type="button" onClick={() => setForm({ ...form, todas_escolas: false })} className={`px-3 py-1.5 rounded-lg border text-xs font-semibold ${!form.todas_escolas ? 'bg-blue-600 text-white border-blue-600' : 'bg-white text-slate-600 border-slate-200'}`}>Escolas específicas</button>
              </div>
              {!form.todas_escolas && (
                <div className="border border-slate-200 rounded-xl p-3 space-y-2">
                  {form.escolaIds.length > 0 && (
                    <div className="flex flex-wrap gap-1.5">
                      {form.escolaIds.map(id => (
                        <span key={id} className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-blue-50 text-blue-700 text-xs">
                          {escolas.find(e => e.id === id)?.name ?? emails.flatMap(e => e.escolas).find(x => x.id === id)?.nome ?? id}
                          <button type="button" onClick={() => setForm({ ...form, escolaIds: form.escolaIds.filter(x => x !== id) })} aria-label="Remover"><X size={12} /></button>
                        </span>
                      ))}
                    </div>
                  )}
                  <div className="relative">
                    <School size={14} className="absolute left-2.5 top-1/2 -translate-y-1/2 text-slate-400" />
                    <input value={buscaEscola} onChange={e => setBuscaEscola(e.target.value)} placeholder="Buscar escola…" className={`${inputCls} pl-8`} />
                  </div>
                  <div className="max-h-48 overflow-y-auto divide-y divide-slate-50">
                    {escolasFiltradas.map(e => {
                      const sel = form.escolaIds.includes(e.id);
                      return (
                        <button
                          type="button" key={e.id}
                          onClick={() => setForm({ ...form, escolaIds: sel ? form.escolaIds.filter(x => x !== e.id) : [...form.escolaIds, e.id] })}
                          className={`w-full flex items-center gap-2 px-2 py-1.5 text-left text-sm rounded ${sel ? 'bg-blue-50 text-blue-800' : 'hover:bg-slate-50 text-slate-700'}`}
                        >
                          <span className={`w-4 h-4 rounded border flex items-center justify-center ${sel ? 'bg-blue-600 border-blue-600 text-white' : 'border-slate-300'}`}>{sel && <Check size={12} />}</span>
                          {e.name}
                        </button>
                      );
                    })}
                  </div>
                </div>
              )}
              <input value={form.destinatarios_outros} onChange={e => setForm({ ...form, destinatarios_outros: e.target.value })} className={`${inputCls} mt-2`} placeholder="Outros destinatários (opcional) — ex.: Supervisores, GOE, Diretores" />
            </div>

            <div>
              <label className={labelCls}>Observações (opcional)</label>
              <textarea value={form.observacoes} onChange={e => setForm({ ...form, observacoes: e.target.value })} rows={2} className={inputCls} />
            </div>

            <div className="flex justify-end gap-2 pt-2 border-t border-slate-100">
              <button onClick={() => setForm(null)} disabled={saving} className="px-4 py-2 rounded-lg text-sm font-semibold text-slate-600 hover:bg-slate-100">Cancelar</button>
              <button onClick={salvar} disabled={saving || numeroDuplicado} className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-blue-600 text-white text-sm font-bold hover:bg-blue-700 disabled:opacity-50">
                {saving && <Loader2 size={15} className="animate-spin" />} {form.id ? 'Salvar' : 'Registrar'}
              </button>
            </div>
          </div>
        </Modal>
      )}
    </div>
  );
}
