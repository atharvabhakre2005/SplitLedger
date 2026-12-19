import React, { useState } from 'react'
import { UserPlus, ArrowUpRight, Users, Plus, ArrowRight } from 'lucide-react'

function outstanding(bills, id, other) {
  let owes = 0,
    owed = 0
  for (const bill of bills) {
    for (const share of bill.shares) {
      if (share.status !== 'due') continue
      if (share.owner === id && (!other || bill.payer === other)) owes += share.amount
      if (bill.payer === id && (!other || share.owner === other)) owed += share.amount
    }
  }
  return { owes, owed }
}

export function Friends({ state, users, avatar, send, save, money, openGroups, reload, find }) {
  const [search, filter] = useState('')
  const [found, setFound] = useState(null)
  const pending = state.invitations
  const friends = users.filter((u) => state.friends.includes(u.id))
  const matches = users.filter(
    (u) =>
      u.id !== state.actor &&
      !state.friends.includes(u.id) &&
      !pending.some((r) => r.sender === u.id || r.recipient === u.id) &&
      (u.id === found ||
        (u.name + ' ' + (u.email || '')).toLowerCase().includes(search.trim().toLowerCase())),
  )
  return (
    <div className="grid social">
      <div className="panel">
        <h2>My friends · {friends.length}</h2>
        {!friends.length && <p>Add someone to start a group.</p>}
        {friends.map((u) => {
          const { owes, owed } = outstanding(state.bills, state.actor, u.id)
          return (
            <div className="row share" key={u.id}>
              {avatar(u.id)}
              <span className="grow">
                {u.name}
                {!!owes && <small>You owe {money(owes)}</small>}
                {!!owed && <small className="credit">Owes you {money(owed)}</small>}
                {!owes && !owed && <small>All settled</small>}
              </span>
              <button onClick={() => send(u.id)}>
                Send <ArrowUpRight size={16} />
              </button>
            </div>
          )
        })}
        <p>Balances reflect unpaid bill shares. Use Group Bills to settle them.</p>
        <button className="link" onClick={openGroups}>
          Manage groups <ArrowRight size={16} />
        </button>
      </div>
      <div className="panel">
        <div className="row">
          <h2 className="grow">Find friends</h2>
          <button className="link" onClick={reload}>
            Refresh
          </button>
        </div>
        {pending.map((r) => {
          const incoming = r.recipient === state.actor
          const id = incoming ? r.sender : r.recipient
          const answer = (action) =>
            save(
              '/friends',
              { userId: id, action },
              action === 'accept' ? 'Friend added' : 'Request rejected',
            )
          return (
            <div key={id} className="row share">
              {avatar(id)}
              <span className="grow">
                {users.find((u) => u.id === id)?.name}
                <small>{incoming ? 'Friend request' : 'Pending'}</small>
              </span>
              {incoming && (
                <>
                  <button onClick={() => answer('accept')}>Accept</button>
                  <button onClick={() => answer('reject')}>Reject</button>
                </>
              )}
            </div>
          )
        })}
        <form
          onSubmit={(e) => {
            e.preventDefault()
            if (!state.demo && search.includes('@')) find(search, setFound)
          }}
        >
          <label>
            Name or email
            <input
              type="search"
              placeholder="Search by name or exact email"
              value={search}
              onChange={(e) => {
                setFound(null)
                filter(e.target.value)
              }}
            />
          </label>
          {!state.demo && search.includes('@') && <button className="link">Look up email</button>}
        </form>
        {matches.map((u) => (
          <div className="row share" key={u.id}>
            {avatar(u.id)}
            <span className="grow">
              {u.name}
              <small>{u.email || 'User #' + u.id}</small>
            </span>
            <button
              aria-label={'Add ' + u.name}
              onClick={() => save('/friends', { userId: u.id }, 'Request sent to ' + u.name)}
            >
              <UserPlus size={17} />
              Request
            </button>
          </div>
        ))}
        {!matches.length && (
          <p>
            {users.length === friends.length + 1
              ? 'Everyone in the directory is a friend.'
              : 'No other matches.'}
          </p>
        )}
      </div>
    </div>
  )
}

export function Groups({ state, avatar, name, save, openBills, openFriends, money }) {
  const [expanded, expand] = useState(null)
  const [selected, select] = useState([])
  const [title, rename] = useState('')
  const create = (e) => {
    e.preventDefault()
    save('/groups', { name: title, memberIds: selected }, 'Group created', ({ groupId }) => {
      expand(groupId)
      rename('')
      select([])
    })
  }
  return (
    <div className="grid social">
      <div className="stack">
        {!state.groups.length && (
          <div className="panel">Create your first group to start splitting bills.</div>
        )}
        {state.groups.map((g) => {
          const bills = state.bills.filter((b) => b.group_id === g.id)
          const admin = g.creator === state.actor
          const available = state.friends.filter((id) => !g.members.includes(id))
          const change = (userId, action) =>
            save('/groups/' + g.id + '/members', { userId, action }, 'Membership updated')
          return (
            <div className="panel" key={g.id}>
              <div className="row">
                <span className="icon">
                  <Users />
                </span>
                <span className="grow">
                  {g.name}
                  <small>
                    {g.members.length} {g.members.length === 1 ? 'member' : 'members'} ·{' '}
                    {bills.length} {bills.length === 1 ? 'bill' : 'bills'} ·{' '}
                    {money(bills.reduce((n, b) => n + b.total, 0))} spent
                  </small>
                </span>
              </div>
              <div className="actions">
                <button className="link" onClick={() => openBills(g.id)}>
                  View bills <ArrowRight size={16} />
                </button>
                <button
                  aria-expanded={expanded === g.id}
                  onClick={() => expand(expanded === g.id ? null : g.id)}
                >
                  {expanded === g.id ? 'Hide members' : admin ? 'Manage members' : 'Members'}
                </button>
              </div>
              {expanded === g.id && (
                <>
                  {g.members.map((id) => {
                    const { owes, owed } = outstanding(bills, id)
                    return (
                      <div className="row share" key={id}>
                        {avatar(id)}
                        <span className="grow">
                          {name(id)}
                          {g.creator === id ? ' · Creator' : ''}
                          {!!owes && <small>Owes {money(owes)}</small>}
                          {!!owed && <small>Is owed {money(owed)}</small>}
                          {!owes && !owed && <small>All settled</small>}
                        </span>
                        {admin &&
                          id !== state.actor &&
                          (owes || owed ? (
                            <small>Settle first</small>
                          ) : (
                            <button
                              aria-label={'Remove ' + name(id)}
                              onClick={() => change(id, 'remove')}
                            >
                              Remove
                            </button>
                          ))}
                      </div>
                    )
                  })}
                  {admin &&
                    available.map((id) => (
                      <div key={id} className="row share">
                        {avatar(id)}
                        <span className="grow">{name(id)}</span>
                        <button onClick={() => change(id, 'add')}>Add member</button>
                      </div>
                    ))}
                  {admin && (
                    <button className="link actions" onClick={openFriends}>
                      Find more friends <UserPlus size={16} />
                    </button>
                  )}
                </>
              )}
            </div>
          )
        })}
      </div>
      <form className="panel" onSubmit={create}>
        <h2>Create a group</h2>
        <label>
          Group name
          <input
            placeholder="e.g. Goa trip"
            value={title}
            onChange={(e) => rename(e.target.value)}
            maxLength={60}
            required
          />
        </label>
        <p>Choose friends to join you. You’ll be the group creator.</p>
        {state.friends.map((id) => (
          <label className="person" key={id}>
            <input
              type="checkbox"
              aria-label={name(id)}
              checked={selected.includes(id)}
              onChange={(e) =>
                select(e.target.checked ? [...selected, id] : selected.filter((i) => i !== id))
              }
            />
            {avatar(id)}
            {name(id)}
          </label>
        ))}
        <button type="button" className="link actions" onClick={openFriends}>
          Add friends <UserPlus size={16} />
        </button>
        <button className="primary" disabled={!selected.length || !title.trim()}>
          Create group <Plus size={17} />
        </button>
      </form>
    </div>
  )
}
