import { cashEntries, transactionState, invoiceState, debtReminders } from './engine';
import { addMonths } from './dates';

// Bank statement import: parse OFX or CSV and suggest which open record each movement settles.

const iso = (y, m, d) => `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;

export function parseDate(raw) {
  const v = String(raw || '').trim();
  let m = v.match(/^(\d{4})(\d{2})(\d{2})/);
  if (m) return iso(m[1], m[2], m[3]);
  m = v.match(/^(\d{4})-(\d{1,2})-(\d{1,2})/);
  if (m) return iso(m[1], m[2], m[3]);
  m = v.match(/^(\d{1,2})[/.-](\d{1,2})[/.-](\d{2,4})/);
  if (m) return iso(m[3].length === 2 ? `20${m[3]}` : m[3], m[2], m[1]);
  return null;
}

// Accepts "1.234,56", "-1234.56", "R$ 1.234,56", "(123,45)" and "123,45 D".
export function parseAmount(raw) {
  let v = String(raw ?? '').trim();
  if (!v) return null;
  const negative = /-/.test(v) || /^\(.*\)$/.test(v) || /\sD$/i.test(v);
  v = v.replace(/[^\d.,]/g, '');
  if (!v) return null;
  const comma = v.lastIndexOf(','),
    dot = v.lastIndexOf('.');
  const decimalSep = comma > dot ? ',' : dot > comma ? '.' : null;
  let integer = v,
    fraction = '';
  if (decimalSep) {
    const i = v.lastIndexOf(decimalSep);
    const tail = v.slice(i + 1);
    // A lone separator followed by exactly 3 digits is a thousands separator ("1.234").
    if (tail.length !== 3 || v.split(decimalSep).length > 2 || (comma >= 0 && dot >= 0)) {
      integer = v.slice(0, i);
      fraction = tail;
    }
  }
  integer = integer.replace(/[.,]/g, '');
  const cents = Number(integer || '0') * 100 + Number((fraction + '00').slice(0, 2));
  if (!Number.isFinite(cents)) return null;
  return negative ? -cents : cents;
}

export function parseOFX(text) {
  const blocks = text.split(/<STMTTRN>/i).slice(1);
  const tag = (block, name) => {
    const m = block.match(new RegExp(`<${name}>([^<\\r\\n]*)`, 'i'));
    return m ? m[1].trim() : '';
  };
  return blocks
    .map((b) => {
      const amount = parseAmount(tag(b, 'TRNAMT').replace(',', '.'));
      return {
        date: parseDate(tag(b, 'DTPOSTED')),
        amount_cents: amount,
        description: tag(b, 'MEMO') || tag(b, 'NAME') || 'Movimento do banco',
        fitid: tag(b, 'FITID'),
      };
    })
    .filter((r) => r.date && r.amount_cents);
}

function splitLine(line, sep) {
  const out = [];
  let cur = '',
    quoted = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (ch === '"') {
      if (quoted && line[i + 1] === '"') {
        cur += '"';
        i++;
      } else quoted = !quoted;
    } else if (ch === sep && !quoted) {
      out.push(cur.trim());
      cur = '';
    } else cur += ch;
  }
  out.push(cur.trim());
  return out;
}

const norm = (s) =>
  String(s || '')
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase();

// CSV exports differ per bank: find the date, description and amount columns by header or content.
export function parseCSV(text) {
  const lines = text.split(/\r?\n/).filter((l) => l.trim());
  if (!lines.length) return [];
  const sep = [';', ',', '\t'].reduce((best, s) =>
    lines[0].split(s).length > lines[0].split(best).length ? s : best,
  );
  const rows = lines.map((l) => splitLine(l, sep));
  const header = rows[0].map(norm);
  const find = (...names) => header.findIndex((h) => names.some((n) => h.includes(n)));
  let dateCol = find('data', 'date'),
    descCol = find('descri', 'historico', 'lancamento', 'memo', 'detalhe', 'title'),
    amountCol = find('valor', 'amount', 'quantia', 'montante'),
    creditCol = find('credito', 'entrada'),
    debitCol = find('debito', 'saida');
  const hasHeader = dateCol >= 0 || amountCol >= 0 || creditCol >= 0;
  const body = hasHeader ? rows.slice(1) : rows;
  if (!hasHeader) {
    const sample = body[0] || [];
    dateCol = sample.findIndex((c) => parseDate(c));
    amountCol = sample.findLastIndex((c, i) => i !== dateCol && parseAmount(c) !== null);
    descCol = sample.findIndex((c, i) => i !== dateCol && i !== amountCol && /[a-z]/i.test(c));
  }
  return body
    .map((cols, i) => {
      let amount = amountCol >= 0 ? parseAmount(cols[amountCol]) : null;
      if (amount === null && (creditCol >= 0 || debitCol >= 0)) {
        const credit = Math.abs(parseAmount(cols[creditCol]) || 0),
          debit = Math.abs(parseAmount(cols[debitCol]) || 0);
        amount = credit - debit;
      }
      return {
        date: parseDate(cols[dateCol]),
        amount_cents: amount,
        description: (descCol >= 0 && cols[descCol]) || 'Movimento do banco',
        fitid: `csv-${i}`,
      };
    })
    .filter((r) => r.date && r.amount_cents);
}

export function parseStatement(text, fileName = '') {
  return /<OFX>|<STMTTRN>/i.test(text) || /\.ofx$/i.test(fileName)
    ? parseOFX(text)
    : parseCSV(text);
}

const daysApart = (a, b) =>
  Math.abs(Date.parse(a + 'T12:00:00Z') - Date.parse(b + 'T12:00:00Z')) / 86400000;

const words = (s) =>
  new Set(
    norm(s)
      .split(/[^a-z0-9]+/)
      .filter((w) => w.length > 3),
  );
const sharesWord = (a, b) => {
  const wa = words(a);
  return [...words(b)].some((w) => wa.has(w));
};

// For each bank movement, returns: registered (already in FinanceHub), match (an open bill,
// receipt or invoice with the same amount), debt (a financing installment, which needs the
// principal/interest form) or none. Each open record is used at most once.
export function matchStatement(data, accountId, movements) {
  const existing = cashEntries(data).filter((e) => e.account === accountId);
  const usedExisting = new Set();
  const open = [
    ...data.transactions
      .filter((t) => !t.canceled)
      .map((t) => ({ t, remaining: transactionState(data, t).remaining }))
      .filter((x) => x.remaining > 0)
      .map(({ t, remaining }) => ({
        key: `tx-${t.id}`,
        kind: 'transaction',
        sign: t.kind === 'income' ? 1 : -1,
        amount: remaining,
        date: t.due_date,
        label: t.description,
        sameAccount: t.account_id === accountId,
        payload: { transaction_id: t.id, invoice_id: null },
      })),
    ...data.invoices
      .map((i) => ({ i, remaining: invoiceState(data, i).remaining }))
      .filter((x) => x.remaining > 0)
      .map(({ i, remaining }) => ({
        key: `inv-${i.id}`,
        kind: 'invoice',
        sign: -1,
        amount: remaining,
        date: i.due_date,
        label: `Fatura ${data.cards.find((c) => c.id === i.card_id)?.name || 'do cartão'}`,
        sameAccount: false,
        payload: { transaction_id: null, invoice_id: i.id },
      })),
  ];
  const debts = debtReminders(data);
  const used = new Set();
  return movements.map((m, index) => {
    const value = m.amount_cents,
      abs = Math.abs(value);
    const done = existing.find(
      (e) => !usedExisting.has(e.id) && e.value === value && daysApart(e.date, m.date) <= 3,
    );
    if (done) {
      usedExisting.add(done.id);
      return { ...m, index, status: 'registered', target: { label: done.label } };
    }
    const sign = value > 0 ? 1 : -1;
    const candidates = open
      .filter((c) => !used.has(c.key) && c.sign === sign && daysApart(c.date, m.date) <= 45)
      .map((c) => {
        const exact = c.amount === abs;
        const partial = !exact && abs < c.amount && sharesWord(c.label, m.description);
        if (!exact && !partial) return null;
        const score =
          (exact ? 0 : 50) +
          daysApart(c.date, m.date) -
          (c.sameAccount ? 5 : 0) -
          (sharesWord(c.label, m.description) ? 10 : 0);
        return { ...c, score, partial };
      })
      .filter(Boolean)
      .sort((a, b) => a.score - b.score);
    if (candidates[0]) {
      used.add(candidates[0].key);
      return { ...m, index, status: 'match', target: candidates[0] };
    }
    if (sign < 0) {
      const debt = debts.find(
        (d) =>
          !used.has(`debt-${d.id}`) &&
          abs <= d.amount_cents &&
          abs >= d.amount_cents * 0.8 &&
          daysApart(d.due_date, m.date) <= 35,
      );
      if (debt) {
        used.add(`debt-${debt.id}`);
        return {
          ...m,
          index,
          status: 'debt',
          target: {
            key: `debt-${debt.id}`,
            label: debt.description,
            debt: debt.debt,
            installment: debt.amount_cents,
            principal: debt.principal_cents,
            interest: debt.interest_cents,
            discount: debt.amount_cents - abs,
            next_due_date: addMonths(debt.due_date, 1, Number(debt.due_date.slice(8))),
          },
        };
      }
    }
    return { ...m, index, status: 'none', target: null };
  });
}
