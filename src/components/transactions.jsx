'use client';
import { useState } from 'react';
import { Plus, Check, Repeat2, Ban, Search, SlidersHorizontal, CheckCheck } from 'lucide-react';
import { useFinance } from './finance-provider';
import {
  Panel,
  Stat,
  DataTable,
  RowActions,
  RecordTable,
  PaymentHistory,
  DueBadge,
} from './shared';
import { Button } from './ui/button';
import { money } from '@/lib/finance/money';
import { monthOf, today } from '@/lib/finance/dates';
import { transactionState, sum, recognizedEntries, history } from '@/lib/finance/engine';
import { ComparisonChart } from './charts';
export function Transactions({ kind, month }) {
  const { data, open, destructive, runMany } = useFinance(),
    [selected, setSelected] = useState(() => new Set()),
    [paying, setPaying] = useState(false),
    [query, setQuery] = useState(''),
    [scope, setScope] = useState('all'),
    [status, setStatus] = useState('all'),
    [category, setCategory] = useState('all');
  const categories = data.categories.filter((c) => c.kind === kind),
    list = data.transactions.filter((t) => t.kind === kind && monthOf(t.competence) === month);
  const rows = list.filter(
    (t) =>
      t.description.toLowerCase().includes(query.toLowerCase()) &&
      (scope === 'all' || data.categories.find((c) => c.id === t.category_id)?.scope === scope) &&
      (status === 'all' || transactionState(data, t).status === status) &&
      (category === 'all' || t.category_id === category),
  );
  const ids = new Set(rows.map((t) => t.id));
  const isOpen = (t) => !t.canceled && transactionState(data, t).remaining > 0;
  const openRows = rows.filter(isOpen);
  const chosen = openRows.filter((t) => selected.has(t.id));
  const verb = kind === 'income' ? 'recebido' : 'pago';
  // Full remaining amount, today, in the account set on the record.
  async function settle(list) {
    setPaying(true);
    try {
      const { failed } = await runMany(
        list.map((t) => ({
          action: 'pay',
          data: {
            transaction_id: t.id,
            invoice_id: null,
            account_id: t.account_id,
            amount_cents: transactionState(data, t).remaining,
            paid_on: today(),
          },
        })),
        list.length > 1
          ? `${list.length} lançamentos marcados como ${verb}s.`
          : `${list[0].description} marcado como ${verb}.`,
      );
      if (!failed.length) setSelected(new Set());
    } finally {
      setPaying(false);
    }
  }
  const toggle = (id) =>
    setSelected((prev) => {
      const next = new Set(prev);
      next.has(id) ? next.delete(id) : next.add(id);
      return next;
    });
  const variableHistory = history(data, month, 6).map((r) => ({
    ...r,
    income: 0,
    expense: sum(
      r.entries.filter(
        (e) =>
          e.kind === 'expense' && !e.fixed && (category === 'all' || e.category_id === category),
      ),
    ),
  }));
  return (
    <>
      <div className="stats-grid three">
        <Stat
          label={
            kind === 'income' ? 'Receitas previstas + recebidas' : 'Despesas previstas + pagas'
          }
          value={money(sum(list.filter((t) => !t.canceled)))}
        />
        <Stat
          label={kind === 'income' ? 'Recebido destes lançamentos' : 'Pago destes lançamentos'}
          value={money(sum(list, (t) => transactionState(data, t).paid))}
        />
        <Stat
          label="Saldo pendente"
          value={money(sum(list, (t) => transactionState(data, t).remaining))}
        />
      </div>
      <Panel
        title={kind === 'income' ? 'Suas receitas' : 'Suas despesas'}
        subtitle="Filtro por competência · pagamentos podem ocorrer em outro mês"
        action={
          <Button size="small" onClick={() => open('transactions', null, { kind })}>
            <Plus size={16} />
            Adicionar
          </Button>
        }
      >
        <div className="filters">
          <label className="search-field">
            <Search size={16} />
            <input
              aria-label="Buscar movimentação"
              placeholder="Buscar movimentação…"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
            />
          </label>
          {kind === 'expense' && (
            <select
              aria-label="Grupo de despesas"
              value={scope}
              onChange={(e) => setScope(e.target.value)}
            >
              <option value="all">Pessoais e residenciais</option>
              <option value="home">Residenciais</option>
              <option value="personal">Pessoais</option>
            </select>
          )}
          <select
            aria-label="Categoria"
            value={category}
            onChange={(e) => setCategory(e.target.value)}
          >
            <option value="all">Todas as categorias</option>
            {categories.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </select>
          <select aria-label="Situação" value={status} onChange={(e) => setStatus(e.target.value)}>
            {[
              'all',
              'Previsto',
              'Parcial',
              kind === 'income' ? 'Recebido' : 'Pago',
              'Cancelado',
            ].map((s) => (
              <option key={s} value={s}>
                {s === 'all' ? 'Todas as situações' : s}
              </option>
            ))}
          </select>
        </div>
        {chosen.length > 0 && (
          <div className="bulk-bar">
            <span>
              {chosen.length} selecionado{chosen.length > 1 ? 's' : ''} ·{' '}
              {money(sum(chosen, (t) => transactionState(data, t).remaining))}
            </span>
            <Button size="small" variant="secondary" onClick={() => setSelected(new Set())}>
              Limpar
            </Button>
            <Button size="small" disabled={paying} onClick={() => settle(chosen)}>
              <CheckCheck size={15} />
              {paying ? 'Registrando…' : `Marcar como ${verb}s hoje`}
            </Button>
          </div>
        )}
        <DataTable
          rows={rows.sort((a, b) => b.due_date.localeCompare(a.due_date))}
          columns={[
            {
              key: 'select',
              label: (
                <input
                  type="checkbox"
                  aria-label="Selecionar todos os pendentes"
                  checked={openRows.length > 0 && chosen.length === openRows.length}
                  onChange={(e) =>
                    setSelected(e.target.checked ? new Set(openRows.map((t) => t.id)) : new Set())
                  }
                />
              ),
              render: (r) =>
                isOpen(r) ? (
                  <input
                    type="checkbox"
                    aria-label={`Selecionar ${r.description}`}
                    checked={selected.has(r.id)}
                    onChange={() => toggle(r.id)}
                  />
                ) : null,
            },
            {
              key: 'description',
              label: 'Descrição',
              render: (r) => (
                <div>
                  <strong>{r.description}</strong>
                  <small className="table-detail">
                    {data.categories.find((c) => c.id === r.category_id)?.name} ·{' '}
                    {r.fixed ? 'Fixa' : 'Variável'}
                  </small>
                </div>
              ),
            },
            {
              key: 'date',
              label: 'Vencimento',
              render: (r) => <DueBadge date={r.due_date} done={!isOpen(r)} />,
            },
            { key: 'value', label: 'Valor', render: (r) => money(r.amount_cents) },
            {
              key: 'status',
              label: 'Situação',
              render: (r) => (
                <span
                  className={`badge ${transactionState(data, r).remaining === 0 && !r.canceled ? 'green-badge' : ''}`}
                >
                  {transactionState(data, r).status}
                </span>
              ),
            },
            {
              key: 'remaining',
              label: 'Pendente',
              render: (r) => money(transactionState(data, r).remaining),
            },
            {
              key: 'actions',
              label: 'Ações',
              render: (r) => (
                <RowActions
                  entity="transactions"
                  row={r}
                  canEdit={!transactionState(data, r).paid}
                  canDelete={!transactionState(data, r).paid}
                >
                  {isOpen(r) && (
                    <>
                      <Button
                        size="small"
                        variant="ghost"
                        disabled={paying}
                        title={`Registra ${money(transactionState(data, r).remaining)} hoje`}
                        onClick={() => settle([r])}
                      >
                        <Check size={15} />
                        {kind === 'income' ? 'Receber' : 'Pagar'}
                      </Button>
                      <button
                        className="icon-button"
                        aria-label={`Outro valor ou data para ${r.description}`}
                        title="Outro valor ou data"
                        onClick={() =>
                          open('pay', null, {
                            transaction_id: r.id,
                            account_id: r.account_id,
                            amount_cents: transactionState(data, r).remaining,
                          })
                        }
                      >
                        <SlidersHorizontal size={15} />
                      </button>
                    </>
                  )}
                  {!r.canceled && !transactionState(data, r).paid && (
                    <button
                      className="icon-button"
                      aria-label={`Cancelar ${r.description}`}
                      onClick={() =>
                        destructive(
                          'cancel',
                          'transactions',
                          r.id,
                          'Cancelar mantém o histórico e remove o lançamento dos cálculos.',
                        )
                      }
                    >
                      <Ban size={15} />
                    </button>
                  )}
                </RowActions>
              ),
            },
          ]}
        />
      </Panel>
      <Panel
        title="Pagamentos e recebimentos"
        subtitle="Histórico dos lançamentos filtrados · estorne antes de editar um lançamento pago"
      >
        <PaymentHistory rows={data.payments.filter((p) => ids.has(p.transaction_id))} />
      </Panel>
      <Panel
        title="Recorrências mensais"
        subtitle="Próximos 12 meses gerados automaticamente, sem duplicação"
        action={
          <Button
            size="small"
            variant="secondary"
            onClick={() => open('recurrences', null, { kind })}
          >
            <Repeat2 size={16} />
            Nova recorrência
          </Button>
        }
      >
        <RecordTable
          entity="recurrences"
          rows={data.recurrences.filter((r) => r.kind === kind)}
          fields={['description', 'amount_cents', 'day', 'start_date', 'end_date', 'active']}
        />
        <p className="panel-footnote">
          Editar uma recorrência regenera apenas ocorrências futuras sem pagamento. Excluir preserva
          os lançamentos com pagamentos e remove os demais da série.
        </p>
      </Panel>
      {kind === 'expense' && (
        <Panel
          title="Histórico de despesas variáveis"
          subtitle="Valores por competência · categoria selecionada"
        >
          <ComparisonChart rows={variableHistory} />
          <p className="panel-footnote">
            As projeções usam a média dos três meses anteriores, incluindo meses sem gastos como
            zero. Uma categoria já programada no mês não recebe estimativa adicional.
          </p>
        </Panel>
      )}
    </>
  );
}
