import { describe, it, expect } from 'vitest';
import {
  referencia, proximoNumero, numeroEmUso, buscarEmails, normalizarSetor, setoresDisponiveis,
  resumoDestinatarios, enviadoParaEscola, type EmailEnviado,
} from '../emailsEnviados';

const base: EmailEnviado = {
  id: '1', setor: 'SEOM', ano: 2026, numero: 7, data_envio: '2026-03-10',
  assunto: 'Limpeza de caixa d\'água', corpo: 'Prezados diretores, solicitamos o envio do laudo.',
  todas_escolas: false, escolas: [{ id: 'a', nome: 'EE João Ramalho' }],
  destinatarios_outros: '', observacoes: '', criado_por: '', criado_em: '', atualizado_por: '', atualizado_em: '',
};
const mk = (p: Partial<EmailEnviado>): EmailEnviado => ({ ...base, ...p });

describe('emailsEnviados', () => {
  it('formata a referência com dois dígitos', () => {
    expect(referencia(base)).toBe('E-mail SEOM nº 07/2026');
    expect(referencia(mk({ numero: 123 }))).toBe('E-mail SEOM nº 123/2026');
  });

  it('próximo número é por setor e ano', () => {
    const emails = [mk({ numero: 3 }), mk({ id: '2', numero: 9, setor: 'SEFISC' }), mk({ id: '3', numero: 20, ano: 2025 })];
    expect(proximoNumero(emails, 'SEOM', 2026)).toBe(4);
    expect(proximoNumero(emails, 'SEFISC', 2026)).toBe(10);
    expect(proximoNumero(emails, 'SEOM', 2027)).toBe(1);
  });

  it('detecta número em uso, ignorando o próprio registro', () => {
    const emails = [base];
    expect(numeroEmUso(emails, 'SEOM', 2026, 7)).toBe(true);
    expect(numeroEmUso(emails, 'SEOM', 2026, 7, '1')).toBe(false);
    expect(numeroEmUso(emails, 'SEFISC', 2026, 7)).toBe(false);
  });

  it('normaliza setor', () => {
    expect(normalizarSetor(' Seom ')).toBe('SEOM');
    expect(normalizarSetor('Ser. Fin')).toBe('SERFIN');
  });

  it('lista setores padrão e extras', () => {
    expect(setoresDisponiveis([mk({ setor: 'SEFIN' }), base])).toEqual(['SEOM', 'SEFISC', 'SEFIN']);
  });

  it('busca por número, nº/ano, setor, assunto, texto e escola', () => {
    const emails = [base, mk({ id: '2', numero: 17, assunto: 'Energia' }), mk({ id: '3', setor: 'SEFISC', numero: 7, assunto: 'Merenda' })];
    expect(buscarEmails(emails, '7').map(e => e.id)).toEqual(['1', '3']);
    expect(buscarEmails(emails, 'seom nº 07').map(e => e.id)).toEqual(['1']);
    expect(buscarEmails(emails, 'SEOM nº 07/2026').map(e => e.id)).toEqual(['1']);
    expect(buscarEmails(emails, '17/26').map(e => e.id)).toEqual(['2']);
    expect(buscarEmails(emails, 'caixa dagua').map(e => e.id)).toEqual([]);
    expect(buscarEmails(emails, 'caixa').map(e => e.id)).toEqual(['1']);
    expect(buscarEmails(emails, 'laudo joao').length).toBe(3);
    expect(buscarEmails(emails, '').length).toBe(3);
  });

  it('resume destinatários e verifica escola', () => {
    expect(resumoDestinatarios(base)).toBe('EE João Ramalho');
    expect(resumoDestinatarios(mk({ todas_escolas: true, destinatarios_outros: 'Supervisores' }))).toBe('Todas as escolas + Supervisores');
    expect(enviadoParaEscola(base, 'a')).toBe(true);
    expect(enviadoParaEscola(base, 'b')).toBe(false);
    expect(enviadoParaEscola(mk({ todas_escolas: true, escolas: [] }), 'b')).toBe(true);
  });
});
