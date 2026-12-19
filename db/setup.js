import { readFile } from 'node:fs/promises'
import { database, transaction, sql } from './database.js'
import { post, createBill } from '../server/money.js'

export async function migrate(pool) {
  for (const file of ['./001.sql', './002.sql', './003.sql']) {
    const source = await readFile(new URL(file, import.meta.url), 'utf8')
    for (const statement of source.split(';').filter((s) => s.trim())) await pool.query(statement)
  }
  const columns = await sql(pool, "SHOW COLUMNS FROM memberships LIKE 'active'")
  if (!columns.length)
    await pool.query(`ALTER TABLE memberships ADD active BOOLEAN NOT NULL DEFAULT TRUE,
    ADD FOREIGN KEY(group_id) REFERENCES bill_groups(id)`)
}

export async function reset(pool, test) {
  const [row] = await sql(pool, 'SELECT DATABASE() AS db')
  if (row.db !== (test ? 'splitledger_test' : 'splitledger')) throw Error('Wrong database')
  for (const table of [
    'sessions',
    'auth_limits',
    'invitations',
    'accounts',
    'requests',
    'ledger',
    'transfers',
    'bill_shares',
    'bills',
    'memberships',
    'bill_groups',
    'friendships',
    'wallets',
    'users',
  ])
    await pool.query('DROP TABLE IF EXISTS ' + table)
  await migrate(pool)
  await transaction(pool, async (db) => {
    await sql(db, 'INSERT INTO wallets(id) VALUES(0)')
    for (const [id, name, amount] of [
      [1, 'Atharva', 25000],
      [2, 'Rohan', 10000],
      [3, 'Meera', 18000],
      [4, 'Kabir', 32000],
    ]) {
      await sql(db, 'INSERT INTO users VALUES(?,?)', [id, name])
      await sql(db, 'INSERT INTO wallets(id,user_id) VALUES(?,?)', [id, id])
      if (id === 1) await sql(db, "INSERT INTO bill_groups VALUES(1,'Friends',1)")
      await sql(db, 'INSERT INTO memberships(group_id,user_id) VALUES(1,?)', [id])
      await post(db, 0, id, amount)
    }
    await sql(db, 'INSERT INTO friendships VALUES(1,2)')
    await createBill(db, 1, { groupId: 1, title: 'Dinner at the café', total: 22000 })
  })
}

if (import.meta.main) {
  const pool = database()
  try {
    if (process.argv[2] === 'seed') await reset(pool, false)
    else await migrate(pool)
  } finally {
    await pool.end()
  }
}
