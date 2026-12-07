import { describe, it, expect } from 'vitest';
import {
  parseAmount,
  parseDate,
  parseOFX,
  parseCSV,
  matchStatement,
} from '../src/lib/finance/importer';
import { emptyData } from '../src/lib/finance/engine';

const base = () => {
  const d = emptyData();
  d.accounts = [{ id: 'a', name: 'Conta', opening_cents: 0, opened_on: '2026-01-01' }];
  d.cards = [{ id: 'c', name: 'Nubank' }];
  d.purchases = [{ id: 'pu', card_id: 'c', amount_cents: 120000, count: 1 }];
  d.invoices = [{ id: 'i', card_id: 'c', due_date: '2026-12-15' }];
  d.installments = [
    { id: 'in', purchase_id: 'pu', invoice_id: 'i', amount_cents: 120000, number: 1 },
  ];
  d.transactions = [
    {
      id: 'sal',
      kind: 'income',
      description: 'Salário',
      amount_cents: 955277,
      due_date: '2026-12-05',
      account_id: 'a',
    },
    {
      id: 'rent',
      kind: 'expense',
      description: 'Aluguel apartamento',
      amount_cents: 150000,
      due_date: '2026-12-10',
      account_id: 'a',
    },
    {
      id: 'luz',
      kind: 'expense',
      description: 'Energia elétrica',
      amount_cents: 37000,
      due_date: '2026-12-02',
      account_id: 'a',
    },
  ];
  d.debts = [
    {
      id: 'car',
      name: 'Carro',
      balance_cents: 3000000,
      rate_bps: 0,
      payment_cents: 87827,
      due_date: '2026-12-10',
    },
  ];
  return d;
};

describe('Importação de extrato', () => {
  it('lê valores e datas nos formatos dos bancos', () => {
    expect(parseAmount('1.234,56')).toBe(123456);
    expect(parseAmount('-1234.56')).toBe(-123456);
    expect(parseAmount('R$ -850,00')).toBe(-85000);
    expect(parseAmount('(123,45)')).toBe(-12345);
    expect(parseAmount('1.500')).toBe(150000);
    expect(parseAmount('370')).toBe(37000);
    expect(parseDate('20261205120000[-3:BRT]')).toBe('2026-12-05');
    expect(parseDate('05/12/2026')).toBe('2026-12-05');
    expect(parseDate('2026-12-05')).toBe('2026-12-05');
  });
  it('lê OFX e CSV com cabeçalho ou colunas de crédito e débito', () => {
    const ofx = `<OFX><BANKTRANLIST>
<STMTTRN><TRNTYPE>CREDIT<DTPOSTED>20261205<TRNAMT>9552.77<FITID>1<MEMO>PIX RECEBIDO EMPRESA
</STMTTRN><STMTTRN><TRNTYPE>DEBIT<DTPOSTED>20261203<TRNAMT>-850.00<FITID>2<NAME>FINANC VEICULO</STMTTRN>
</BANKTRANLIST></OFX>`;
    expect(parseOFX(ofx)).toEqual([
      { date: '2026-12-05', amount_cents: 955277, description: 'PIX RECEBIDO EMPRESA', fitid: '1' },
      { date: '2026-12-03', amount_cents: -85000, description: 'FINANC VEICULO', fitid: '2' },
    ]);
    const csv =
      'Data;Histórico;Valor\n05/12/2026;"Pix aluguel; apto";-1.500,00\n02/12/2026;Conta de luz;-370,00\n';
    expect(parseCSV(csv).map((r) => [r.date, r.description, r.amount_cents])).toEqual([
      ['2026-12-05', 'Pix aluguel; apto', -150000],
      ['2026-12-02', 'Conta de luz', -37000],
    ]);
    const split =
      'Data,Descrição,Crédito,Débito\n2026-12-05,Salário,"9.552,77",\n2026-12-06,Mercado,,"210,40"';
    expect(parseCSV(split).map((r) => r.amount_cents)).toEqual([955277, -21040]);
  });
  it('liga movimentos a lançamentos, faturas e dívidas sem usar o mesmo registro duas vezes', () => {
    const d = base();
    const result = matchStatement(d, 'a', [
      { date: '2026-12-05', amount_cents: 955277, description: 'PIX EMPRESA' },
      { date: '2026-12-09', amount_cents: -150000, description: 'PIX ALUGUEL' },
      { date: '2026-12-09', amount_cents: -150000, description: 'OUTRO PIX' },
      { date: '2026-12-14', amount_cents: -120000, description: 'PAGTO FATURA' },
      { date: '2026-12-03', amount_cents: -85000, description: 'FINANC VEICULO' },
      { date: '2026-12-06', amount_cents: -21040, description: 'MERCADO' },
    ]);
    expect(result.map((r) => r.status)).toEqual([
      'match',
      'match',
      'none',
      'match',
      'debt',
      'none',
    ]);
    expect(result[0].target.payload.transaction_id).toBe('sal');
    expect(result[3].target.payload.invoice_id).toBe('i');
    expect(result[4].target.discount).toBe(2827);
  });
  it('reconhece o que já foi registrado e aceita pagamento parcial com descrição parecida', () => {
    const d = base();
    d.payments = [
      {
        id: 'p',
        transaction_id: 'luz',
        account_id: 'a',
        amount_cents: 37000,
        paid_on: '2026-12-02',
      },
    ];
    const result = matchStatement(d, 'a', [
      { date: '2026-12-02', amount_cents: -37000, description: 'ENEL' },
      { date: '2026-12-09', amount_cents: -50000, description: 'Aluguel parte 1' },
    ]);
    expect(result[0].status).toBe('registered');
    expect(result[1].status).toBe('match');
    expect(result[1].target.partial).toBe(true);
  });
});
