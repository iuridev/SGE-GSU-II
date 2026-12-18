import { Fragment, useMemo, useState } from 'react';
import { Search, ChevronDown, ChevronRight, Boxes, PackageCheck, PackageX, School, CheckCircle2 } from 'lucide-react';
import { normalizeForMatch } from '../lib/obrasSheet';

// Alocação dos itens do SAM em divisões. Cada escola tem, na planilha, uma aba
// nomeada com o código UA e a coluna "Descrição da Divisão"; todo item precisa
// estar em alguma divisão. As divisões variam de escola para escola.

export interface DivisaoEscola {
  ua: string;
  aba: string;
  total: number;
  alocados: number;
  divisoes: { nome: string; qtd: number }[];
}

export interface DiagnosticoDivisoes { abas: string[]; semColuna: { aba: string; colunas: string[] }[] }

export interface EscolaUa { id: string; name: string; ua_code?: string | null }

interface Linha {
  chave: string;
  nome: string;
  ua: string;
  vinculada: boolean;
  dados: DivisaoEscola | null; // null = sem dados lidos (ver `motivo`)
  pct: number | null;
  motivo?: string;             // por que não há dados
}

// Mesma regra da edge function: número de 5+ dígitos em qualquer posição do
// nome da aba, ou 3+ dígitos no início (abas de data não entram).
export const uaDaAba = (nome: string): string => {
  const n = nome.match(/(?<!\d)\d{5,}(?!\d)/)?.[0] ?? nome.match(/^\s*(\d{3,})(?![\d/-])/)?.[1] ?? '';
  return n.replace(/^0+(?=\d)/, '');
};
// Abas do Forms (corrente e arquivos por data) — não são abas de escola.
const ehAbaFormulario = (nome: string) => /^sheet\d*$/i.test(nome.trim()) || /^\d{1,2}[-/.]\d{1,2}[-/.]\d{2,4}$/.test(nome.trim());

const uaNorm = (s: unknown) => String(s ?? '').replace(/\D/g, '').replace(/^0+(?=\d)/, '');
const pctDe = (d: DivisaoEscola) => (d.total ? Math.round((d.alocados / d.total) * 1000) / 10 : 0);

function corPct(p: number) {
  if (p >= 100) return 'bg-emerald-500';
  if (p >= 80) return 'bg-lime-500';
  if (p >= 50) return 'bg-amber-500';
  return 'bg-red-500';
}

export default function SamDivisoesPanel({ divisoes, schools, ehEscola, diagnostico, lidoEm, carregando }: {
  divisoes: DivisaoEscola[];
  schools: EscolaUa[];
  ehEscola: boolean;
  diagnostico?: DiagnosticoDivisoes;
  lidoEm?: string;
  carregando?: boolean;
}) {
  const [busca, setBusca] = useState('');
  const [filtro, setFiltro] = useState<'' | 'pendente' | 'completa' | 'sem_aba'>('');
  const [ordem, setOrdem] = useState<'pct' | 'nome' | 'sem'>('pct');
  const [aberta, setAberta] = useState<string | null>(null);

  const linhas = useMemo<Linha[]>(() => {
    const porUa = new Map<string, DivisaoEscola>();
    for (const d of divisoes) if (d.ua && !porUa.has(d.ua)) porUa.set(d.ua, d);
    const usadas = new Set<string>();
    const out: Linha[] = [];
    const hora = lidoEm ? new Date(lidoEm).toLocaleString('pt-BR', { dateStyle: 'short', timeStyle: 'short' }) : '';
    for (const s of schools) {
      const ua = uaNorm(s.ua_code);
      const d = ua ? porUa.get(ua) ?? null : null;
      if (d) usadas.add(d.ua);
      let motivo: string | undefined;
      if (!d) {
        const abaDaEscola = ua ? (diagnostico?.abas ?? []).find(a => uaDaAba(a) === ua) : undefined;
        const semCol = abaDaEscola ? diagnostico?.semColuna.find(x => x.aba === abaDaEscola) : undefined;
        if (!ua) motivo = 'Código UA não cadastrado na ficha da escola';
        else if (semCol) motivo = `Aba "${semCol.aba}" encontrada, mas sem a coluna "Descrição da Divisão"${semCol.colunas.length ? ` — colunas: ${semCol.colunas.slice(0, 8).join(' · ')}` : ' (aba vazia)'}`;
        else if (abaDaEscola) motivo = carregando ? `Lendo a aba "${abaDaEscola}"…` : `Aba "${abaDaEscola}" encontrada, mas não foi possível lê-la (veja o aviso acima)`;
        else motivo = `Nenhuma aba com o código ${ua} na planilha${hora ? ` (lida em ${hora})` : ''}`;
      }
      out.push({ chave: `id:${s.id}`, nome: s.name, ua, vinculada: true, dados: d, pct: d ? pctDe(d) : null, motivo });
    }
    // Abas cujo código UA não bate com nenhuma escola cadastrada.
    for (const d of divisoes) {
      if (d.ua && usadas.has(d.ua)) continue;
      out.push({ chave: `aba:${d.aba}`, nome: `Aba "${d.aba}"`, ua: d.ua, vinculada: false, dados: d, pct: pctDe(d) });
    }
    return out;
  }, [divisoes, schools, ehEscola, diagnostico, lidoEm, carregando]);

  // Abas que não parecem nem do formulário nem de escola (ex.: nomeada só com o nome da escola).
  const abasNaoReconhecidas = useMemo(
    () => (diagnostico?.abas ?? []).filter(a => !uaDaAba(a) && !ehAbaFormulario(a)),
    [diagnostico]);

  const comAba = useMemo(() => linhas.filter(l => l.dados), [linhas]);

  const kpis = useMemo(() => {
    const total = comAba.reduce((s, l) => s + l.dados!.total, 0);
    const alocados = comAba.reduce((s, l) => s + l.dados!.alocados, 0);
    return {
      escolas: comAba.length,
      cadastradas: linhas.filter(l => l.vinculada).length,
      total,
      alocados,
      sem: total - alocados,
      pct: total ? Math.round((alocados / total) * 1000) / 10 : 0,
      completas: comAba.filter(l => l.dados!.total > 0 && l.dados!.alocados === l.dados!.total).length,
    };
  }, [comAba, linhas]);

  const lista = useMemo(() => {
    const q = normalizeForMatch(busca);
    return linhas
      .filter(l => !q || normalizeForMatch(l.nome).includes(q) || l.ua.includes(busca.trim()))
      .filter(l => {
        if (!filtro) return true;
        if (filtro === 'sem_aba') return !l.dados;
        if (!l.dados) return false;
        const completa = l.dados.alocados === l.dados.total;
        return filtro === 'completa' ? completa : !completa;
      })
      .sort((a, b) => {
        if (ordem === 'nome') return a.nome.localeCompare(b.nome);
        if (ordem === 'sem') {
          const sa = a.dados ? a.dados.total - a.dados.alocados : -1;
          const sb = b.dados ? b.dados.total - b.dados.alocados : -1;
          return sb - sa || a.nome.localeCompare(b.nome);
        }
        return (a.pct ?? 999) - (b.pct ?? 999) || a.nome.localeCompare(b.nome);
      });
  }, [linhas, busca, filtro, ordem]);

  const unica = ehEscola ? comAba[0] ?? null : null;
  const abertaEfetiva = ehEscola ? unica?.chave ?? null : aberta;

  if (ehEscola && !unica) {
    return (
      <div className="bg-white rounded-xl border border-slate-100 shadow-sm p-8 text-center text-slate-500 text-sm">
        A aba da sua escola ainda não foi criada na planilha do SAM (ou o código UA da escola não está cadastrado no sistema).
      </div>
    );
  }

  const cards = ehEscola && unica ? [
    { label: 'Itens no SAM', value: unica.dados!.total.toLocaleString('pt-BR'), icon: <Boxes size={20} className="text-blue-600" />, bg: 'bg-blue-50' },
    { label: 'Alocados em divisão', value: `${unica.dados!.alocados.toLocaleString('pt-BR')} (${unica.pct}%)`, icon: <PackageCheck size={20} className="text-emerald-600" />, bg: 'bg-emerald-50' },
    { label: 'Sem divisão', value: `${(unica.dados!.total - unica.dados!.alocados).toLocaleString('pt-BR')} (${Math.round((100 - (unica.pct ?? 0)) * 10) / 10}%)`, icon: <PackageX size={20} className="text-red-600" />, bg: 'bg-red-50' },
    { label: 'Divisões', value: unica.dados!.divisoes.length, icon: <School size={20} className="text-violet-600" />, bg: 'bg-violet-50' },
  ] : [
    { label: 'Escolas com aba na planilha', value: `${kpis.escolas}/${kpis.cadastradas}`, icon: <School size={20} className="text-violet-600" />, bg: 'bg-violet-50' },
    { label: 'Itens no SAM', value: kpis.total.toLocaleString('pt-BR'), icon: <Boxes size={20} className="text-blue-600" />, bg: 'bg-blue-50' },
    { label: 'Alocados em divisão', value: `${kpis.pct}%`, icon: <PackageCheck size={20} className="text-emerald-600" />, bg: 'bg-emerald-50' },
    { label: 'Itens sem divisão', value: `${kpis.sem.toLocaleString('pt-BR')} (${kpis.total ? Math.round((100 - kpis.pct) * 10) / 10 : 0}%)`, icon: <PackageX size={20} className="text-red-600" />, bg: 'bg-red-50' },
    { label: 'Escolas 100% alocadas', value: kpis.completas, icon: <CheckCircle2 size={20} className="text-teal-600" />, bg: 'bg-teal-50' },
  ];

  return (
    <div className="space-y-6">
      {!ehEscola && abasNaoReconhecidas.length > 0 && (
        <div className="p-4 rounded-xl border border-amber-200 bg-amber-50 text-amber-800 text-sm">
          <p className="font-semibold">Abas sem código UA no nome (não são ligadas a nenhuma escola):</p>
          <p className="text-xs mt-1">{abasNaoReconhecidas.join(' · ')}</p>
          <p className="text-xs mt-1">Renomeie a aba com o código UA da escola (ex.: 63898) para ela ser lida. Se for uma aba do formulário, ignore.</p>
        </div>
      )}
      {!ehEscola && !!diagnostico?.semColuna.length && (
        <div className="p-4 rounded-xl border border-amber-200 bg-amber-50 text-amber-800 text-sm space-y-1">
          <p className="font-semibold">Abas com código UA em que a coluna "Descrição da Divisão" não foi encontrada:</p>
          {diagnostico.semColuna.map(a => (
            <p key={a.aba} className="text-xs">
              <b>{a.aba}</b> — {a.colunas.length ? <>colunas encontradas: {a.colunas.join(' · ')}</> : 'aba vazia'}
            </p>
          ))}
        </div>
      )}
      <div className={`grid grid-cols-2 ${ehEscola ? 'md:grid-cols-4' : 'md:grid-cols-5'} gap-4`}>
        {cards.map(c => (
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

      <div className="bg-white rounded-xl border border-slate-100 shadow-sm">
        <div className="p-4 border-b border-slate-100 flex flex-wrap gap-3 items-center">
          <h2 className="font-semibold text-slate-700 mr-auto">{ehEscola ? 'Itens por divisão' : 'Alocação por escola'}</h2>
          {!ehEscola && (<>
            <div className="relative">
              <Search size={16} className="absolute left-2.5 top-1/2 -translate-y-1/2 text-slate-400" />
              <input
                value={busca}
                onChange={e => setBusca(e.target.value)}
                placeholder="Buscar escola ou UA…"
                className="pl-8 pr-3 py-2 border border-slate-200 rounded-lg text-sm w-56"
              />
            </div>
            <select value={filtro} onChange={e => setFiltro(e.target.value as typeof filtro)} className="px-3 py-2 border border-slate-200 rounded-lg text-sm">
              <option value="">Todas as escolas</option>
              <option value="pendente">Com itens sem divisão</option>
              <option value="completa">100% alocadas</option>
              <option value="sem_aba">Sem dados de divisão ({kpis.cadastradas - linhas.filter(l => l.vinculada && l.dados).length})</option>
            </select>
            <select value={ordem} onChange={e => setOrdem(e.target.value as typeof ordem)} className="px-3 py-2 border border-slate-200 rounded-lg text-sm">
              <option value="pct">Menor % alocado</option>
              <option value="sem">Mais itens sem divisão</option>
              <option value="nome">Nome</option>
            </select>
          </>)}
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead className="bg-slate-50 text-slate-500 text-xs uppercase">
              <tr>
                <th className="text-left px-4 py-2">Escola</th>
                <th className="text-left px-3 py-2">UA</th>
                <th className="text-right px-3 py-2">Itens</th>
                <th className="text-right px-3 py-2">Alocados</th>
                <th className="text-right px-3 py-2">Sem divisão</th>
                <th className="text-left px-3 py-2 w-48">% alocado</th>
                <th className="text-right px-4 py-2">Divisões</th>
              </tr>
            </thead>
            <tbody>
              {lista.map(l => {
                const d = l.dados;
                const expandida = abertaEfetiva === l.chave;
                const sem = d ? d.total - d.alocados : 0;
                const maior = d?.divisoes[0]?.qtd ?? 0;
                return (
                  <Fragment key={l.chave}>
                    <tr
                      className={`border-t border-slate-100 ${d && !ehEscola ? 'cursor-pointer hover:bg-slate-50' : ''} ${expandida ? 'bg-blue-50/40' : ''}`}
                      onClick={() => d && !ehEscola && setAberta(expandida ? null : l.chave)}
                    >
                      <td className="px-4 py-2.5 font-medium text-slate-700">
                        <div className="flex items-center gap-1.5">
                          {d && !ehEscola ? (expandida ? <ChevronDown size={14} /> : <ChevronRight size={14} />) : <span className="w-3.5" />}
                          {l.nome}
                          {!l.vinculada && <span className="text-[10px] font-semibold text-amber-600 uppercase">· UA não cadastrada</span>}
                        </div>
                      </td>
                      <td className="px-3 py-2.5 text-xs font-mono text-slate-500">{l.ua || '—'}</td>
                      {d ? (<>
                        <td className="px-3 py-2.5 text-right">{d.total.toLocaleString('pt-BR')}</td>
                        <td className="px-3 py-2.5 text-right text-emerald-700">{d.alocados.toLocaleString('pt-BR')}</td>
                        <td className={`px-3 py-2.5 text-right ${sem ? 'text-red-600 font-semibold' : 'text-slate-400'}`}>{sem.toLocaleString('pt-BR')}</td>
                        <td className="px-3 py-2.5">
                          <div className="flex items-center gap-2">
                            <div className="flex-1 h-2 bg-slate-100 rounded-full overflow-hidden">
                              <div className={`h-full ${corPct(l.pct!)}`} style={{ width: `${l.pct}%` }} />
                            </div>
                            <span className="text-xs font-semibold text-slate-700 w-12 text-right">{l.pct}%</span>
                          </div>
                        </td>
                        <td className="px-4 py-2.5 text-right">{d.divisoes.length}</td>
                      </>) : (
                        <td colSpan={5} className={`px-3 py-2.5 text-xs ${l.motivo?.startsWith('Aba "') && !l.motivo.startsWith('Lendo') ? 'text-amber-700' : 'text-slate-400'}`}>
                          {l.motivo}
                        </td>
                      )}
                    </tr>
                    {expandida && d && (
                      <tr className="bg-slate-50/60">
                        <td colSpan={7} className="px-4 py-3">
                          {d.divisoes.length || sem ? (
                            <div className="space-y-1 max-w-3xl">
                              {d.divisoes.map(dv => (
                                <div key={dv.nome} className="flex items-center gap-3 text-xs">
                                  <span className="w-64 truncate text-slate-700" title={dv.nome}>{dv.nome}</span>
                                  <div className="flex-1 h-2 bg-slate-100 rounded-full overflow-hidden">
                                    <div className="h-full bg-blue-500" style={{ width: `${maior ? (dv.qtd / Math.max(maior, sem)) * 100 : 0}%` }} />
                                  </div>
                                  <span className="w-28 text-right text-slate-600">
                                    <b>{dv.qtd.toLocaleString('pt-BR')}</b> itens · {Math.round((dv.qtd / d.total) * 1000) / 10}%
                                  </span>
                                </div>
                              ))}
                              {sem > 0 && (
                                <div className="flex items-center gap-3 text-xs pt-1 border-t border-slate-200">
                                  <span className="w-64 truncate text-red-600 font-semibold">Sem divisão</span>
                                  <div className="flex-1 h-2 bg-slate-100 rounded-full overflow-hidden">
                                    <div className="h-full bg-red-400" style={{ width: `${(sem / Math.max(maior, sem)) * 100}%` }} />
                                  </div>
                                  <span className="w-28 text-right text-red-600">
                                    <b>{sem.toLocaleString('pt-BR')}</b> itens · {Math.round((sem / d.total) * 1000) / 10}%
                                  </span>
                                </div>
                              )}
                            </div>
                          ) : (
                            <p className="text-xs text-slate-400">A aba não tem itens.</p>
                          )}
                        </td>
                      </tr>
                    )}
                  </Fragment>
                );
              })}
              {!lista.length && (
                <tr><td colSpan={7} className="px-4 py-8 text-center text-slate-400">Nenhuma escola encontrada.</td></tr>
              )}
            </tbody>
          </table>
        </div>
        <p className="px-4 py-3 text-xs text-slate-400 border-t border-slate-100">
          Cada escola tem uma aba na planilha do SAM nomeada com o código UA. Item alocado = linha com a coluna "Descrição da Divisão" preenchida.
          A escola é vinculada à aba pelo código UA cadastrado na ficha da escola.
          {!ehEscola && diagnostico && (
            <details className="mt-1">
              <summary className="cursor-pointer">Abas lidas da planilha ({diagnostico.abas.length})</summary>
              <p className="mt-1 break-words">{diagnostico.abas.join(' · ')}</p>
            </details>
          )}
        </p>
      </div>
    </div>
  );
}
