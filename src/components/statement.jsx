'use client';
import { useMemo, useState } from 'react';
import { FileUp, CircleCheck, Link2, Landmark, Plus, X } from 'lucide-react';
import { useFinance } from './finance-provider';
import { Panel, DataTable } from './shared';
import { Button } from './ui/button';
import { statement } from '@/lib/finance/engine';
import { parseStatement, matchStatement } from '@/lib/finance/importer';
import { money } from '@/lib/finance/money';
import { dateLabel, today } from '@/lib/finance/dates';

const TYPE_LABEL = {
  income: 'Recebimento',
  expense: 'Pagamento',
  invoice: 'Fatura',
  transfer: 'Transferência',
  debt: 'Dívida',
  investment: 'Investimento',
  opening: 'Saldo inicial',
};

// Bank-style statement: every movement with the balance right after it.
export function AccountStatement({ month }) {
  const { data } = useFinance(),
    [account, setAccount] = useState('all');
  const st = statement(data, account, month);
  const rows = [...st.rows].reverse();
  return (
    <Panel
      title="Extrato da conta"
      subtitle="Entradas e saídas do mês com o saldo após cada movimento"
      action={
        <select
          aria-label="Conta do extrato"
          value={account}
          onChange={(e) => setAccount(e.target.value)}
        >
          <option value="all">Todas as contas</option>
          {data.accounts.map((a) => (
            <option key={a.id} value={a.id}>
              {a.name}
            </option>
          ))}
        </select>
      }
    >
      <div className="statement-summary">
        <div>
          <span>Saldo no início do mês</span>
          <strong>{money(st.opening)}</strong>
        </div>
        <div>
          <span>Entradas</span>
          <strong className="green">{money(st.inflow)}</strong>
        </div>
        <div>
          <span>Saídas</span>
          <strong className="red">{money(-st.outflow)}</strong>
        </div>
        <div>
          <span>Saldo no fim do período</span>
          <strong>{money(st.closing)}</strong>
        </div>
      </div>
      <DataTable
        rows={rows}
        columns={[
          { key: 'date', label: 'Data', render: (e) => dateLabel(e.date) },
          {
            key: 'label',
            label: 'Descrição',
            render: (e) => (
              <div>
                <strong>{e.label}</strong>
                <small className="table-detail">
                  {TYPE_LABEL[e.type] || 'Movimento'}
                  {account === 'all' &&
                    ` · ${data.accounts.find((a) => a.id === e.account)?.name || ''}`}
                </small>
              </div>
            ),
          },
          {
            key: 'value',
            label: 'Valor',
            render: (e) => (
              <strong className={e.value > 0 ? 'green' : 'red'}>{money(e.value)}</strong>
            ),
          },
          {
            key: 'balance',
            label: 'Saldo',
            render: (e) => <span className={e.balance < 0 ? 'red' : ''}>{money(e.balance)}</span>,
          },
        ]}
      />
    </Panel>
  );
}

async function readText(file) {
  const buffer = await file.arrayBuffer();
  const utf8 = new TextDecoder('utf-8').decode(buffer);
  // Many Brazilian banks still export OFX/CSV in Windows-1252.
  return utf8.includes('�') ? new TextDecoder('windows-1252').decode(buffer) : utf8;
}

const STATUS = {
  registered: { label: 'Já registrado', className: 'badge' },
  match: { label: 'Encontrado', className: 'badge green-badge' },
  debt: { label: 'Parcela de dívida', className: 'badge amber-badge' },
  none: { label: 'Sem correspondência', className: 'badge red-badge' },
};

// Reads an OFX/CSV export from the bank and settles the matching open records.
export function StatementImport() {
  const { data, open, runMany } = useFinance(),
    [account, setAccount] = useState(''),
    [file, setFile] = useState(null),
    [movements, setMovements] = useState(null),
    [skipped, setSkipped] = useState(() => new Set()),
    [problem, setProblem] = useState(''),
    [busy, setBusy] = useState(false);
  const accountId = account || data.accounts[0]?.id || '';
  const accountRow = data.accounts.find((a) => a.id === accountId);
  const matches = useMemo(
    () => (movements && accountId ? matchStatement(data, accountId, movements) : []),
    [data, accountId, movements],
  );
  const ready = matches.filter((m) => m.status === 'match' && !skipped.has(m.index));
  const counts = Object.fromEntries(
    Object.keys(STATUS).map((k) => [k, matches.filter((m) => m.status === k).length]),
  );
  async function load(f) {
    setProblem('');
    setSkipped(new Set());
    if (!f) return;
    try {
      const parsed = parseStatement(await readText(f), f.name);
      if (!parsed.length)
        throw new Error('Não encontramos movimentos nesse arquivo. Use o OFX ou CSV do banco.');
      setFile(f.name);
      setMovements(parsed);
    } catch (e) {
      setMovements(null);
      setProblem(e.message);
    }
  }
  async function confirm() {
    setBusy(true);
    try {
      await runMany(
        ready.map((m) => ({
          action: 'pay',
          data: {
            ...m.target.payload,
            account_id: accountId,
            amount_cents: Math.abs(m.amount_cents),
            paid_on: m.date > today() ? today() : m.date,
          },
        })),
        `${ready.length} movimento${ready.length > 1 ? 's' : ''} do extrato registrado${ready.length > 1 ? 's' : ''}.`,
      );
    } finally {
      setBusy(false);
    }
  }
  return (
    <Panel
      title="Importar extrato do banco"
      subtitle="Envie o arquivo OFX ou CSV do seu banco para marcar pagamentos e recebimentos automaticamente"
    >
      <div className="filters import-controls">
        <label>
          Conta do extrato
          <select value={accountId} onChange={(e) => setAccount(e.target.value)}>
            {data.accounts.map((a) => (
              <option key={a.id} value={a.id}>
                {a.name}
              </option>
            ))}
          </select>
        </label>
        <label className="file-button">
          <FileUp size={16} />
          {file || 'Escolher arquivo OFX ou CSV'}
          <input
            type="file"
            accept=".ofx,.csv,.txt,application/x-ofx,text/csv"
            onChange={(e) => load(e.target.files?.[0])}
          />
        </label>
        {movements && (
          <Button
            size="small"
            variant="ghost"
            onClick={() => {
              setMovements(null);
              setFile(null);
            }}
          >
            <X size={15} />
            Limpar
          </Button>
        )}
      </div>
      {problem && <p className="import-problem">{problem}</p>}
      {!movements && !problem && (
        <p className="paid-empty">
          O arquivo é lido só no seu navegador. Cada movimento é comparado com lançamentos, faturas
          e parcelas em aberto de valor igual e data próxima. Nada é registrado antes de você
          confirmar.
        </p>
      )}
      {movements && (
        <>
          <div className="import-summary">
            <span>{movements.length} movimentos</span>
            <span className="badge green-badge">{counts.match} encontrados</span>
            <span className="badge">{counts.registered} já registrados</span>
            {counts.debt > 0 && <span className="badge amber-badge">{counts.debt} de dívidas</span>}
            {counts.none > 0 && (
              <span className="badge red-badge">{counts.none} sem correspondência</span>
            )}
            <Button size="small" disabled={busy || !ready.length} onClick={confirm}>
              <CircleCheck size={15} />
              {busy
                ? 'Registrando…'
                : `Registrar ${ready.length} encontrado${ready.length === 1 ? '' : 's'}`}
            </Button>
          </div>
          <DataTable
            rows={matches}
            columns={[
              { key: 'date', label: 'Data', render: (m) => dateLabel(m.date) },
              {
                key: 'description',
                label: 'No banco',
                render: (m) => <span className="bank-memo">{m.description}</span>,
              },
              {
                key: 'value',
                label: 'Valor',
                render: (m) => (
                  <strong className={m.amount_cents > 0 ? 'green' : 'red'}>
                    {money(m.amount_cents)}
                  </strong>
                ),
              },
              {
                key: 'target',
                label: 'No FinanceHub',
                render: (m) => (
                  <div>
                    <span className={STATUS[m.status].className}>{STATUS[m.status].label}</span>
                    {m.target && (
                      <small className="table-detail">
                        {m.status === 'match' && <Link2 size={11} />} {m.target.label}
                        {m.target.partial && ' · pagamento parcial'}
                        {m.status === 'debt' &&
                          m.target.discount > 0 &&
                          ` · desconto de ${money(m.target.discount)}?`}
                      </small>
                    )}
                  </div>
                ),
              },
              {
                key: 'action',
                label: '',
                render: (m) =>
                  m.status === 'match' ? (
                    <label className="inline-check">
                      <input
                        type="checkbox"
                        checked={!skipped.has(m.index)}
                        onChange={() =>
                          setSkipped((prev) => {
                            const next = new Set(prev);
                            next.has(m.index) ? next.delete(m.index) : next.add(m.index);
                            return next;
                          })
                        }
                      />
                      Registrar
                    </label>
                  ) : m.status === 'debt' ? (
                    <Button
                      size="small"
                      variant="secondary"
                      onClick={() =>
                        open('amortize', null, {
                          debt_id: m.target.debt.id,
                          account_id: accountId,
                          paid_on: m.date,
                          principal_cents: m.target.principal,
                          interest_cents: m.target.interest,
                          discount_cents: Math.max(0, m.target.discount),
                          next_due_date: m.target.next_due_date,
                        })
                      }
                    >
                      <Landmark size={14} />
                      Registrar
                    </Button>
                  ) : m.status === 'none' ? (
                    <Button
                      size="small"
                      variant="ghost"
                      title="Cria um lançamento previsto; depois ele aparece como encontrado"
                      onClick={() =>
                        open('transactions', null, {
                          kind: m.amount_cents > 0 ? 'income' : 'expense',
                          description: m.description.slice(0, 200),
                          amount_cents: Math.abs(m.amount_cents),
                          account_id: accountId,
                          due_date: m.date,
                          competence: m.date,
                        })
                      }
                    >
                      <Plus size={14} />
                      Criar lançamento
                    </Button>
                  ) : null,
              },
            ]}
          />
          {accountRow && (
            <p className="panel-footnote">
              Os pagamentos entram na conta {accountRow.name} com a data do banco. Para parcelas de
              dívida, confira principal, juros e desconto no formulário antes de salvar.
            </p>
          )}
        </>
      )}
    </Panel>
  );
}
