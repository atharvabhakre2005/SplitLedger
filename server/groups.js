import { demo } from './auth.js'
import { sql } from '../db/database.js'
import { check, positive } from './money.js'

export async function friends(db, actor) {
  const rows = await sql(
    db,
    `SELECT IF(first_id=?,second_id,first_id) AS id
    FROM friendships WHERE first_id=? OR second_id=?`,
    [actor, actor, actor],
  )
  return rows.map((row) => row.id)
}

export async function invitation(db, actor, { userId, action = 'request' }) {
  positive(userId)
  check(actor !== userId, 400, 'Choose another person')
  check(demo(actor) === demo(userId), 404, 'Unknown user')
  check(['request', 'accept', 'reject'].includes(action))
  const pair = [actor, userId].sort((a, b) => a - b)
  // Both directions use the same two locks, before any snapshot read.
  for (const id of pair) {
    check(
      (await sql(db, 'SELECT id FROM users WHERE id=? FOR UPDATE', [id])).length,
      404,
      'Unknown user',
    )
  }
  if (action === 'request') {
    check(!(await friends(db, actor)).includes(userId), 409, 'Already friends')
    const pending = await sql(
      db,
      'SELECT sender FROM invitations WHERE first_id=? AND second_id=?',
      pair,
    )
    check(!pending.length, 409, 'A request is already pending')
    await sql(db, 'INSERT INTO invitations(sender,recipient) VALUES(?,?)', [actor, userId])
  } else {
    const result = await sql(db, 'DELETE FROM invitations WHERE sender=? AND recipient=?', [
      userId,
      actor,
    ])
    check(result.affectedRows === 1, 403, 'No incoming request from this user')
    if (action === 'accept') await sql(db, 'INSERT INTO friendships VALUES(?,?)', pair)
  }
  return { userId, action }
}

export async function groups(db, actor) {
  const rows = await sql(
    db,
    `SELECT g.*,m.user_id FROM bill_groups g
    JOIN memberships mine ON mine.group_id=g.id AND mine.active AND mine.user_id=?
    JOIN memberships m ON m.group_id=g.id AND m.active ORDER BY g.id DESC,m.user_id`,
    [actor],
  )
  const result = new Map()
  for (const { id, name, creator, user_id } of rows) {
    if (!result.has(id)) result.set(id, { id, name, creator, members: [] })
    result.get(id).members.push(user_id)
  }
  return [...result.values()]
}

export async function createGroup(db, actor, { name, memberIds }) {
  check(typeof name === 'string' && name.trim().length > 0 && name.trim().length <= 60)
  check(
    Array.isArray(memberIds) && memberIds.length && new Set(memberIds).size === memberIds.length,
    400,
    'Select at least one friend',
  )
  const allowed = await friends(db, actor)
  check(
    memberIds.every((id) => allowed.includes(id)),
    403,
    'Only friends can be added',
  )
  const { insertId } = await sql(db, 'INSERT INTO bill_groups(name,creator) VALUES(?,?)', [
    name.trim(),
    actor,
  ])
  for (const id of [actor, ...memberIds]) {
    await sql(db, 'INSERT INTO memberships(group_id,user_id) VALUES(?,?)', [insertId, id])
  }
  return { groupId: insertId }
}

export async function changeMember(db, actor, groupId, { userId, action }) {
  positive(userId)
  check(['add', 'remove'].includes(action))
  // Serialize with bill creation. The first snapshot read happens after the lock.
  const [group] = await sql(db, 'SELECT creator FROM bill_groups WHERE id=? FOR UPDATE', [groupId])
  check(group?.creator === actor, 403, 'Only the group creator can manage members')
  check(userId !== actor, 400, 'The creator stays in the group')
  if (action === 'add') {
    check((await friends(db, actor)).includes(userId), 403, 'Add this person as a friend first')
    await sql(
      db,
      `INSERT INTO memberships(group_id,user_id) VALUES(?,?)
      ON DUPLICATE KEY UPDATE active=TRUE`,
      [groupId, userId],
    )
  } else {
    const [debt] = await sql(
      db,
      `SELECT s.id FROM bill_shares s JOIN bills b ON b.id=s.bill_id
      WHERE b.group_id=? AND s.status='due' AND (s.owner=? OR b.payer=?) LIMIT 1`,
      [groupId, userId, userId],
    )
    check(!debt, 409, 'Settle outstanding shares for this member first')
    const result = await sql(
      db,
      'UPDATE memberships SET active=FALSE WHERE group_id=? AND user_id=? AND active',
      [groupId, userId],
    )
    check(result.affectedRows, 404, 'Unknown member')
  }
  return { groupId, userId, action }
}
