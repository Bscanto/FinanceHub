import { addMonths, monthOf, today, monthLabel, addDays } from './dates';
import { percentage, splitCents, money } from './money';
export const TABLES = [
  'profiles',
  'accounts',
  'categories',
  'transactions',
  'recurrences',
  'cards',
  'purchases',
  'installments',
  'invoices',
  'payments',
  'transfers',
  'budgets',
  'goals',
  'debts',
  'debt_payments',
  'investments',
  'investment_events',
  'assets',
  'scenarios',
  'notifications',
];
export const emptyData = () => Object.fromEntries(TABLES.map((t) => [t, []]));
export const sum = (rows, key = 'amount_cents') =>
  rows.reduce((s, r) => s + Number(typeof key === 'function' ? key(r) : r[key] || 0), 0);
export function transactionState(data, tx) {
  const paid = sum(data.payments.filter((p) => p.transaction_id === tx.id));
  return {
    paid,
    remaining: tx.canceled ? 0 : tx.amount_cents - paid,
    status: tx.canceled
      ? 'Cancelado'
      : paid >= tx.amount_cents
        ? tx.kind === 'income'
          ? 'Recebido'
          : 'Pago'
        : paid
          ? 'Parcial'
          : 'Previsto',
  };
}
export function invoiceState(data, invoice) {
  const active = new Set(data.purchases.filter((p) => !p.canceled).map((p) => p.id));
  const total = sum(
    data.installments.filter((i) => i.invoice_id === invoice.id && active.has(i.purchase_id)),
  );
  const paid = sum(data.payments.filter((p) => p.invoice_id === invoice.id));
  return { total, paid, remaining: total - paid };
}
export function cashEntries(data) {
  const transactions = new Map(data.transactions.map((t) => [t.id, t]));
  const invoices = new Map(data.invoices.map((i) => [i.id, i]));
  const cards = new Map(data.cards.map((c) => [c.id, c]));
  const accounts = new Map(data.accounts.map((a) => [a.id, a]));
  const debts = new Map(data.debts.map((d) => [d.id, d]));
  const investments = new Map(data.investments.map((i) => [i.id, i]));
  return [
    ...data.payments.map((p) => {
      const tx = transactions.get(p.transaction_id);
      const card = p.invoice_id && cards.get(invoices.get(p.invoice_id)?.card_id);
      return {
        id: p.id,
        account: p.account_id,
        date: p.paid_on,
        value: p.amount_cents * (tx?.kind === 'income' ? 1 : -1),
        type: p.invoice_id ? 'invoice' : tx?.kind === 'income' ? 'income' : 'expense',
        label: p.invoice_id
          ? `Fatura ${card?.name || 'do cartão'}`
          : tx?.description || 'Pagamento',
      };
    }),
    ...data.transfers.flatMap((t) => [
      {
        id: `${t.id}-out`,
        account: t.source_id,
        date: t.transferred_on,
        value: -t.amount_cents,
        type: 'transfer',
        label: `Transferência para ${accounts.get(t.destination_id)?.name || 'outra conta'}`,
      },
      {
        id: `${t.id}-in`,
        account: t.destination_id,
        date: t.transferred_on,
        value: t.amount_cents,
        type: 'transfer',
        label: `Transferência de ${accounts.get(t.source_id)?.name || 'outra conta'}`,
      },
    ]),
    ...data.debt_payments.map((p) => ({
      id: p.id,
      account: p.account_id,
      date: p.paid_on,
      value: -debtPaymentCash(p),
      type: 'debt',
      label: `Pagamento ${debts.get(p.debt_id)?.name || 'de dívida'}`,
    })),
    ...data.investment_events
      .filter((e) => e.kind !== 'yield')
      .map((e) => ({
        id: e.id,
        account: e.account_id,
        date: e.event_date,
        value: e.amount_cents * (e.kind === 'withdrawal' ? 1 : -1),
        type: 'investment',
        label: `${e.kind === 'withdrawal' ? 'Resgate de' : 'Aporte em'} ${investments.get(e.investment_id)?.name || 'investimento'}`,
      })),
  ];
}
// Early-payment discount lowers the cash paid; the debt still drops by the full principal.
export const debtPaymentCash = (p) =>
  p.principal_cents + p.interest_cents - (p.discount_cents || 0);
export function accountBalance(data, account, asOf = today()) {
  return (
    (account.opened_on <= asOf ? account.opening_cents : 0) +
    sum(
      cashEntries(data).filter((e) => e.account === account.id && e.date <= asOf),
      'value',
    )
  );
}
export const cashBalance = (data, date = today()) =>
  sum(data.accounts, (a) => accountBalance(data, a, date));
export function investmentBalance(data, investment, asOf = today()) {
  return (
    (investment.opened_on <= asOf ? investment.opening_cents : 0) +
    sum(
      data.investment_events.filter(
        (e) => e.investment_id === investment.id && e.event_date <= asOf,
      ),
      (e) => (e.kind === 'withdrawal' ? -e.amount_cents : e.amount_cents),
    )
  );
}
export function netWorth(data, date = today()) {
  const cardDebt =
    sum(data.purchases.filter((p) => !p.canceled && p.purchased_on <= date)) -
    sum(data.payments.filter((p) => p.invoice_id && p.paid_on <= date));
  const debt = sum(
    data.debts.filter((d) => !d.balance_on || d.balance_on <= date),
    (d) =>
      d.balance_cents +
      sum(
        data.debt_payments.filter((p) => p.debt_id === d.id && p.paid_on > date),
        'principal_cents',
      ),
  );
  return (
    cashBalance(data, date) +
    sum(data.investments, (i) => investmentBalance(data, i, date)) +
    sum(
      data.assets.filter((a) => a.valued_on <= date),
      'value_cents',
    ) -
    debt -
    cardDebt
  );
}
// Expense recognition occurs on installment due month; invoice payments only affect cash.
export function recognizedEntries(data) {
  const purchases = new Map(data.purchases.filter((p) => !p.canceled).map((p) => [p.id, p]));
  const invoices = new Map(data.invoices.map((i) => [i.id, i]));
  return [
    ...data.transactions
      .filter((t) => !t.canceled)
      .map((t) => ({ ...t, date: t.competence, source: 'transaction' })),
    ...data.installments
      .filter((i) => purchases.has(i.purchase_id))
      .map((i) => {
        const purchase = purchases.get(i.purchase_id);
        return {
          ...i,
          kind: 'expense',
          category_id: purchase.category_id,
          card_id: purchase.card_id,
          description: `${purchase.description} · ${i.number}/${purchase.count}`,
          date: invoices.get(i.invoice_id).due_date,
          fixed: false,
          source: 'card',
        };
      }),
    // Discount offsets the interest; any excess is a gain from paying early.
    ...data.debt_payments
      .filter((p) => p.interest_cents !== (p.discount_cents || 0))
      .map((p) => {
        const net = p.interest_cents - (p.discount_cents || 0);
        return {
          ...p,
          kind: net > 0 ? 'expense' : 'income',
          amount_cents: Math.abs(net),
          description: net > 0 ? 'Juros da dívida' : 'Desconto por antecipação',
          date: p.paid_on,
          source: net > 0 ? 'interest' : 'discount',
          fixed: false,
        };
      }),
  ];
}
export function monthly(data, month) {
  const entries = recognizedEntries(data).filter((t) => monthOf(t.date) === month);
  const income = sum(entries.filter((t) => t.kind === 'income'));
  const expense = sum(entries.filter((t) => t.kind === 'expense'));
  const txById = new Map(data.transactions.map((t) => [t.id, t]));
  const received = sum(
    data.payments.filter(
      (p) => monthOf(p.paid_on) === month && txById.get(p.transaction_id)?.kind === 'income',
    ),
  );
  const paid = -sum(
    cashEntries(data).filter((e) => monthOf(e.date) === month && e.value < 0),
    'value',
  );
  const pending = data.transactions.filter((t) => monthOf(t.due_date) === month && !t.canceled);
  const financingPending = sum(data.debts, (debt) => {
    if (debt.balance_cents <= 0 || monthOf(debt.due_date) > month) return 0;
    const schedule = debtSchedule(debt);
    const installment = schedule.rows.find((row) => monthOf(row.date) === month);
    // Even a payment that does not cover interest remains a monthly commitment.
    return installment?.payment ?? (schedule.unpayable ? debt.payment_cents : 0);
  });
  const financingPrincipalPaid = sum(
    data.debt_payments.filter((p) => monthOf(p.paid_on) === month),
    'principal_cents',
  );
  return {
    income,
    expense,
    result: income - expense,
    financingPending,
    // Paid interest is already in expense. Add only paid principal and unpaid installments.
    resultAfterFinancing: income - expense - financingPrincipalPaid - financingPending,
    received,
    paid,
    receivable: sum(
      pending.filter((t) => t.kind === 'income'),
      (t) => transactionState(data, t).remaining,
    ),
    payable: sum(
      pending.filter((t) => t.kind === 'expense'),
      (t) => transactionState(data, t).remaining,
    ),
    invoices: sum(
      data.invoices.filter((i) => monthOf(i.due_date) === month),
      (i) => invoiceState(data, i).remaining,
    ),
    committed: income > 0 ? (expense / income) * 100 : null,
    entries,
  };
}
// When the payment month differs from the month the bill belongs to.
function timing(refDate, month) {
  if (!refDate) return null;
  const ref = monthOf(refDate);
  return ref > month ? 'advance' : ref < month ? 'late' : null;
}
// Money that left the accounts to settle bills, card invoices and financing.
// Transfers between own accounts and investment deposits are not payments.
export function paidInMonth(data, month) {
  const txById = new Map(data.transactions.map((t) => [t.id, t]));
  const invoiceById = new Map(data.invoices.map((i) => [i.id, i]));
  const cardById = new Map(data.cards.map((c) => [c.id, c]));
  const debtById = new Map(data.debts.map((d) => [d.id, d]));
  const inMonth = (date) => monthOf(date) === month;
  const rows = [
    ...data.payments
      .filter((p) => inMonth(p.paid_on))
      .flatMap((p) => {
        if (p.invoice_id) {
          const invoice = invoiceById.get(p.invoice_id);
          const card = invoice && cardById.get(invoice.card_id);
          return [
            {
              id: p.id,
              type: 'invoice',
              date: p.paid_on,
              description: `Fatura ${card?.name || 'do cartão'}`,
              amount_cents: p.amount_cents,
              discount_cents: 0,
              ref_date: invoice?.due_date,
              timing: timing(invoice?.due_date, month),
              early: false,
            },
          ];
        }
        const tx = txById.get(p.transaction_id);
        if (tx?.kind !== 'expense') return [];
        return [
          {
            id: p.id,
            type: 'bill',
            date: p.paid_on,
            description: tx.description,
            amount_cents: p.amount_cents,
            discount_cents: 0,
            ref_date: tx.due_date,
            timing: timing(tx.due_date, month),
            early: false,
          },
        ];
      }),
    ...data.debt_payments
      .filter((p) => inMonth(p.paid_on))
      .map((p) => ({
        id: p.id,
        type: 'financing',
        date: p.paid_on,
        description: debtById.get(p.debt_id)?.name || 'Financiamento',
        amount_cents: debtPaymentCash(p),
        discount_cents: p.discount_cents || 0,
        ref_date: p.previous_due_date,
        timing: timing(p.previous_due_date, month),
        early: p.paid_on < p.previous_due_date,
      })),
  ].sort((a, b) => b.date.localeCompare(a.date));
  const byType = (type) => sum(rows.filter((r) => r.type === type));
  return {
    total: sum(rows),
    bills: byType('bill'),
    invoices: byType('invoice'),
    financing: byType('financing'),
    discount: sum(rows, 'discount_cents'),
    advance: sum(rows.filter((r) => r.timing === 'advance')),
    rows,
  };
}
// Income actually received in the month, flagging receipts that belong to other months.
export function receivedInMonth(data, month) {
  const txById = new Map(data.transactions.map((t) => [t.id, t]));
  const rows = data.payments
    .filter((p) => monthOf(p.paid_on) === month && txById.get(p.transaction_id)?.kind === 'income')
    .map((p) => {
      const tx = txById.get(p.transaction_id);
      return {
        id: p.id,
        type: 'income',
        date: p.paid_on,
        description: tx.description,
        category_id: tx.category_id,
        amount_cents: p.amount_cents,
        partial: p.amount_cents < tx.amount_cents,
        ref_date: tx.due_date,
        timing: timing(tx.due_date, month),
      };
    })
    .sort((a, b) => b.date.localeCompare(a.date));
  return {
    total: sum(rows),
    advance: sum(rows.filter((r) => r.timing === 'advance')),
    late: sum(rows.filter((r) => r.timing === 'late')),
    rows,
  };
}
// Open transactions whose due date has passed without full payment or receipt.
export function overdue(data, asOf = today()) {
  const rows = data.transactions
    .filter((t) => !t.canceled && t.due_date < asOf)
    .map((t) => ({ ...t, remaining: transactionState(data, t).remaining }))
    .filter((t) => t.remaining > 0)
    .sort((a, b) => a.due_date.localeCompare(b.due_date));
  const income = rows.filter((t) => t.kind === 'income'),
    expense = rows.filter((t) => t.kind === 'expense');
  return {
    income,
    expense,
    incomeTotal: sum(income, 'remaining'),
    expenseTotal: sum(expense, 'remaining'),
  };
}
// Next installment of each active debt, with the amount expected on its due date.
export function debtReminders(data) {
  return data.debts
    .filter((d) => d.balance_cents > 0 && d.due_date)
    .map((d) => {
      const next = debtSchedule(d).rows[0];
      return {
        id: d.id,
        type: 'debt',
        description: d.name,
        due_date: d.due_date,
        amount_cents: next?.payment ?? d.payment_cents,
        principal_cents: next?.principal ?? Math.min(d.balance_cents, d.payment_cents),
        interest_cents: next?.interest ?? 0,
        debt: d,
      };
    })
    .sort((a, b) => a.due_date.localeCompare(b.due_date));
}
// Cash statement with the balance after each movement, oldest first.
export function statement(data, accountId, month) {
  const accounts = data.accounts.filter((a) => accountId === 'all' || a.id === accountId);
  const ids = new Set(accounts.map((a) => a.id));
  const dayBefore = addDays(month + '-01', -1);
  const opening = sum(accounts, (a) => accountBalance(data, a, dayBefore));
  const openedInMonth = accounts
    .filter((a) => monthOf(a.opened_on) === month)
    .map((a) => ({
      id: `${a.id}-opening`,
      account: a.id,
      date: a.opened_on,
      value: a.opening_cents,
      type: 'opening',
      label: `Saldo inicial · ${a.name}`,
    }));
  let balance = opening;
  const rows = [
    ...openedInMonth,
    ...cashEntries(data).filter((e) => ids.has(e.account) && monthOf(e.date) === month),
  ]
    .sort((a, b) => a.date.localeCompare(b.date) || b.value - a.value)
    .map((e) => ({ ...e, balance: (balance += e.value) }));
  return {
    opening,
    closing: balance,
    inflow: sum(
      rows.filter((r) => r.value > 0 && r.type !== 'opening'),
      'value',
    ),
    outflow: -sum(
      rows.filter((r) => r.value < 0),
      'value',
    ),
    rows,
  };
}
export function categoryTotals(data, month) {
  const entries = monthly(data, month).entries.filter((t) => t.kind === 'expense');
  return data.categories
    .filter((c) => c.kind === 'expense')
    .map((c) => ({
      ...c,
      value: sum(
        entries.filter(
          (t) =>
            t.category_id === c.id ||
            data.categories.find((sub) => sub.id === t.category_id)?.parent_id === c.id,
        ),
      ),
    }));
}
export function history(data, endMonth, count = 12) {
  return Array.from({ length: count }, (_, i) => {
    const m = monthOf(addMonths(endMonth + '-01', i - count + 1));
    const stats = monthly(data, m),
      end = addMonths(m + '-01', 0, 31);
    return {
      month: m,
      name: monthLabel(m),
      ...stats,
      balance: cashBalance(data, end),
      worth: netWorth(data, end),
      debt: sum(
        data.debts.filter((d) => !d.balance_on || d.balance_on <= end),
        (d) =>
          d.balance_cents +
          sum(
            data.debt_payments.filter((p) => p.debt_id === d.id && p.paid_on > end),
            'principal_cents',
          ),
      ),
    };
  });
}
export function monthlyGoal(goal, date = today()) {
  const start = new Date(date + 'T12:00:00Z'),
    end = new Date(goal.deadline + 'T12:00:00Z');
  const months = Math.max(
    1,
    (end.getUTCFullYear() - start.getUTCFullYear()) * 12 +
      end.getUTCMonth() -
      start.getUTCMonth() +
      (end.getUTCDate() >= start.getUTCDate() ? 1 : 0),
  );
  return Math.ceil(Math.max(0, goal.target_cents - goal.saved_cents) / months);
}
export function debtSchedule(debt, extra = 0) {
  let balance = Math.max(0, debt.balance_cents - extra),
    interestTotal = 0;
  const rows = [];
  for (let i = 0; i < 600 && balance > 0; i++) {
    const interest = percentage(balance, debt.rate_bps),
      payment = Math.min(balance + interest, debt.payment_cents);
    if (payment <= interest) return { rows, interestTotal, unpayable: true, remaining: balance };
    const principal = payment - interest;
    balance -= principal;
    interestTotal += interest;
    rows.push({
      date: addMonths(debt.due_date, i, Number(debt.due_date.slice(8, 10))),
      payment,
      interest,
      principal,
      balance,
    });
  }
  return { rows, interestTotal, unpayable: balance > 0, remaining: balance };
}
export const SCENARIOS = {
  realistic: { name: 'Realista', income_bps: 10000, expense_bps: 10000 },
  conservative: { name: 'Conservador', income_bps: 9000, expense_bps: 11000 },
  optimistic: { name: 'Otimista', income_bps: 11000, expense_bps: 9000 },
};
export function project(
  data,
  {
    start = monthOf(today()),
    months = 6,
    scenario = SCENARIOS.realistic,
    asOf = today(),
    variable = true,
    goals = true,
  } = {},
) {
  if (!Number.isInteger(months) || months < 1 || months > 60)
    throw new Error('Escolha um horizonte entre 1 e 60 meses.');
  const current = monthOf(asOf),
    first = start < current ? current : start;
  if (first > monthOf(addMonths(current + '-01', 60)))
    throw new Error('Início fora do horizonte de cinco anos.');
  let balance = cashBalance(data, asOf);
  const previous = [1, 2, 3].map((n) => monthOf(addMonths(current + '-01', -n)));
  const all = recognizedEntries(data),
    txs = data.transactions.filter((t) => !t.canceled);
  const variableAverage = data.categories
    .filter((c) => c.kind === 'expense')
    .map((c) => ({
      id: c.id,
      amount: Math.round(
        sum(
          all.filter(
            (e) => e.category_id === c.id && !e.fixed && previous.includes(monthOf(e.date)),
          ),
        ) / 3,
      ),
    }));
  const cardPlan =
    scenario.purchase_cents > 0
      ? splitCents(
          scenario.purchase_cents,
          Math.min(scenario.installments || 1, scenario.purchase_cents),
        )
      : [];
  const debts = data.debts.flatMap((d) => debtSchedule(d).rows);
  const gap =
    (Number(first.slice(0, 4)) - Number(current.slice(0, 4))) * 12 +
    Number(first.slice(5)) -
    Number(current.slice(5));
  const rows = [];
  for (let i = 0; i < months + gap; i++) {
    const m = monthOf(addMonths(current + '-01', i));
    const relevant = txs.filter((t) => monthOf(t.due_date) === m || (i === 0 && t.due_date < asOf));
    let income = sum(
      relevant.filter((t) => t.kind === 'income'),
      (t) => transactionState(data, t).remaining,
    );
    let expense = sum(
      relevant.filter((t) => t.kind === 'expense'),
      (t) => transactionState(data, t).remaining,
    );
    // Virtual recurrence occurrences extend past the materialized horizon, without duplication.
    for (const r of data.recurrences.filter((r) => r.active)) {
      const date = addMonths(m + '-01', 0, r.day);
      if (
        date >= r.start_date &&
        date >= asOf &&
        (!r.end_date || date <= r.end_date) &&
        !data.transactions.some((t) => t.recurrence_id === r.id && t.due_date === date)
      ) {
        if (r.kind === 'income') income += r.amount_cents;
        else expense += r.amount_cents;
      }
    }
    expense += sum(
      data.invoices.filter((f) => monthOf(f.due_date) === m || (i === 0 && f.due_date < asOf)),
      (f) => invoiceState(data, f).remaining,
    );
    expense += sum(
      debts.filter((d) => monthOf(d.date) === m && d.date >= asOf),
      'payment',
    );
    const estimated = variable
      ? sum(
          variableAverage.filter(
            (c) => !all.some((e) => monthOf(e.date) === m && e.category_id === c.id),
          ),
          'amount',
        )
      : 0;
    expense += estimated;
    income = Math.max(
      0,
      percentage(income, scenario.income_bps ?? 10000) + (scenario.income_delta_cents || 0),
    );
    expense = Math.max(
      0,
      percentage(expense, scenario.expense_bps ?? 10000) +
        (scenario.expense_delta_cents || 0) +
        (cardPlan[i] || 0),
    );
    const saving = goals
      ? sum(
          data.goals.filter((g) => g.deadline >= m + '-01'),
          (g) => monthlyGoal(g, asOf),
        )
      : 0;
    balance += income - expense - saving;
    if (i >= gap)
      rows.push({
        month: m,
        name: monthLabel(m),
        income,
        expense,
        saving,
        result: income - expense,
        balance,
        estimated,
      });
  }
  return rows;
}
export function insights(data, month) {
  const stats = monthly(data, month),
    previous = monthly(data, monthOf(addMonths(month + '-01', -1))),
    out = [];
  if (previous.expense > 0 && stats.expense > previous.expense * 1.1)
    out.push({
      type: 'Fato',
      text: `Despesas ${Math.round((stats.expense / previous.expense - 1) * 100)}% maiores que no mês anterior.`,
      basis: `Competência: ${money(previous.expense)} → ${money(stats.expense)}.`,
    });
  for (const c of categoryTotals(data, month).filter(
    (c) => c.value > stats.expense * 0.3 && c.value > 0 && !c.parent_id,
  ))
    out.push({
      type: 'Fato',
      text: `${c.name} concentra ${Math.round((c.value / stats.expense) * 100)}% das despesas.`,
      basis: `${money(c.value)} de ${money(stats.expense)} na competência selecionada.`,
    });
  for (const f of data.invoices.filter(
    (f) => f.due_date <= addDays(today(), 7) && invoiceState(data, f).remaining > 0,
  ))
    out.push({
      type: 'Alerta',
      text: `Fatura ${data.cards.find((c) => c.id === f.card_id)?.name || ''}: ${f.due_date < today() ? 'vencida' : 'próxima do vencimento'}.`,
      basis: `Vencimento ${f.due_date.split('-').reverse().join('/')} · pendente ${money(invoiceState(data, f).remaining)}.`,
    });
  const negative = project(data).find((r) => r.balance < 0);
  if (negative)
    out.push({
      type: 'Estimativa',
      text: `Saldo livre pode ficar negativo em ${monthLabel(negative.month)}.`,
      basis:
        'Saldo atual, pendências, recorrências, parcelas, dívidas, metas e média variável de 3 meses.',
    });
  const variable = sum(stats.entries.filter((e) => e.kind === 'expense' && !e.fixed));
  if (variable > 0)
    out.push({
      type: 'Simulação',
      text: `Reduzir 10% dos gastos variáveis liberaria ${money(Math.round(variable * 0.1) * 12)} em um ano.`,
      basis: `Base mensal de ${money(variable)}; gastos mantidos por 12 meses.`,
    });
  for (const b of data.budgets.filter((b) => monthOf(b.month) === month)) {
    const c = categoryTotals(data, month).find((c) => c.id === b.category_id),
      pct = ((c?.value || 0) / b.limit_cents) * 100;
    if (pct >= 80)
      out.push({
        type: 'Alerta',
        text: `${c?.name}: ${Math.floor(pct)}% do orçamento utilizado.`,
        basis: `Faixa ${pct >= 100 ? '100%' : pct >= 90 ? '90%' : '80%'} · ${money(c?.value)} / ${money(b.limit_cents)}.`,
      });
  }
  const available = project(data, { goals: false })[0]?.result || 0;
  for (const g of data.goals.filter((g) => monthlyGoal(g) > Math.max(0, available)))
    out.push({
      type: 'Estimativa',
      text: `A meta ${g.name} precisa de revisão.`,
      basis: `Aporte necessário: ${money(monthlyGoal(g))}/mês; resultado projetado: ${money(available)}.`,
    });
  return out;
}
export function csv(rows) {
  const cell = (v) =>
    '"' +
    String(v ?? '')
      .replace(/^[=+\-@\t\r]/, "'$&")
      .replaceAll('"', '""') +
    '"';
  return '\ufeff' + rows.map((r) => r.map(cell).join(';')).join('\r\n');
}
