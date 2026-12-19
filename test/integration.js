import { test, beforeEach, after, afterEach } from 'node:test'
import assert from 'node:assert/strict'
import { once } from 'node:events'
import { database, sql } from '../db/database.js'
import { reset } from '../db/setup.js'
import { app } from '../server/app.js'

const db = database(true)
const errors = []
const hooks = { onError: (e) => errors.push(e.code || e.message) }
const server = app(db, hooks).listen(0, '127.0.0.1')
await once(server, 'listening')
const base = 'http://127.0.0.1:' + server.address().port + '/api'
const sessions = {}
async function request(actor, path, body, key) {
  const headers = { 'Content-Type': 'application/json', cookie: sessions[actor] || '' }
  if (key) headers['Idempotency-Key'] = key
  const response = await fetch(base + path, {
    method: body ? 'POST' : 'GET',
    headers,
    body: JSON.stringify(body),
  })
  if (['/demo', '/register', '/login'].includes(path) && response.ok)
    sessions[actor] = response.headers.get('set-cookie').split(';')[0]
  return { status: response.status, data: await response.json() }
}
const send = (key, amount = 8000, actor = 2, recipient = 1) =>
  request(actor, '/transfers', { recipient, amount }, key)
const settle = (key) => request(2, '/shares/2/settle', {}, key)
const query = (q) => sql(db, q)
const balances = async () =>
  (await query('SELECT balance FROM wallets ORDER BY id')).map((w) => w.balance)
async function snapshot() {
  return Promise.all(
    ['wallets', 'transfers', 'ledger', 'requests', 'bill_shares'].map((t) =>
      query('SELECT * FROM ' + t + ' ORDER BY 1,2'),
    ),
  )
}

beforeEach(async () => {
  await reset(db, true)
  for (const id of [1, 2, 3]) await request(id, '/demo', { id })
})
afterEach(async () => {
  delete hooks.beforeCommit
  delete hooks.onBegin
  assert.deepEqual(errors.splice(0), [])
  assert.deepEqual(
    await query(`SELECT t.id FROM transfers t LEFT JOIN ledger l ON l.transfer_id=t.id
    GROUP BY t.id HAVING COUNT(l.delta)<>2 OR SUM(delta)<>0 OR
    SUM(wallet_id=sender AND delta=-amount)<>1 OR SUM(wallet_id=recipient AND delta=amount)<>1`),
    [],
  )
  assert.deepEqual(
    await query(`SELECT w.id FROM wallets w LEFT JOIN ledger l ON w.id=l.wallet_id
    GROUP BY w.id,w.balance HAVING w.balance<>COALESCE(SUM(delta),0)`),
    [],
  )
})
after(async () => {
  server.close()
  await db.end()
})

async function race(tasks) {
  const ids = new Set()
  const gate = Promise.withResolvers()
  const timer = setTimeout(() => gate.reject(Error('Race barrier timed out')), 15000)
  hooks.onBegin = (conn) => {
    ids.add(conn.threadId)
    if (ids.size === tasks.length) gate.resolve()
    return gate.promise
  }
  try {
    const results = await Promise.all(tasks.map((run) => run()))
    assert.equal(ids.size, tasks.length)
    assert.deepEqual(errors, [])
    return results
  } finally {
    clearTimeout(timer)
    delete hooks.onBegin
  }
}

test('50 concurrent retries replay one posting', async () => {
  const results = await race(Array.from({ length: 50 }, () => () => send('same')))
  for (const r of results) {
    assert.equal(r.status, 200)
    assert.deepEqual(r.data, results[0].data)
  }
  assert.deepEqual(await balances(), [-85000, 33000, 2000, 18000, 32000])
  assert.equal((await query('SELECT * FROM transfers')).length, 5)
  assert.equal((await query('SELECT * FROM requests')).length, 1)
  assert.equal((await request(2, '/transfers/' + results[0].data.transferId)).data.length, 2)
})

test('conflicting amount leaves the original response intact', async () => {
  const first = await send('key')
  assert.equal(first.status, 200)
  const before = await snapshot()
  assert.equal((await send('key', 1)).status, 409)
  assert.deepEqual(await send('key'), first)
  assert.deepEqual(await snapshot(), before)
})

test('₹100 race: two ₹80 sends', async (t) => {
  const results = await race([() => send('a'), () => send('b', 8000, 2, 3)])
  assert.deepEqual(results.map((r) => r.status).sort(), [200, 422])
  assert.equal(results.find((r) => r.status === 422).data.error, 'Insufficient funds')
  const final = await balances()
  assert.equal(final[2], 2000)
  assert.equal((await query('SELECT * FROM requests')).length, 1)
  t.diagnostic(JSON.stringify({ responses: results, rohanPaise: final[2] }))
})

test('one paid share, one linked transfer', async () => {
  const results = await race([() => settle('a'), () => settle('b')])
  assert.deepEqual(results.map((r) => r.status).sort(), [200, 409])
  const winner = results.findIndex((r) => r.status === 200)
  assert.deepEqual(await settle(['a', 'b'][winner]), results[winner])
  assert.deepEqual(await balances(), [-85000, 30500, 4500, 18000, 32000])
  assert.deepEqual(await query("SELECT id FROM bill_shares WHERE status='paid'"), [{ id: 2 }])
  assert.deepEqual(await query('SELECT share_id FROM transfers WHERE share_id IS NOT NULL'), [
    { share_id: 2 },
  ])
})

test('failure after all writes rolls back', async () => {
  const before = await snapshot()
  hooks.beforeCommit = () => {
    throw Error('injected')
  }
  assert.equal((await settle('fail')).status, 500)
  assert.equal(errors.pop(), 'injected')
  assert.deepEqual(await snapshot(), before)
  delete hooks.beforeCommit
  assert.equal((await settle('fail')).status, 200)
})

test('remainder goes to lowest member IDs without moving funds', async () => {
  const before = await balances()
  const r = await request(2, '/bills', { groupId: 1, title: 'Tea', total: 1003 })
  assert.equal(r.status, 201)
  const shares = (await request(2, '/state')).data.bills[0].shares
  assert.deepEqual(
    shares.map((s) => s.amount),
    [251, 251, 251, 250],
  )
  assert.equal(
    shares.reduce((sum, s) => sum + s.amount, 0),
    1003,
  )
  assert.deepEqual(await balances(), before)
})

test('20 opposite-direction pairs without deadlocks', async () => {
  const before = await balances()
  const results = await race(
    Array.from({ length: 20 }, (_, i) => [
      () => send('pair' + i, 100, 1, 2),
      () => send('pair' + i, 100, 2, 1),
    ]).flat(),
  )
  assert.ok(results.every((r) => r.status === 200))
  assert.equal((await query('SELECT * FROM transfers')).length, 44)
  assert.deepEqual(await balances(), before)
})

test('authentication, ownership, membership and input guards', async () => {
  const before = await snapshot()
  assert.equal((await request(0, '/state')).status, 401)
  assert.equal((await request(3, '/shares/2/settle', {}, 'x')).status, 403)
  assert.equal((await request(2, '/transfers/1')).status, 404)
  assert.equal((await request(2, '/bills', { groupId: 2, title: 'Tea', total: 100 })).status, 403)
  assert.equal((await send()).status, 400)
  for (const n of [0, -1, 1.2, 2 ** 53, '100']) assert.equal((await send('x', n)).status, 400)
  await assert.rejects(query('UPDATE ledger SET delta=10'), /Append only/)
  assert.deepEqual(await snapshot(), before)
})

test('direct send and settlement share a key across operations and ignore forged fields', async () => {
  const [direct, share] = await race([
    () => request(2, '/transfers', { sender: 3, recipient: 1, amount: 100 }, 'mixed'),
    () => request(2, '/shares/2/settle', { recipient: 4, amount: 1 }, 'mixed'),
  ])
  assert.equal(direct.status, 200)
  assert.equal(share.status, 200)
  assert.equal(direct.data.sender, 2)
  assert.equal(share.data.recipient, 1)
  assert.equal(share.data.amount, 5500)
  assert.deepEqual(await balances(), [-85000, 30600, 4400, 18000, 32000])
  assert.equal((await query('SELECT * FROM requests')).length, 2)
  assert.equal((await request(2, '/shares/3/settle', {}, 'mixed')).status, 409)
})

const addFriend = (actor, userId) => request(actor, '/friends', { userId })
const group = (memberIds) => request(2, '/groups', { name: 'Goa trip', memberIds })
const change = (actor, userId, action) => request(actor, '/groups/2/members', { userId, action })
const expense = (actor, participantIds) =>
  request(actor, '/bills', { groupId: 2, title: 'Taxi', total: 1001, participantIds })
const state = async (actor) => (await request(actor, '/state')).data

test('friendship is mutual and unique, only creators manage group membership', async () => {
  assert.equal((await addFriend(2, 2)).status, 400)
  assert.equal((await addFriend(2, 99)).status, 404)
  assert.equal((await group([3])).status, 403)
  const results = await Promise.all([addFriend(2, 3), addFriend(2, 3)])
  assert.deepEqual(results.map((r) => r.status).sort(), [200, 409])
  assert.equal((await group([3])).status, 403)
  assert.equal((await request(2, '/friends', { userId: 3, action: 'accept' })).status, 403)
  assert.equal((await request(3, '/friends', { userId: 2, action: 'accept' })).status, 200)
  assert.deepEqual((await state(3)).friends, [2])
  assert.ok((await state(2)).friends.includes(3))
  assert.equal((await group([3])).status, 201)
  assert.equal((await state(1)).groups.length, 1)
  assert.equal((await expense(1, [1, 2])).status, 403)
  assert.equal((await change(3, 1, 'add')).status, 403)
  assert.equal((await change(2, 4, 'add')).status, 403)
  assert.equal((await change(2, 1, 'add')).status, 200)
  assert.deepEqual((await state(1)).groups[0].members, [1, 2, 3])
  assert.equal((await change(2, 2, 'remove')).status, 400)
})

test('selected split protects debtor and creditor until settlement, retains history', async () => {
  await addFriend(2, 3)
  await request(3, '/friends', { userId: 2, action: 'accept' })
  await group([1, 3])
  assert.equal((await expense(1, [1, 4])).status, 403)
  assert.equal((await expense(1, [2, 3])).status, 400)
  assert.equal((await expense(1, [1, 1])).status, 400)
  assert.equal((await expense(1, [3, 1])).status, 201)
  const bill = (await state(3)).bills[0]
  assert.deepEqual(
    bill.shares.map((s) => [s.owner, s.amount]),
    [
      [1, 501],
      [3, 500],
    ],
  )
  for (const id of [1, 3]) assert.equal((await change(2, id, 'remove')).status, 409)
  assert.equal(
    (await request(3, '/shares/' + bill.shares[1].id + '/settle', {}, 'taxi')).status,
    200,
  )
  assert.equal((await change(2, 1, 'remove')).status, 200)
  assert.equal((await state(1)).bills.length, 1)
  assert.equal((await state(2)).bills[0].shares[1].status, 'paid')
  assert.equal((await expense(1, [1, 3])).status, 403)
  assert.equal((await change(2, 1, 'add')).status, 200)
  assert.equal((await state(1)).bills[0].id, bill.id)
})

test('concurrent removal cannot strand a new share', async () => {
  await group([1])
  const [bill, remove] = await race([() => expense(2, [1, 2]), () => change(2, 1, 'remove')])
  assert.deepEqual([bill.status, remove.status], bill.status === 201 ? [201, 409] : [403, 200])
  const data = await state(1)
  assert.equal(data.groups.length, bill.status === 201 ? 2 : 1)
  assert.equal(
    (await query('SELECT * FROM bills WHERE group_id=2')).length,
    bill.status === 201 ? 1 : 0,
  )
})

test('settlement racing removal either blocks removal or clears the debt first', async () => {
  const [paid, removed] = await race([
    () => settle('dinner'),
    () => request(1, '/groups/1/members', { action: 'remove', userId: 2 }),
  ])
  assert.equal(paid.status, 200)
  assert.ok([200, 409].includes(removed.status))
  assert.equal((await state(2)).groups.length, removed.status === 200 ? 0 : 1)
  assert.deepEqual(await query('SELECT status FROM bill_shares WHERE id=2'), [{ status: 'paid' }])
})
const signup = { name: 'Isha', email: 'Isha@example.test', password: 'coffee and mangoes' }
test('concurrent signup creates one funded wallet and isolates demo users', async () => {
  const results = await Promise.all([
    request(5, '/register', signup),
    request(5, '/register', { ...signup, email: 'isha@example.test' }),
  ])
  assert.deepEqual(results.map((r) => r.status).sort(), [200, 409])
  const account = await state(5)
  assert.equal(account.balance, 10000)
  assert.equal(account.demo, false)
  assert.equal(account.transfers.length, 1)
  assert.equal(account.transfers[0].sender, 0)
  assert.deepEqual(
    account.users.map((u) => u.name),
    ['Isha'],
  )
  assert.equal((await state(1)).users.length, 4)
  assert.equal((await request(1, '/demo', { id: account.actor })).status, 403)
  assert.equal((await send('cross', 1, 1, account.actor)).status, 403)
  assert.equal((await addFriend(5, 1)).status, 404)
  assert.equal((await query('SELECT * FROM accounts')).length, 1)
  assert.equal((await query('SELECT * FROM wallets')).length, 6)
})

test('session rotation, logout, password checks and expiry', async () => {
  assert.equal((await request(5, '/register', { ...signup, password: 'short' })).status, 400)
  assert.equal((await request(5, '/register', signup)).status, 200)
  sessions[6] = sessions[5]
  assert.equal(
    (await request(5, '/login', { ...signup, password: 'incorrect phrase' })).status,
    401,
  )
  assert.equal((await request(5, '/login', signup)).status, 200)
  assert.notEqual(sessions[5], sessions[6])
  assert.equal((await request(6, '/state')).status, 401)
  assert.equal((await request(5, '/logout', {})).status, 200)
  assert.equal((await request(5, '/state')).status, 401)
  assert.equal((await request(5, '/login', signup)).status, 200)
  await query('UPDATE sessions SET expires_at=NOW()')
  assert.equal((await request(5, '/state')).status, 401)
  assert.equal((await send('expired', 1, 5, 1)).status, 401)
})

test('authentication throttle resets after its window', async () => {
  for (let i = 0; i < 10; i++) assert.equal((await request(0, '/login', signup)).status, 401)
  assert.equal((await request(0, '/login', signup)).status, 429)
  await query('UPDATE auth_limits SET until_at=NOW()')
  assert.equal((await request(0, '/login', signup)).status, 401)
})

test('registered friends can reject, request again, accept and transfer', async () => {
  await request(5, '/register', signup)
  await request(6, '/register', { ...signup, email: 'neha@example.test', name: 'Neha' })
  assert.equal((await request(5, '/find', { email: 'neha@example.test' })).data.id, 6)
  await addFriend(5, 6)
  assert.equal((await state(6)).invitations.length, 1)
  assert.equal((await request(6, '/friends', { userId: 5, action: 'reject' })).status, 200)
  assert.deepEqual((await state(5)).friends, [])
  assert.deepEqual((await state(5)).invitations, [])
  await addFriend(5, 6)
  assert.equal((await request(6, '/friends', { userId: 5, action: 'accept' })).status, 200)
  assert.deepEqual((await state(5)).friends, [6])
  assert.equal((await send('send', 1500, 5, 6)).status, 200)
  assert.equal((await state(6)).balance, 11500)
})
