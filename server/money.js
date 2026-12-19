import { createHash } from 'node:crypto'
import { sql, transaction } from '../db/database.js'

export function check(ok, status = 400, message = 'Invalid input') {
  if (!ok) throw Object.assign(new Error(message), { status })
}

export function positive(n) {
  check(Number.isSafeInteger(n) && n > 0 && n <= 2147483647)
  return n
}

export async function createBill(db, actor, { groupId, total, title, participantIds }) {
  positive(groupId)
  positive(total)
  check(typeof title === 'string' && title.trim().length > 0 && title.trim().length <= 80)
  await sql(db, 'SELECT id FROM bill_groups WHERE id=? FOR UPDATE', [groupId])
  let members = await sql(
    db,
    'SELECT user_id FROM memberships WHERE group_id=? AND active ORDER BY user_id',
    [groupId],
  )
  check(
    members.some((m) => m.user_id === actor),
    403,
    'Outside group',
  )
  if (participantIds !== undefined) {
    check(
      Array.isArray(participantIds) &&
        participantIds.includes(actor) &&
        new Set(participantIds).size === participantIds.length,
      400,
      'Include the payer once',
    )
    members = members.filter((m) => participantIds.includes(m.user_id))
    check(members.length === participantIds.length, 403, 'Choose active group members only')
  }
  check(members.length >= 2, 400, 'Select at least two people')
  check(total >= members.length, 400, 'Allow at least one paisa per person')
  const { insertId } = await sql(
    db,
    'INSERT INTO bills(group_id,payer,total,title) VALUES(?,?,?,?)',
    [groupId, actor, total, title.trim()],
  )
  const base = Math.floor(total / members.length)
  for (const [i, { user_id }] of members.entries()) {
    const amount = base + Number(i < total % members.length)
    await sql(db, 'INSERT INTO bill_shares(bill_id,owner,amount,status) VALUES(?,?,?,?)', [
      insertId,
      user_id,
      amount,
      user_id === actor ? 'covered' : 'due',
    ])
  }
  return { billId: insertId }
}

// Wallet 0 is the system. Each demo wallet uses its owner's ID.
export async function post(db, sender, recipient, amount, shareId = null) {
  check(sender !== recipient, 400, 'Choose a different recipient')
  let available
  for (const id of [sender, recipient].sort((a, b) => a - b)) {
    const [wallet] = await sql(db, 'SELECT balance FROM wallets WHERE id=? FOR UPDATE', [id])
    check(wallet, 404, 'Unknown wallet')
    if (id === sender) available = wallet.balance
  }
  check(sender === 0 || available >= amount, 422, 'Insufficient funds')
  const { insertId } = await sql(
    db,
    'INSERT INTO transfers(sender,recipient,amount,share_id) VALUES(?,?,?,?)',
    [sender, recipient, amount, shareId],
  )
  await sql(db, 'INSERT INTO ledger VALUES(?,?,?),(?,?,?)', [
    insertId,
    sender,
    -amount,
    insertId,
    recipient,
    amount,
  ])
  await sql(db, 'UPDATE wallets SET balance=balance-? WHERE id=?', [amount, sender])
  await sql(db, 'UPDATE wallets SET balance=balance+? WHERE id=?', [amount, recipient])
  return { transferId: insertId, sender, recipient, amount, shareId }
}

async function settle(db, actor, shareId) {
  const [share] = await sql(db, 'SELECT * FROM bill_shares WHERE id=? FOR UPDATE', [shareId])
  check(share, 404, 'Unknown share')
  check(share.owner === actor, 403, 'Only the owner can settle')
  const [bill] = await sql(
    db,
    `SELECT payer FROM bills b JOIN memberships m ON m.group_id=b.group_id
    WHERE b.id=? AND m.active AND m.user_id=?`,
    [share.bill_id, actor],
  )
  check(bill, 403, 'Outside group')
  check(share.status === 'due', 409, 'Share already covered')
  const result = await post(db, actor, bill.payer, share.amount, shareId)
  await sql(db, "UPDATE bill_shares SET status='paid' WHERE id=?", [shareId])
  return result
}

export function payment(pool, actor, operation, key, input, hooks) {
  check(
    typeof key === 'string' && /^[!-~]{1,128}$/.test(key),
    400,
    'Invalid or missing Idempotency-Key',
  )
  const scope = [actor, operation, key]
  const digest = createHash('sha256').update(JSON.stringify(input)).digest('hex')
  return transaction(pool, async (db) => {
    await hooks.onBegin?.(db)
    // A duplicate waits on the unique index until the first writer commits or rolls back.
    await sql(
      db,
      `INSERT INTO requests(actor,operation,token,digest) VALUES(?,?,?,?)
      ON DUPLICATE KEY UPDATE token=token`,
      [...scope, digest],
    )
    const where = ' WHERE actor=? AND operation=? AND token=?'
    const [record] = await sql(
      db,
      'SELECT digest,response FROM requests' + where + ' FOR UPDATE',
      scope,
    )
    check(record.digest === digest, 409, 'Key used with different inputs')
    if (record.response) return record.response

    const response =
      operation === 'settle'
        ? await settle(db, actor, input.shareId)
        : await post(db, actor, input.recipient, input.amount)
    await sql(db, 'UPDATE requests SET response=?' + where, [JSON.stringify(response), ...scope])
    await hooks.beforeCommit?.()
    return response
  })
}
