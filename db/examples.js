import { randomBytes } from 'node:crypto'
import { database, sql, transaction } from './database.js'
import { createGroup } from '../server/groups.js'
import { createBill, post, positive } from '../server/money.js'

// Synthetic profiles have no usable password. Nobody needs a shared login.
async function profile(db, owner, name) {
  const { insertId: id } = await sql(
    db,
    'INSERT INTO accounts(email,salt,password_hash) VALUES(?,?,?)',
    [name.toLowerCase() + '.' + owner + '@examples.invalid', randomBytes(16), randomBytes(32)],
  )
  await sql(db, 'INSERT INTO users VALUES(?,?)', [id, name])
  await sql(db, 'INSERT INTO wallets(id,user_id) VALUES(?,?)', [id, id])
  await post(db, 0, id, 10000)
  return id
}

async function connect(db, a, b) {
  const pair = [a, b].sort((x, y) => x - y)
  const pending = await sql(
    db,
    'SELECT sender FROM invitations WHERE first_id=? AND second_id=?',
    pair,
  )
  if (pending.length) throw Error('Resolve existing requests before adding these examples.')
  await sql(
    db,
    'INSERT INTO friendships VALUES(?,?) ON DUPLICATE KEY UPDATE first_id=first_id',
    pair,
  )
}

// Only settle shares inserted in this transaction.
async function expense(db, groupId, payer, title, total, paidBy = [], participantIds) {
  const { billId } = await createBill(db, payer, { groupId, title, total, participantIds })
  for (const owner of paidBy) {
    const [share] = await sql(
      db,
      "SELECT id,amount FROM bill_shares WHERE bill_id=? AND owner=? AND status='due' FOR UPDATE",
      [billId, owner],
    )
    await post(db, owner, payer, share.amount, share.id)
    await sql(db, "UPDATE bill_shares SET status='paid' WHERE id=?", [share.id])
  }
}

async function examples(db, owner) {
  const [user] = await sql(db, 'SELECT name FROM users WHERE id=? FOR UPDATE', [owner])
  if (!user) throw Error('Unknown user')
  const existing = await sql(db, 'SELECT id FROM bill_groups WHERE creator=? AND name=?', [
    owner,
    'Goa weekend',
  ])
  if (existing.length) return 'Already loaded for user ' + owner

  const demo = owner === 1
  const [a, b, c] = demo
    ? [2, 3, 4]
    : await Promise.all(['Ananya', 'Vihaan', 'Zoya'].map((name) => profile(db, owner, name)))
  for (const id of [a, b, c]) await connect(db, owner, id)
  await connect(db, a, b)
  const sender = demo ? c : await profile(db, owner, 'Arjun')
  const recipient = demo ? a : owner
  const [x, y] = [sender, recipient].sort((i, j) => i - j)
  await sql(
    db,
    `INSERT INTO invitations(sender,recipient)
    SELECT ?,? WHERE NOT EXISTS (SELECT 1 FROM friendships WHERE first_id=? AND second_id=?)
    AND NOT EXISTS (SELECT 1 FROM invitations WHERE first_id=? AND second_id=?)`,
    [sender, recipient, x, y, x, y],
  )

  const trip = await createGroup(db, owner, { name: 'Goa weekend', memberIds: [a, b, c] })
  await expense(db, trip.groupId, owner, 'Beachside lunch', 28000)
  await expense(db, trip.groupId, b, 'Airport cab', 12800, [a, c])
  await expense(db, trip.groupId, c, 'Sunset ferry', 9000, [a, b], [a, b, c])

  const home = await createGroup(db, a, { name: 'Flatmates', memberIds: [owner, b] })
  await expense(db, home.groupId, a, 'Groceries', 12001, [b])
  await expense(db, home.groupId, owner, 'Wi-Fi recharge', 18000)
  await expense(db, home.groupId, b, 'Milk and bread', 3600, [a], [a, b])

  // Two cab shares, two ferry shares, one grocery share and one breakfast share.
  // Close the sample friends' net positions with ordinary wallet transfers.
  if (demo) {
    await post(db, b, owner, 1200)
    await post(db, owner, a, 1200)
  } else await post(db, b, a, 1200)
  await post(db, c, a, 2800)
  return 'Added two groups and six bills for user ' + owner
}

const pool = database()
try {
  const registered = process.argv[2] === undefined ? null : positive(Number(process.argv[2]))
  if (registered && registered <= 4)
    throw Error('Pass a registered user ID or omit it for demo only')
  const result = await transaction(pool, async (db) => {
    const before = await sql(db, 'SELECT id,balance FROM wallets WHERE id>0 ORDER BY id')
    const messages = [await examples(db, 1)]
    if (registered) messages.push(await examples(db, registered))
    const after = await sql(db, 'SELECT id,balance FROM wallets WHERE id>0 ORDER BY id')
    if (before.some((w) => !after.some((v) => v.id === w.id && v.balance === w.balance)))
      throw Error('Balance changed')
    const mismatch = await sql(
      db,
      `SELECT w.id FROM wallets w LEFT JOIN ledger l ON w.id=l.wallet_id
      GROUP BY w.id,w.balance HAVING w.balance<>COALESCE(SUM(delta),0)`,
    )
    const invalid = await sql(
      db,
      `SELECT t.id FROM transfers t LEFT JOIN ledger l ON t.id=l.transfer_id
      GROUP BY t.id HAVING COUNT(l.delta)<>2 OR SUM(l.delta)<>0`,
    )
    if (invalid.length || mismatch.length) throw Error('Ledger check failed')
    return messages
  })
  console.log(result)
} finally {
  await pool.end()
}
