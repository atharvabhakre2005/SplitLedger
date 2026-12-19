import { friends, groups, invitation, createGroup, changeMember } from './groups.js'
import express from 'express'
import cookies from 'cookie-parser'
import { authentication, demo } from './auth.js'
import { sql, transaction } from '../db/database.js'
import { check, positive, createBill, payment } from './money.js'

export function app(pool, hooks = {}) {
  const api = express()
  api.use(express.json({ limit: '16kb' }), cookies())
  api.use(express.static('dist'))
  authentication(api, pool)
  api.post('/api/find', async (req, res) => {
    check(typeof req.body?.email === 'string')
    const [row] = await sql(pool, 'SELECT id FROM accounts WHERE email=?', [
      req.body.email.trim().toLowerCase(),
    ])
    res.json({ id: demo(req.actor) ? null : (row?.id ?? null) })
  })
  api.get('/api/state', async ({ actor }, res) => {
    res.json(
      await transaction(pool, async (db) => {
        const [wallet] = await sql(db, 'SELECT balance FROM wallets WHERE user_id=?', [actor])
        const bills = await sql(
          db,
          `SELECT b.* FROM bills b JOIN memberships m ON b.group_id=m.group_id
        WHERE m.active AND m.user_id=? ORDER BY b.id DESC`,
          [actor],
        )
        for (const bill of bills)
          bill.shares = await sql(db, 'SELECT * FROM bill_shares WHERE bill_id=? ORDER BY owner', [
            bill.id,
          ])
        const transfers = await sql(
          db,
          'SELECT * FROM transfers WHERE sender=? OR recipient=? ORDER BY id DESC',
          [actor, actor],
        )
        return {
          demo: demo(actor),
          users: await sql(
            db,
            demo(actor)
              ? "SELECT id,name,CONCAT(LOWER(name),'@splitledger.test') AS email FROM users WHERE id BETWEEN 1 AND 4 ORDER BY id"
              : 'SELECT id,name FROM users WHERE id>4 ORDER BY id',
          ),
          invitations: await sql(
            db,
            'SELECT sender,recipient FROM invitations WHERE sender=? OR recipient=?',
            [actor, actor],
          ),
          friends: await friends(db, actor),
          groups: await groups(db, actor),
          actor,
          balance: wallet.balance,
          bills,
          transfers,
        }
      }),
    )
  })
  api.get('/api/transfers/:id', async ({ actor, params }, res) => {
    const entries = await sql(
      pool,
      `SELECT l.* FROM ledger l JOIN transfers t ON t.id=l.transfer_id
      WHERE t.id=? AND (t.sender=? OR t.recipient=?) ORDER BY delta`,
      [positive(Number(params.id)), actor, actor],
    )
    check(entries.length, 404, 'Transfer unavailable')
    res.json(entries)
  })
  api.post('/api/friends', async (req, res) => res.json(await write(req, invitation)))
  function write(req, work) {
    return transaction(pool, async (db) => {
      await hooks.onBegin?.(db)
      return work(db, req.actor, req.body ?? {})
    })
  }
  api.post('/api/groups', async (req, res) => res.status(201).json(await write(req, createGroup)))
  api.post('/api/groups/:id/members', async (req, res) =>
    res.json(
      await write(req, (db, actor, body) =>
        changeMember(db, actor, positive(Number(req.params.id)), body),
      ),
    ),
  )
  api.post('/api/bills', async (req, res) => {
    res.status(201).json(await write(req, createBill))
  })
  api.post('/api/transfers', async (req, res) => {
    const input = { recipient: positive(req.body?.recipient), amount: positive(req.body?.amount) }
    check(demo(req.actor) === demo(input.recipient), 403, 'Choose someone in your directory')
    res.json(await payment(pool, req.actor, 'send', req.get('Idempotency-Key'), input, hooks))
  })
  api.post('/api/shares/:id/settle', async (req, res) => {
    const input = { shareId: positive(Number(req.params.id)) }
    res.json(await payment(pool, req.actor, 'settle', req.get('Idempotency-Key'), input, hooks))
  })
  api.use((err, req, res, next) => {
    if (!err.status) (hooks.onError ?? console.error)(err)
    res.status(err.status || 500).json({ error: err.status ? err.message : 'Transaction failed' })
  })
  return api
}
