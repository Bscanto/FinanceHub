'use client';
import Link from 'next/link';
import {
  Wallet,
  ArrowDownLeft,
  ArrowUpRight,
  ChartNoAxesCombined,
  ArrowRight,
  Sparkles,
  Plus,
  Target,
  Receipt,
  CreditCard,
  Landmark,
  Check,
  CalendarClock,
  ClockAlert,
  BellRing,
} from 'lucide-react';
import { useState } from 'react';
import { useFinance } from './finance-provider';
import { Panel, Stat, Empty, Progress, DataTable, DueBadge } from './shared';
import { Modal } from './ui/dialog';
import { FlowChart, CategoryChart } from './charts';
import { Button } from './ui/button';
import {
  monthly,
  cashBalance,
  netWorth,
  history,
  categoryTotals,
  insights,
  transactionState,
  project,
  monthlyGoal,
  invoiceState,
  paidInMonth,
  receivedInMonth,
  overdue,
  debtReminders,
} from '@/lib/finance/engine';
import { money } from '@/lib/finance/money';
import { dateLabel, today, addMonths } from '@/lib/finance/dates';
const MONTHS = ['jan', 'fev', 'mar', 'abr', 'mai', 'jun', 'jul', 'ago', 'set', 'out', 'nov', 'dez'];
const refMonth = (date) => `${MONTHS[Number(date.slice(5, 7)) - 1]}/${date.slice(0, 4)}`;
const payCommand = (t, paidOn) => ({
  action: 'pay',
  data: {
    transaction_id: t.id,
    invoice_id: null,
    account_id: t.account_id,
    amount_cents: t.remaining ?? t.amount_due,
    paid_on: paidOn,
  },
});
export function Overview({ month }) {
  const { data, open, runMany } = useFinance(),
    [reviewing, setReviewing] = useState(null),
    stats = monthly(data, month),
    paid = paidInMonth(data, month),
    received = receivedInMonth(data, month),
    late = overdue(data),
    hasData = data.transactions.length + data.purchases.length > 0,
    analysis = insights(data, month).slice(0, 3);
  const upcoming = [
    ...data.transactions
      .filter((t) => !t.canceled && transactionState(data, t).remaining > 0)
      .map((t) => ({ ...t, amount_due: transactionState(data, t).remaining })),
    ...debtReminders(data).map((d) => ({ ...d, amount_due: d.amount_cents })),
  ]
    .sort((a, b) => a.due_date.localeCompare(b.due_date))
    .slice(0, 6);
  function openDebtPayment(debt) {
    open('amortize', null, {
      debt_id: debt.id,
      next_due_date: addMonths(debt.due_date, 1, Number(debt.due_date.slice(8))),
      principal_cents: Math.min(debt.balance_cents, debt.payment_cents),
    });
  }
  const name = data.profiles[0]?.name?.split(' ')[0];
  return (
    <>
      <div className="welcome-strip">
        <div>
          <span className="eyebrow">SEU DINHEIRO, COM MAIS CLAREZA</span>
          <h2>{name ? `${name}, cada escolha conta.` : 'Seu futuro começa com organização.'}</h2>
          <p>Acompanhe o presente. Planeje o que vem pela frente.</p>
        </div>
        <div className="welcome-art" aria-hidden="true">
          <span />
          <span />
          <span />
          <ChartNoAxesCombined size={39} />
        </div>
      </div>
      {(late.income.length > 0 || late.expense.length > 0) && (
        <div className="overdue-alert" role="status">
          <BellRing size={20} />
          <div>
            {late.income.length > 0 && (
              <p>
                <strong>{money(late.incomeTotal)}</strong> em {late.income.length} receita
                {late.income.length > 1 ? 's' : ''} já venceu e não foi marcado como recebido.
              </p>
            )}
            {late.expense.length > 0 && (
              <p>
                <strong>{money(late.expenseTotal)}</strong> em {late.expense.length} conta
                {late.expense.length > 1 ? 's' : ''} vencida{late.expense.length > 1 ? 's' : ''} sem
                pagamento registrado.
              </p>
            )}
            <small>Se já entrou ou saiu da conta, confirme para o saldo ficar certo.</small>
          </div>
          <div className="overdue-actions">
            {late.income.length > 0 && (
              <Button size="small" onClick={() => setReviewing('income')}>
                Confirmar recebimentos
              </Button>
            )}
            {late.expense.length > 0 && (
              <Button size="small" variant="secondary" onClick={() => setReviewing('expense')}>
                Revisar contas
              </Button>
            )}
          </div>
        </div>
      )}
      {reviewing && (
        <OverdueReview
          kind={reviewing}
          rows={reviewing === 'income' ? late.income : late.expense}
          onClose={() => setReviewing(null)}
          onConfirm={async (list) => {
            const { failed } = await runMany(
              list.map(({ row, date }) => payCommand(row, date)),
              `${list.length} ${reviewing === 'income' ? 'recebimento' : 'pagamento'}${list.length > 1 ? 's' : ''} registrado${list.length > 1 ? 's' : ''}.`,
            );
            if (!failed.length) setReviewing(null);
          }}
        />
      )}
      {!data.accounts.length && (
        <div className="onboarding">
          <div>
            <strong>Vamos dar o primeiro passo?</strong>
            <p>Cadastre uma conta com seu saldo inicial e comece a organizar suas movimentações.</p>
          </div>
          <Button variant="secondary" size="small" onClick={() => open('accounts')}>
            <Plus size={16} />
            Adicionar conta
          </Button>
        </div>
      )}
      <div className="stats-grid">
        <Stat
          label="Saldo disponível"
          value={money(cashBalance(data))}
          hint="Saldo de caixa atual · todas as contas"
          icon={Wallet}
          featured
        />
        <Stat
          label="Receitas do mês"
          value={money(stats.income)}
          hint={`${money(stats.received)} efetivamente recebidos`}
          icon={ArrowDownLeft}
          tone="green"
        />
        <Stat
          label="Despesas do mês"
          value={money(stats.expense)}
          hint={`${money(paid.total)} efetivamente pagos`}
          icon={ArrowUpRight}
        />
        <Stat
          label="Resultado do mês"
          value={money(stats.resultAfterFinancing)}
          hint="Receitas menos despesas e financiamentos pagos ou previstos no mês"
          icon={ChartNoAxesCombined}
          tone={stats.resultAfterFinancing < 0 ? 'red' : 'green'}
        />
      </div>
      <div className="dashboard-grid">
        <Panel
          title="Seu fluxo financeiro"
          subtitle="Receitas e despesas por competência · últimos 6 meses"
          action={
            <Link className="text-link" href="/reports">
              Ver relatório <ArrowUpRight size={14} />
            </Link>
          }
        >
          {hasData ? (
            <FlowChart rows={history(data, month, 6)} />
          ) : (
            <Empty
              title="Sua história financeira começa agora"
              description="As receitas e despesas cadastradas aparecerão neste gráfico."
              onAdd={() => open('transactions')}
              label="Nova movimentação"
            />
          )}
        </Panel>
        <Panel title="Para onde vai seu dinheiro" subtitle="Distribuição das despesas do mês">
          <CategoryChart rows={categoryTotals(data, month)} />
        </Panel>
      </div>
      <div className="mini-stats">
        <div>
          <span>A receber no mês</span>
          <strong className="green">{money(stats.receivable)}</strong>
        </div>
        <div>
          <span>Contas pendentes no mês</span>
          <strong>{money(stats.payable)}</strong>
        </div>
        <div>
          <span>Faturas pendentes no mês</span>
          <strong>{money(stats.invoices)}</strong>
        </div>
        <div>
          <span>Financiamentos pendentes no mês</span>
          <strong>{money(stats.financingPending)}</strong>
        </div>
        <div>
          <span>Renda comprometida</span>
          <strong>
            {stats.committed === null ? '—' : `${stats.committed.toFixed(1).replace('.', ',')}%`}
          </strong>
        </div>
        <div>
          <span>Disponível para economizar¹</span>
          <strong>
            {money(Math.max(0, project(data, { months: 1, goals: false })[0]?.result || 0))}
          </strong>
        </div>
        <div>
          <span>Patrimônio líquido</span>
          <strong>{money(netWorth(data))}</strong>
        </div>
      </div>
      <div className="dashboard-grid">
        <Panel
          title="Próximos compromissos"
          subtitle="Pendências em aberto e parcelas de dívidas, incluindo atrasadas"
          action={
            <Link className="text-link" href="/calendar">
              Ver calendário <ArrowRight size={14} />
            </Link>
          }
        >
          <DataTable
            rows={upcoming}
            empty={
              <Empty
                title="Tudo em dia por aqui"
                description="Suas movimentações pendentes aparecerão aqui."
              />
            }
            columns={[
              {
                key: 'description',
                label: 'Movimentação',
                render: (r) => (
                  <div className="transaction-name">
                    <span className={`transaction-icon ${r.kind === 'income' ? 'green' : ''}`}>
                      {r.type === 'debt' ? (
                        <Landmark size={17} />
                      ) : r.kind === 'income' ? (
                        <ArrowDownLeft size={17} />
                      ) : (
                        <ArrowUpRight size={17} />
                      )}
                    </span>
                    <div>
                      <strong>{r.description}</strong>
                      <small>
                        {r.type === 'debt'
                          ? 'Parcela de dívida'
                          : data.categories.find((c) => c.id === r.category_id)?.name}
                      </small>
                    </div>
                  </div>
                ),
              },
              {
                key: 'due_date',
                label: 'Vencimento',
                render: (r) => <DueBadge date={r.due_date} />,
              },
              {
                key: 'amount',
                label: 'Pendente',
                render: (r) => <strong>{money(r.amount_due)}</strong>,
              },
              {
                key: 'action',
                label: '',
                render: (r) =>
                  r.type === 'debt' ? (
                    <button
                      className="icon-button"
                      aria-label={`Registrar pagamento de ${r.description}`}
                      title="Registrar pagamento"
                      onClick={() => openDebtPayment(r.debt)}
                    >
                      <ArrowRight size={16} />
                    </button>
                  ) : (
                    <div className="row-actions">
                      <button
                        className="icon-button"
                        aria-label={`${r.kind === 'income' ? 'Receber' : 'Pagar'} ${r.description} hoje`}
                        title={`${r.kind === 'income' ? 'Receber' : 'Pagar'} hoje`}
                        onClick={() =>
                          runMany(
                            [payCommand(r, today())],
                            `${r.description} marcado como ${r.kind === 'income' ? 'recebido' : 'pago'}.`,
                          )
                        }
                      >
                        <Check size={16} />
                      </button>
                      <button
                        className="icon-button"
                        aria-label={`Outro valor ou data para ${r.description}`}
                        title="Outro valor ou data"
                        onClick={() =>
                          open('pay', null, {
                            transaction_id: r.id,
                            account_id: r.account_id,
                            amount_cents: r.amount_due,
                          })
                        }
                      >
                        <ArrowRight size={16} />
                      </button>
                    </div>
                  ),
              },
            ]}
          />
        </Panel>
        <Panel
          title="Planos que ganham vida"
          subtitle="Um pouco hoje, mais perto amanhã"
          action={
            <Link className="text-link" href="/goals">
              Ver metas <ArrowRight size={14} />
            </Link>
          }
        >
          {data.goals.length ? (
            <div className="goal-list">
              {data.goals.slice(0, 3).map((g) => (
                <div key={g.id}>
                  <div className="between">
                    <span>
                      <Target size={17} />
                      {g.name}
                    </span>
                    <strong>{Math.round((g.saved_cents / g.target_cents) * 100)}%</strong>
                  </div>
                  <Progress value={(g.saved_cents / g.target_cents) * 100} />
                  <div className="between muted">
                    <small>
                      {money(g.saved_cents)} de {money(g.target_cents)}
                    </small>
                    <small>{money(monthlyGoal(g))}/mês</small>
                  </div>
                </div>
              ))}
            </div>
          ) : (
            <Empty
              title="O que você quer conquistar?"
              description="Defina uma meta e descubra quanto reservar por mês."
              onAdd={() => open('goals')}
              label="Criar primeira meta"
            />
          )}
        </Panel>
      </div>
      <div className="dashboard-grid halves">
        <Panel
          title="Recebido neste mês"
          subtitle="O que já entrou nas suas contas"
          action={<strong className="paid-total green">{money(received.total)}</strong>}
        >
          <div className="paid-breakdown two">
            <div>
              <span>
                <CalendarClock size={14} /> Adiantado de outros meses
              </span>
              <strong>{money(received.advance)}</strong>
            </div>
            <div>
              <span>
                <ClockAlert size={14} /> Atrasado de meses anteriores
              </span>
              <strong>{money(received.late)}</strong>
            </div>
          </div>
          <MovementList
            rows={received.rows}
            empty="Nenhum recebimento registrado neste mês."
            noun="recebimento"
          />
        </Panel>
        <Panel
          title="Pago neste mês"
          subtitle="O que já saiu das suas contas"
          action={<strong className="paid-total">{money(paid.total)}</strong>}
        >
          <div className="paid-breakdown">
            <div>
              <span>
                <Receipt size={14} /> Contas
              </span>
              <strong>{money(paid.bills)}</strong>
            </div>
            <div>
              <span>
                <CreditCard size={14} /> Faturas
              </span>
              <strong>{money(paid.invoices)}</strong>
            </div>
            <div>
              <span>
                <Landmark size={14} /> Financiamentos
              </span>
              <strong>{money(paid.financing)}</strong>
              {paid.discount > 0 && (
                <small className="green">economizou {money(paid.discount)}</small>
              )}
            </div>
          </div>
          {paid.advance > 0 && (
            <p className="advance-note">
              <CalendarClock size={14} /> {money(paid.advance)} são de contas de meses seguintes
              pagas adiantado.
            </p>
          )}
          <MovementList
            rows={paid.rows}
            empty="Nenhum pagamento registrado neste mês."
            noun="pagamento"
          />
        </Panel>
      </div>
      <Panel
        title={
          <>
            <Sparkles size={18} /> Um olhar sobre suas finanças
          </>
        }
        subtitle="Análises matemáticas com base nos seus registros"
        className="insights-panel"
      >
        <div className="insights-grid">
          {analysis.length ? (
            analysis.map((a, i) => (
              <article key={i}>
                <span className="badge">{a.type}</span>
                <h3>{a.text}</h3>
                <p>{a.basis}</p>
              </article>
            ))
          ) : (
            <article>
              <span className="badge">Comece por aqui</span>
              <h3>Mais registros, melhores decisões.</h3>
              <p>
                Cadastre receitas, despesas e metas. As análises aparecerão quando houver dados
                suficientes.
              </p>
            </article>
          )}
        </div>
      </Panel>
      <p className="footnote">
        ¹ Estimativa do resultado de caixa restante deste mês, antes das metas. Valores projetados
        não são garantia de disponibilidade.
      </p>
    </>
  );
}

function MovementList({ rows, empty, noun }) {
  if (!rows.length) return <p className="paid-empty">{empty}</p>;
  return (
    <ul className="paid-list">
      {rows.slice(0, 6).map((r) => (
        <li key={`${r.type}-${r.id}`}>
          <span>
            {r.description}
            <small>
              {dateLabel(r.date)}
              {r.timing === 'advance' && (
                <span className="badge green-badge">adiantado · ref. {refMonth(r.ref_date)}</span>
              )}
              {r.timing === 'late' && (
                <span className="badge amber-badge">atrasado · ref. {refMonth(r.ref_date)}</span>
              )}
              {r.early && !r.timing ? ' · antecipado' : ''}
              {r.partial ? ' · parcial' : ''}
              {r.discount_cents > 0 ? ` · desconto ${money(r.discount_cents)}` : ''}
            </small>
          </span>
          <strong>{money(r.amount_cents)}</strong>
        </li>
      ))}
      {rows.length > 6 && (
        <li className="muted">
          <small>
            + {rows.length - 6} {noun}
            {rows.length - 6 > 1 ? 's' : ''} neste mês
          </small>
        </li>
      )}
    </ul>
  );
}
// Lists overdue items so the user can confirm, in one step, what already happened.
function OverdueReview({ kind, rows, onClose, onConfirm }) {
  const [items, setItems] = useState(() =>
    rows.map((row) => ({
      row,
      checked: true,
      date: row.due_date < today() ? row.due_date : today(),
    })),
  );
  const [busy, setBusy] = useState(false);
  const chosen = items.filter((i) => i.checked);
  const update = (id, patch) =>
    setItems((list) => list.map((i) => (i.row.id === id ? { ...i, ...patch } : i)));
  return (
    <Modal
      open
      onOpenChange={(v) => !v && !busy && onClose()}
      title={kind === 'income' ? 'Confirmar recebimentos' : 'Confirmar pagamentos'}
      description={
        kind === 'income'
          ? 'Marque o que já entrou na conta. A data sugerida é o vencimento; ajuste se recebeu em outro dia.'
          : 'Marque o que já foi pago. A data sugerida é o vencimento; ajuste se pagou em outro dia.'
      }
    >
      <ul className="review-list">
        {items.map(({ row, checked, date }) => (
          <li key={row.id}>
            <label>
              <input
                type="checkbox"
                checked={checked}
                onChange={(e) => update(row.id, { checked: e.target.checked })}
              />
              <span>
                <strong>{row.description}</strong>
                <small>Venceu em {dateLabel(row.due_date)}</small>
              </span>
            </label>
            <input
              type="date"
              aria-label={`Data de ${row.description}`}
              value={date}
              max={today()}
              onChange={(e) => e.target.value && update(row.id, { date: e.target.value })}
            />
            <strong>{money(row.remaining)}</strong>
          </li>
        ))}
      </ul>
      <div className="form-footer">
        <Button variant="secondary" onClick={onClose} disabled={busy}>
          Agora não
        </Button>
        <Button
          disabled={busy || !chosen.length}
          onClick={async () => {
            setBusy(true);
            try {
              await onConfirm(chosen);
            } finally {
              setBusy(false);
            }
          }}
        >
          {busy
            ? 'Registrando…'
            : `Confirmar ${chosen.length} · ${money(chosen.reduce((s, i) => s + i.row.remaining, 0))}`}
        </Button>
      </div>
    </Modal>
  );
}
