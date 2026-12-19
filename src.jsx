import { Access } from './auth.jsx'
import { LogOut } from 'lucide-react'
import { Friends, Groups } from './people.jsx'
import { Contact } from 'lucide-react'
import React, { useState, useEffect } from 'react'
import { createRoot } from 'react-dom/client'
import {
  Wallet,
  ReceiptText,
  History,
  ArrowUpRight,
  ArrowDownLeft,
  ChevronDown,
  ArrowRight,
  Check,
  Utensils,
  Layers,
  Eye,
  EyeOff,
  Plus,
  Users,
} from 'lucide-react'
import './style.css'

const money = (n) =>
  '₹' + (n / 100).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
function paise(value) {
  if (!/^\d{1,8}(\.\d{1,2})?$/.test(value)) throw Error('Use up to two decimal places.')
  const [whole, fraction = ''] = value.split('.')
  const n = Number(whole) * 100 + Number(fraction.padEnd(2, '0'))
  if (!n || n > 2147483647) throw Error('Enter a positive amount up to ₹2,14,74,836.47.')
  return n
}
let currentUser
async function api(path, body, key) {
  const headers = { 'Content-Type': 'application/json' }
  if (currentUser) headers['X-Current-User'] = String(currentUser)
  if (key) headers['Idempotency-Key'] = key
  const res = await fetch('/api' + path, {
    method: body ? 'POST' : 'GET',
    headers,
    body: JSON.stringify(body),
  })
  const data = await res.json()
  if (!res.ok) throw Object.assign(Error(data.error), { status: res.status })
  return data
}
const pages = [
  ['Wallet', Wallet],
  ['Group Bills', ReceiptText],
  ['Transaction History', History],
  ['Friends', Contact],
  ['Groups', Users],
]
function App() {
  const [demos, setDemos] = useState([])
  const [loading, load] = useState(true)

  const [state, set] = useState(null)
  const [page, go] = useState(0)
  const [busy, wait] = useState(false)
  const [message, tell] = useState('')
  const [hidden, hide] = useState(false)
  const [detail, show] = useState([])
  const [recipient, choose] = useState(null)
  const [draft, renew] = useState(() => crypto.randomUUID())
  const [groupId, selectGroup] = useState(null)
  const users = state?.users ?? []
  const actor = state?.actor
  const name = (id) => users.find((u) => u.id === id)?.name || 'System'
  const avatar = (id) => <span className={'avatar a' + id}>{name(id)[0]}</span>
  function navigate(i) {
    go(i)
    show([])
    tell('')
    renew(crypto.randomUUID())
  }
  async function run(task) {
    wait(true)
    tell('')
    try {
      await task()
    } catch (e) {
      if (e.status === 401) {
        currentUser = null
        set(null)
      }
      tell(e.message)
    } finally {
      wait(false)
    }
  }
  async function refresh() {
    const data = await api('/state')
    currentUser = data.actor
    set(data)
    return data
  }
  function authenticate(path, body) {
    run(async () => {
      const result = await api(path, body)
      currentUser = result.id
      set(null)
      await refresh()
      choose(null)
      selectGroup(null)
      navigate(0)
      hide(false)
    })
  }
  const logout = () =>
    run(async () => {
      await api('/logout', {})
      currentUser = null
      set(null)
      navigate(0)
    })
  useEffect(() => {
    run(async () => {
      setDemos(await api('/demo'))
      try {
        await refresh()
      } catch (e) {
        if (e.status !== 401) throw e
      }
    }).finally(() => load(false))
  }, [])
  if (loading) return <main>Opening SplitLedger…</main>
  if (!state) return <Access {...{ authenticate, busy, message, demos }} clear={tell} />
  const others = users.filter((u) => u.id !== actor)
  const target = recipient ?? others[0]?.id
  const due = (b) => b.shares.find((s) => s.owner === actor && s.status === 'due')
  const group = state.groups.find((g) => g.id === groupId) ?? state.groups[0]
  const bills = state.bills.filter((b) => b.group_id === group?.id)
  const openBills = (id) => {
    selectGroup(id)
    navigate(1)
  }
  const save = (path, body, message, done) =>
    run(async () => {
      const result = await api(path, body)
      await refresh()
      done?.(result)
      tell(message)
    })
  const pending = state.bills.find(due)
  async function submit(e) {
    e.preventDefault()
    const form = e.currentTarget
    const fields = new FormData(form)
    run(async () => {
      const amount = paise(fields.get('amount'))
      if (page === 0) await api('/transfers', { amount, recipient: target }, draft)
      else
        await api('/bills', {
          total: amount,
          title: fields.get('title'),
          groupId: group.id,
          participantIds: [actor, ...fields.getAll('people').map(Number)],
        })
      form.reset()
      renew(crypto.randomUUID())
      tell(
        page === 0
          ? 'Sent ' + money(amount) + ' to ' + name(target)
          : 'Bill created. Wallet balances unchanged.',
      )
      await refresh()
    })
  }
  const form = (
    <form
      key={page + '-' + actor + '-' + group?.id}
      className="panel"
      onSubmit={submit}
      onChange={() => renew(crypto.randomUUID())}
    >
      <h2>{page === 0 ? 'Send money' : 'Create a bill'}</h2>
      {page === 0 ? (
        <>
          <label>Send to</label>
          {!others.length && (
            <p>Your directory is empty. Register a second account to try payments.</p>
          )}
          <div className="choices">
            {others.map((u) => (
              <button
                key={u.id}
                type="button"
                aria-pressed={target === u.id}
                onClick={() => {
                  choose(u.id)
                  renew(crypto.randomUUID())
                }}
              >
                {avatar(u.id)}
                {u.name}
                {target === u.id && <Check size={16} />}
              </button>
            ))}
          </div>
        </>
      ) : (
        <label>
          Bill name
          <input name="title" placeholder="e.g. Sunday brunch" maxLength={80} required />
        </label>
      )}
      <label>
        {page === 0 ? 'Amount' : 'Bill total'}
        <span className="amount">
          ₹
          <input
            name="amount"
            aria-label="Amount"
            inputMode="decimal"
            placeholder="0.00"
            required
          />
        </span>
      </label>
      {page === 1 && group && (
        <>
          <p>Split equally with you, the payer. Choose who else shares this bill.</p>
          {group.members
            .filter((id) => id !== actor)
            .map((id) => (
              <label className="person" key={id}>
                <input
                  type="checkbox"
                  aria-label={name(id)}
                  name="people"
                  defaultChecked
                  value={id}
                />
                {avatar(id)}
                {name(id)}
              </label>
            ))}
          {group.members.length < 2 && <p>Add a member under Groups before creating a bill.</p>}
        </>
      )}
      <button
        className="primary"
        disabled={busy || (page === 0 && !target) || (page === 1 && group?.members.length < 2)}
      >
        {page === 0 ? (
          <>
            Send money <ArrowUpRight />
          </>
        ) : (
          <>
            Create bill <Plus />
          </>
        )}
      </button>
    </form>
  )
  function activity(t) {
    const incoming = t.recipient === actor
    const expanded = detail[0]?.transfer_id === t.id
    return (
      <div key={t.id} className="entry">
        <button
          className="row"
          aria-expanded={expanded}
          onClick={() => run(async () => show(expanded ? [] : await api('/transfers/' + t.id)))}
        >
          <span className={incoming ? 'icon green' : 'icon'}>
            {incoming ? <ArrowDownLeft /> : <ArrowUpRight />}
          </span>
          <span className="grow">
            {!t.sender
              ? 'Opening balance'
              : incoming
                ? 'From ' + name(t.sender)
                : 'To ' + name(t.recipient)}
            <small>
              {t.share_id ? 'Bill settlement' : !t.sender ? 'System credit' : 'Transfer'} ·{' '}
              {new Date(t.created_at).toLocaleString('en-IN', {
                day: 'numeric',
                month: 'short',
                hour: 'numeric',
                minute: '2-digit',
              })}
            </small>
          </span>
          <b className={incoming ? 'credit' : ''}>
            {incoming ? '+' : '−'}
            {money(t.amount)}
          </b>
          <ChevronDown size={17} />
        </button>
        {expanded && (
          <section>
            <strong>Transfer #{t.id} · Ledger entries</strong>
            {detail.map((l) => (
              <p key={l.wallet_id}>
                {name(l.wallet_id)} · Wallet #{l.wallet_id}
                <b>
                  {l.delta < 0 ? '−' : '+'}
                  {money(Math.abs(l.delta))}
                </b>
              </p>
            ))}
            Net ₹0.00
          </section>
        )}
      </div>
    )
  }
  return (
    <>
      <header>
        <div className="wrap">
          <strong className="brand">
            <Layers size={30} />
            SplitLedger
          </strong>
          <nav>
            {[0, 3, 4, 1, 2].map((i) => {
              const [label, Icon] = pages[i]
              return (
                <button
                  key={label}
                  aria-current={page === i ? 'page' : undefined}
                  onClick={() => navigate(i)}
                  disabled={busy}
                >
                  <Icon size={18} />
                  {label}
                </button>
              )
            })}
          </nav>
          <div className="account">
            <div className="profile">
              {avatar(actor)}
              <span className="username">{name(actor)}</span>
              {state.demo && (
                <>
                  <ChevronDown size={16} />
                  <select
                    aria-label="Demo user"
                    value={actor}
                    disabled={busy}
                    onChange={(e) => authenticate('/demo', { id: Number(e.target.value) })}
                  >
                    {users.map((u) => (
                      <option value={u.id} key={u.id}>
                        {u.name}
                      </option>
                    ))}
                  </select>
                </>
              )}
            </div>
            <button aria-label="Sign out" title="Sign out" disabled={busy} onClick={logout}>
              <LogOut size={18} />
            </button>
          </div>
        </div>
      </header>
      <main>
        <div className="row heading">
          <h1>{pages[page][0]}</h1>
          <span className="badge">{state.demo ? 'Demo mode' : 'Simulated INR'}</span>
        </div>
        {message && (
          <div role="status">
            {message}
            <button onClick={() => tell('')}>Dismiss</button>
          </div>
        )}
        <fieldset disabled={busy}>
          {page === 3 && (
            <Friends
              {...{ state, users, avatar, save, money }}
              reload={() => run(refresh)}
              find={(email, done) =>
                run(async () => {
                  const result = await api('/find', { email })
                  await refresh()
                  done(result.id)
                })
              }
              send={(id) => {
                choose(id)
                navigate(0)
              }}
              openGroups={() => navigate(4)}
            />
          )}
          {page === 4 && (
            <Groups
              {...{ state, avatar, name, save, openBills, money }}
              openFriends={() => navigate(3)}
            />
          )}
          {page === 1 && !group && (
            <div className="panel">
              <h2>No groups yet</h2>
              <p>Connect with friends to split a bill.</p>
              <button className="link" onClick={() => navigate(4)}>
                Create a group
              </button>
            </div>
          )}
          {page === 1 && group && (
            <div className="filter">
              <select
                aria-label="Bill group"
                value={group?.id ?? ''}
                onChange={(e) => {
                  selectGroup(Number(e.target.value))
                  tell('')
                }}
              >
                {state.groups.map((g) => (
                  <option key={g.id} value={g.id}>
                    {g.name} · {g.members.length} members
                  </option>
                ))}
              </select>
              <button className="link" onClick={() => navigate(4)}>
                Manage groups <ArrowRight size={16} />
              </button>
            </div>
          )}
          {(page === 0 || (page === 1 && group)) && (
            <div className="grid">
              <div className="stack">
                {page === 0 ? (
                  <>
                    <div className="card">
                      <svg className="art" viewBox="0 0 300 260" aria-hidden="true">
                        <circle cx="193" cy="131" r="74" fill="#ff8854" />
                        {Array.from({ length: 15 }, (_, i) => (
                          <ellipse
                            key={i}
                            cx="175"
                            cy="140"
                            rx="165"
                            ry={35 + i * 4}
                            transform={'rotate(' + (-48 + i * 1.8) + ' 175 140)'}
                            fill="none"
                            stroke="#fff1c7"
                            opacity=".8"
                          />
                        ))}
                        <path
                          fill="#fff7cd"
                          d="M98 43q0 21 21 21-21 0-21 21 0-21-21-21 21 0 21-21M240 178q0 14 14 14-14 0-14 14 0-14-14-14 14 0 14-14"
                        />
                      </svg>
                      <button aria-label="Toggle balance" onClick={() => hide(!hidden)}>
                        Available balance {hidden ? <EyeOff size={18} /> : <Eye size={18} />}
                      </button>
                      <div className="balance">{hidden ? '••••' : money(state.balance)}</div>
                      <div className="owner">
                        <Wallet size={18} />
                        {name(actor)}’s wallet
                      </div>
                    </div>
                    <button
                      className="panel row preview"
                      onClick={() => openBills(pending?.group_id)}
                    >
                      <span className="icon">
                        <ReceiptText />
                      </span>
                      <span className="grow">
                        {pending ? pending.title : 'Group bills'}
                        <small>
                          {pending ? 'You owe ' + name(pending.payer) : 'No outstanding shares'}
                        </small>
                      </span>
                      {pending && money(due(pending).amount)}
                      <ArrowRight size={18} />
                    </button>
                  </>
                ) : !bills.length ? (
                  <div className="panel">
                    No bills yet. Create the first expense for {group.name}.
                  </div>
                ) : (
                  bills.map((b) => (
                    <div className="panel" key={b.id}>
                      <div className="row">
                        <span className="icon">
                          <Utensils />
                        </span>
                        <span className="grow">
                          {b.title}
                          <small>
                            {name(b.payer)} paid · {group.name}
                          </small>
                        </span>
                        {money(b.total)}
                      </div>
                      {b.shares.map((s) => (
                        <div className="row share" key={s.id}>
                          {avatar(s.owner)}
                          <span className="grow">
                            {name(s.owner)}
                            <small>
                              {s.status === 'due'
                                ? 'Owes ' + name(b.payer)
                                : s.status === 'paid'
                                  ? 'Paid'
                                  : 'Payer’s share'}
                            </small>
                          </span>
                          {money(s.amount)}
                          {s === due(b) && (
                            <button
                              className="primary"
                              onClick={() =>
                                run(async () => {
                                  await api('/shares/' + s.id + '/settle', {}, 'share-' + s.id)
                                  tell('Paid ' + money(s.amount) + ' to ' + name(b.payer))
                                  await refresh()
                                })
                              }
                            >
                              Pay share
                            </button>
                          )}
                        </div>
                      ))}
                    </div>
                  ))
                )}
              </div>
              {form}
            </div>
          )}
          {(page === 0 || page === 2) && (
            <div className="panel history">
              {page === 0 && (
                <div className="row">
                  <h2>Recent activity</h2>
                  <button onClick={() => navigate(2)}>
                    View all <ArrowRight size={16} />
                  </button>
                </div>
              )}
              {state.transfers.slice(0, page === 0 ? 3 : undefined).map(activity)}
            </div>
          )}
        </fieldset>
        <footer>
          <Users size={15} />{' '}
          {state.demo
            ? 'Simulated INR · Switch demo users from the profile menu'
            : 'Simulated INR · No real money'}
        </footer>
      </main>
    </>
  )
}
createRoot(document.getElementById('root')).render(<App />)
