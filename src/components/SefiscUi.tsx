// Componentes visuais compartilhados pelas telas da SEFISC.
import type { ReactNode } from 'react';
import { AlertOctagon, AlertTriangle, ArrowDownRight, ArrowUpRight, Minus } from 'lucide-react';
import { num, type Alerta } from '../lib/sefisc';

export function Kpi({ titulo, valor, sub, delta, icone }: {
  titulo: string; valor: string; sub?: string;
  delta?: { valor: number | null; fmt: (n: number) => string; inverso?: boolean } | null;
  icone: ReactNode;
}) {
  let deltaEl: ReactNode = null;
  if (delta && delta.valor !== null) {
    const v = Math.round(delta.valor * 100) / 100;
    const bom = delta.inverso ? v < 0 : v > 0;
    const Icon = v === 0 ? Minus : v > 0 ? ArrowUpRight : ArrowDownRight;
    deltaEl = (
      <span className={`inline-flex items-center gap-0.5 text-xs font-semibold ${v === 0 ? 'text-slate-500' : bom ? 'text-emerald-700' : 'text-red-700'}`}>
        <Icon size={14} />
        {v === 0 ? 'estável' : delta.fmt(Math.abs(v))}
        <span className="font-normal text-slate-400 ml-1">vs. mês ant.</span>
      </span>
    );
  }
  return (
    <div className="bg-white rounded-xl border border-slate-200 shadow-sm p-4">
      <div className="flex items-center justify-between">
        <span className="text-[11px] font-bold uppercase tracking-wide text-slate-500">{titulo}</span>
        <span className="text-slate-400">{icone}</span>
      </div>
      <div className="mt-2 text-2xl font-bold text-slate-900 tabular-nums">{valor}</div>
      {sub && <div className="text-xs text-slate-500 mt-0.5">{sub}</div>}
      {deltaEl && <div className="mt-2">{deltaEl}</div>}
    </div>
  );
}

export function SeloSeveridade({ s }: { s: Alerta['severidade'] }) {
  return s === 'critico' ? (
    <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-red-50 text-red-700 border border-red-200 text-[10px] font-bold uppercase">
      <AlertOctagon size={11} /> Crítico
    </span>
  ) : (
    <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-amber-50 text-amber-800 border border-amber-200 text-[10px] font-bold uppercase">
      <AlertTriangle size={11} /> Atenção
    </span>
  );
}

export function Variacao({ v }: { v: number | null }) {
  if (v === null) return <span className="text-slate-300">—</span>;
  if (Math.abs(v) < 0.005) return <span className="text-slate-400">0</span>;
  return (
    <span className={`font-semibold ${v > 0 ? 'text-emerald-700' : 'text-red-700'}`}>
      {v > 0 ? '+' : '−'}{num(Math.abs(v), 1)}
    </span>
  );
}

export function CartaoGrafico({ titulo, sub, children }: { titulo: string; sub?: string; children: ReactNode }) {
  return (
    <div className="bg-white rounded-xl border border-slate-200 shadow-sm p-5">
      <h3 className="font-bold text-slate-800 text-sm">{titulo}</h3>
      {sub && <p className="text-xs text-slate-500">{sub}</p>}
      <div className="h-56 mt-3">{children}</div>
    </div>
  );
}
