import { describe, expect, it } from 'vitest';
import {
  calcularAlertas, consolidarAte, lerPlanilha, maioresMelhoras, mesesSeguidosComGlosa, paraNumero, resumirMes, serieMensal,
  type LinhaFiscalizacao,
} from '../sefisc';

const CAB = ['Contrato', 'Processo', 'Código Escola', 'Escola', 'Código Diretoria', 'Diretoria', 'Ano', 'Mês', 'Status',
  'Preenchimento', 'Nota', 'Percentual Liberação', 'Valor Cronograma', 'Valor a Pagar', 'Diferença'];

const linha = (codigo: string, ano: number, mes: number, nota: number, lib: number, crono = 1000): LinhaFiscalizacao => ({
  contrato: '264/24', processo: 'p', codigo_escola: codigo, escola_nome: `Escola ${codigo}`, diretoria: 'GUARULHOS SUL',
  ano, mes, status: 'Finalizado', preenchimento: 'Fiscalizacao Completa', nota, percentual_liberacao: lib,
  valor_cronograma: crono, valor_pagar: (crono * lib) / 100, diferenca: crono - (crono * lib) / 100,
});

describe('lerPlanilha', () => {
  it('lê o formato exportado e detecta o período', () => {
    const r = lerPlanilha([
      CAB,
      ['264/24', '20241013408', 907078, 'AGOSTINHO CANO', '080277', 'GUARULHOS SUL', 2026, 11, 'Finalizado', 'Fiscalizacao Completa', 92.8, 100, 9145.54, 9145.54, 0],
      ['264/24', '20241013408', '006336', 'JOAO DE ALMEIDA BARBOSA', '080277', 'GUARULHOS SUL', 2026, 11, 'Finalizado', 'Fiscalizacao Completa', '66,93', '80', '13.176,07', 10540.86, 2635.21],
      [],
    ]);
    expect(r.erros).toEqual([]);
    expect(r.periodo).toEqual({ ano: 2026, mes: 11 });
    expect(r.linhas).toHaveLength(2);
    expect(r.linhas[1]).toMatchObject({ codigo_escola: '6336', nota: 66.93, percentual_liberacao: 80, valor_cronograma: 13176.07 });
  });

  it('acusa cabeçalho ausente e escolas repetidas', () => {
    expect(lerPlanilha([['a', 'b']]).erros[0]).toMatch(/Código Escola/);
    const r = lerPlanilha([CAB, ['', '', 1, 'X', '', '', 2026, 1, '', '', 90, 100, 1, 1, 0], ['', '', 1, 'X', '', '', 2026, 1, '', '', 90, 100, 1, 1, 0]]);
    expect(r.linhas).toHaveLength(1);
    expect(r.erros[0]).toMatch(/repetida/);
  });

  it('paraNumero aceita formatos BR e US', () => {
    expect(paraNumero('1.234,56')).toBe(1234.56);
    expect(paraNumero('1234.56')).toBe(1234.56);
    expect(paraNumero('R$ 10,00')).toBe(10);
    expect(paraNumero('')).toBeNull();
  });
});

describe('resumirMes', () => {
  it('soma valores, glosa e faixas', () => {
    const r = resumirMes([linha('1', 2026, 11, 100, 100), linha('2', 2026, 11, 85, 90), linha('3', 2026, 11, 66, 80)]);
    expect(r.escolas).toBe(3);
    expect(r.totalCronograma).toBe(3000);
    expect(r.totalGlosa).toBe(300);
    expect(r.pctGlosa).toBe(10);
    expect(r.escolasComGlosa).toBe(2);
    expect(r.porFaixaLiberacao).toEqual({ '100': 1, '90': 1, '80': 1, menor: 0 });
    expect(r.notaMediana).toBe(85);
  });
});

describe('alertas e evolução', () => {
  const dados = [
    linha('A', 2026, 9, 85, 90), linha('A', 2026, 10, 84, 90), linha('A', 2026, 11, 86, 90), // reincidente crítico
    linha('B', 2026, 10, 98, 100), linha('B', 2026, 11, 86, 90), // queda + glosa
    linha('C', 2026, 10, 100, 100), linha('C', 2026, 11, 100, 100), // sem alerta
    linha('D', 2026, 11, 60, 80), // crítico por nota
    linha('E', 2026, 10, 70, 80), linha('E', 2026, 11, 95, 100), // melhora
  ];

  it('conta meses seguidos com glosa, parando em mês sem glosa', () => {
    expect(mesesSeguidosComGlosa(dados.filter((l) => l.codigo_escola === 'A'), 2026, 11)).toBe(3);
    expect(mesesSeguidosComGlosa(dados.filter((l) => l.codigo_escola === 'B'), 2026, 11)).toBe(1);
  });

  it('classifica e ordena os alertas', () => {
    const al = calcularAlertas(dados, 2026, 11);
    const por = Object.fromEntries(al.map((a) => [a.linha.codigo_escola, a]));
    expect(Object.keys(por).sort()).toEqual(['A', 'B', 'D']);
    expect(por.A.severidade).toBe('critico');
    expect(por.B.severidade).toBe('atencao');
    expect(por.B.variacaoNota).toBe(-12);
    expect(por.D.severidade).toBe('critico');
    expect(al[0].linha.codigo_escola).toBe('D');
  });

  it('série mensal em ordem cronológica e maiores melhoras', () => {
    expect(serieMensal(dados).map((p) => p.rotulo)).toEqual(['set/26', 'out/26', 'nov/26']);
    expect(maioresMelhoras(dados, 2026, 11)[0]).toMatchObject({ variacao: 25 });
  });
});

describe('Merenda (liberação proporcional)', () => {
  it('lê o export da Merenda e descreve a glosa sem erro de arredondamento', () => {
    const r = lerPlanilha([
      CAB,
      ['2329/26', '20260447259', 907078, 'AGOSTINHO CANO', '080277', 'GUARULHOS SUL', 2026, 9, 'Finalizado', 'Fiscalizacao Completa', 90.94, 90.94, 18366, 16702.04, 1663.96],
    ]);
    expect(r.periodo).toEqual({ ano: 2026, mes: 9 });
    const [a] = calcularAlertas(r.linhas, 2026, 9);
    expect(a.motivos).toContain('Glosa de 9,1%');
  });
});

describe('cruzarContratos', () => {
  it('junta a escola nos contratos e prioriza quem tem problema em mais de um', async () => {
    const { cruzarContratos } = await import('../sefisc');
    const limpeza = [linha('A', 2026, 9, 70, 80), linha('B', 2026, 9, 100, 100), linha('C', 2026, 9, 85, 90)];
    const merenda = [linha('A', 2026, 9, 85, 85), linha('B', 2026, 9, 100, 100), linha('D', 2026, 9, 99, 99)];
    const r = cruzarContratos({ LIMPEZA: limpeza, MERENDA: merenda }, 2026, 9);
    const por = Object.fromEntries(r.map((e) => [e.codigo, e]));
    expect(r[0].codigo).toBe('A');
    expect(por.A).toMatchObject({ contratos: 2, contratosComAlerta: 2, contratosCriticos: 1, notaMedia: 77.5, glosaTotal: 350 });
    expect(por.B).toMatchObject({ contratos: 2, contratosComAlerta: 0, glosaTotal: 0 });
    expect(por.C.contratos).toBe(1);
    expect(por.D.porServico.LIMPEZA).toBeUndefined();
  });
});

describe('consolidarAte', () => {
  const base = [
    linha('1', 2026, 9, 90, 100), linha('2', 2026, 9, 75, 90),
    linha('1', 2026, 10, 92, 100), linha('2', 2026, 10, 65, 80),
    linha('1', 2026, 11, 95, 100), linha('2', 2026, 11, 85, 100),
    linha('1', 2026, 12, 50, 70),
  ];

  it('considera só os meses até o escolhido', () => {
    const c = consolidarAte(base, 2026, 11)!;
    expect(c.pontos.map((p) => p.mes)).toEqual([9, 10, 11]);
    expect(c.inicio).toEqual({ ano: 2026, mes: 9 });
    expect(c.fim).toEqual({ ano: 2026, mes: 11 });
    expect(c.totalGlosa).toBe(100 + 200);
    expect(c.totalCronograma).toBe(6000);
    expect(c.pctGlosa).toBe(5);
  });

  it('calcula indicadores por escola e reincidência', () => {
    const c = consolidarAte(base, 2026, 11)!;
    const e2 = c.escolas.find((e) => e.codigo === '2')!;
    expect(e2).toMatchObject({ meses: 3, notaMin: 65, tendencia: 10, mesesComGlosa: 2, maiorSequenciaGlosa: 2, glosaTotal: 300 });
    expect(c.escolasReincidentes).toBe(1);
    expect(c.escolasComGlosaNoPeriodo).toBe(1);
    expect(c.pontos[1].alertasCriticos).toBe(1);
    expect(c.melhorMes?.mes).toBe(11);
    expect(c.piorMes?.mes).toBe(10);
  });

  it('retorna null sem dados', () => {
    expect(consolidarAte(base, 2025, 1)).toBeNull();
  });
});
