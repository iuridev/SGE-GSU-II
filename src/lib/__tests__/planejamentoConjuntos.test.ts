import { describe, it, expect } from 'vitest';
import {
  calcularSaldos, sugerirRemanejamentos, resumoRede, distanciaKm, anoPlanejamentoPadrao,
  doadorasProximas, itensEmReformaPorEscola, type EscolaBase, type RespostaConjuntos, type Remanejamento,
} from '../planejamentoConjuntos';

const escola = (id: string, latitude: number | null, longitude: number | null): EscolaBase =>
  ({ id, name: `Escola ${id}`, latitude, longitude });

const resp = (school_id: string, prontos: number | null, turmas: number | null): RespostaConjuntos => ({
  id: `r-${school_id}`, ano: 2027, school_id, conjuntos_prontos: prontos,
  maior_turno: turmas == null ? null : 'MANHA', turmas_maior_turno: turmas, observacoes: null, updated_at: '',
});

const reman = (o: string, d: string, quantidade: number, status: Remanejamento['status'] = 'AUTORIZADO'): Remanejamento => ({
  id: `${o}-${d}`, ano: 2027, origem_school_id: o, destino_school_id: d, quantidade,
  distancia_km: null, sugerido: true, status, concluido_em: null, observacoes: null, created_at: '',
});

describe('planejamentoConjuntos', () => {
  it('calcula necessidade (turmas × 39) e saldo', () => {
    const [s] = calcularSaldos([escola('a', 0, 0)], [resp('a', 400, 10)], []);
    expect(s.necessidade).toBe(390);
    expect(s.saldo).toBe(10);
    expect(s.situacao).toBe('SOBRA');
  });

  it('usa a capacidade por turma definida pela URE (padrão 39)', () => {
    const saldos = calcularSaldos(
      [escola('a', 0, 0), escola('b', 0, 0.01)],
      [{ ...resp('a', 300, 10), conjuntos_por_turma: 30 }, { ...resp('b', 300, 10), conjuntos_por_turma: null }],
      [],
    );
    expect(saldos[0]).toMatchObject({ porTurma: 30, necessidade: 300, situacao: 'EQUILIBRADA' });
    expect(saldos[1]).toMatchObject({ porTurma: 39, necessidade: 390 });
  });

  it('só entra no saldo quando escola (prontos) e URE (turmas) responderam', () => {
    const saldos = calcularSaldos(
      [escola('a', 0, 0), escola('b', 0, 0.01), escola('c', 0, 0.02)],
      [resp('a', 900, null), resp('b', null, 10), resp('c', 300, 10)],
      [],
    );
    expect(saldos.map(s => s.situacao)).toEqual(['AGUARDANDO_URE', 'SEM_RESPOSTA', 'DEFICIT']);
    // 'a' tem muitos prontos mas, sem turmas, não pode doar.
    expect(sugerirRemanejamentos(saldos)).toEqual([]);
    expect(resumoRede(saldos)).toMatchObject({ responderam: 2, turmasInformadas: 2, completas: 1, deficitTotal: 90 });
  });

  it('itens em reforma: ciclo FUNAP mais recente menos o que já voltou reformado', () => {
    const m = itensEmReformaPorEscola(
      [
        { id: 'r1', escola_id: 'a', ciclo: '1', cja05_carteiras: '50', cja05_cadeiras: '50' },
        { id: 'r2', escola_id: 'a', ciclo: '2', cja05_carteiras: '20', cja05_cadeiras: '10', cja06_carteiras: '5', cja06_cadeiras: '' },
        { id: 'r3', escola_id: 'b', ciclo: '', cja06_carteiras: '8', cja06_cadeiras: '8' },
      ],
      [
        { resposta_id: 'r2', atendimento: 'ATENDIDA', recebimento_data: '2026-12-01', atend_cja05_carteiras: '10', atend_cja05_cadeiras: '4' },
        { resposta_id: 'r2', atendimento: 'ATENDIDA', recebimento_data: '', atend_cja05_carteiras: '15' },
        { resposta_id: 'r3', atendimento: 'NAO_ATENDIDA', recebimento_data: '2026-12-01', atend_cja06_carteiras: '8' },
      ],
    );
    expect(m.get('a')).toEqual({ carteiras: 15, cadeiras: 6, ciclo: 2 });
    expect(m.get('b')).toEqual({ carteiras: 8, cadeiras: 8, ciclo: 1 });
  });

  it('marca escola sem resposta e não a usa nas sugestões', () => {
    const saldos = calcularSaldos([escola('a', 0, 0), escola('b', 0, 0.01)], [resp('a', 500, 10)], []);
    expect(saldos[1].situacao).toBe('SEM_RESPOSTA');
    expect(sugerirRemanejamentos(saldos)).toEqual([]);
  });

  it('remanejamentos autorizados entram no saldo projetado; cancelados não', () => {
    const saldos = calcularSaldos(
      [escola('a', 0, 0), escola('b', 0, 0.01)],
      [resp('a', 430, 10), resp('b', 350, 10)],
      [reman('a', 'b', 30), reman('a', 'b', 5, 'CANCELADO')],
    );
    expect(saldos[0].saldoProjetado).toBe(10);
    expect(saldos[1].saldoProjetado).toBe(-10);
  });

  it('sugere a doadora mais próxima primeiro', () => {
    const saldos = calcularSaldos(
      [escola('perto', 0, 0.01), escola('longe', 0, 1), escola('falta', 0, 0)],
      [resp('perto', 400, 10), resp('longe', 500, 10), resp('falta', 360, 10)],
      [],
    );
    // falta precisa de 30; perto tem 10, longe tem 110.
    const sug = sugerirRemanejamentos(saldos);
    expect(sug).toEqual([
      expect.objectContaining({ origemId: 'perto', destinoId: 'falta', quantidade: 10 }),
      expect.objectContaining({ origemId: 'longe', destinoId: 'falta', quantidade: 20 }),
    ]);
  });

  it('respeita a reserva da doadora', () => {
    const saldos = calcularSaldos(
      [escola('a', 0, 0), escola('b', 0, 0.01)],
      [resp('a', 400, 10), resp('b', 300, 10)],
      [],
    );
    const sug = sugerirRemanejamentos(saldos, 4);
    expect(sug).toEqual([expect.objectContaining({ origemId: 'a', destinoId: 'b', quantidade: 6 })]);
  });

  it('escolas sem coordenadas ficam por último', () => {
    const saldos = calcularSaldos(
      [escola('semcoord', null, null), escola('coord', 0, 2), escola('falta', 0, 0)],
      [resp('semcoord', 500, 10), resp('coord', 400, 10), resp('falta', 380, 10)],
      [],
    );
    const sug = sugerirRemanejamentos(saldos);
    expect(sug[0]).toEqual(expect.objectContaining({ origemId: 'coord', quantidade: 10 }));
    expect(doadorasProximas(saldos, 'falta').map(d => d.saldo.escola.id)).toEqual(['coord', 'semcoord']);
  });

  it('resumo da rede', () => {
    const saldos = calcularSaldos(
      [escola('a', 0, 0), escola('b', 0, 0.01), escola('c', 0, 0.02)],
      [resp('a', 400, 10), resp('b', 300, 10)],
      [],
    );
    const r = resumoRede(saldos);
    expect(r).toMatchObject({ totalEscolas: 3, responderam: 2, deficitTotal: 90, sobraTotal: 10, saldoRede: -80 });
  });

  it('distância em km e ano padrão', () => {
    expect(distanciaKm({ latitude: 0, longitude: 0 }, { latitude: 0, longitude: 1 })!).toBeCloseTo(111.19, 1);
    expect(anoPlanejamentoPadrao(new Date(2026, 11, 5))).toBe(2027);
    expect(anoPlanejamentoPadrao(new Date(2027, 1, 10))).toBe(2027);
  });
});
