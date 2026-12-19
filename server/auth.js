import { argon2, randomBytes, createHash, timingSafeEqual } from 'node:crypto'
import { promisify } from 'node:util'
import { sql, transaction } from '../db/database.js'
import { check, post } from './money.js'

const derive = promisify(argon2)
const hashPassword = (password, salt) =>
  derive('argon2id', {
    message: password,
    nonce: salt,
    memory: 19456,
    passes: 2,
    parallelism: 1,
    tagLength: 32,
  })
const digest = (token) => createHash('sha256').update(token).digest()
const cookie = {
  httpOnly: true,
  sameSite: 'strict',
  secure: process.env.NODE_ENV === 'production',
  path: '/',
}
export const demo = (id) => Number.isInteger(id) && id >= 1 && id <= 4

function credentials(body) {
  const { email, password } = body ?? {}
  check(
    typeof email === 'string' &&
      email.length <= 254 &&
      /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email.trim()) &&
      /^[!-~]+$/.test(email.trim()),
    400,
    'Enter a valid email address',
  )
  check(
    typeof password === 'string' && password.length >= 12 && password.length <= 128,
    400,
    'Use 12 to 128 characters for your password',
  )
  return { email: email.trim().toLowerCase(), password }
}

// A fixed IP window shared by all API processes. Count before doing expensive work.
async function throttle(pool, ip) {
  const attempts = await transaction(pool, async (db) => {
    await sql(
      db,
      `INSERT INTO auth_limits VALUES(?,1,NOW()+INTERVAL 1 MINUTE)
    ON DUPLICATE KEY UPDATE attempts=IF(until_at<=NOW(),1,attempts+1),
    until_at=IF(until_at<=NOW(),NOW()+INTERVAL 1 MINUTE,until_at)`,
      [ip],
    )
    const [row] = await sql(db, 'SELECT attempts FROM auth_limits WHERE ip=?', [ip])
    return row.attempts
  })
  check(attempts <= 10, 429, 'Too many attempts. Try again in a minute.')
}

async function startSession(pool, req, res, identify) {
  const token = randomBytes(32).toString('hex')
  const id = await transaction(pool, async (db) => {
    const userId = await identify(db)
    await sql(db, 'DELETE FROM sessions WHERE token_hash=?', [req.sessionHash])
    await sql(db, 'INSERT INTO sessions VALUES(?,?,NOW()+INTERVAL 8 HOUR)', [digest(token), userId])
    return userId
  })
  res.cookie('session', token, { ...cookie, maxAge: 8 * 60 * 60 * 1000 }).json({ id })
}

export function authentication(api, pool) {
  api.use('/api', (req, res, next) => {
    res.set('Cache-Control', 'no-store')
    if (req.method === 'POST')
      check(
        req.is('application/json') && req.get('Sec-Fetch-Site') !== 'cross-site',
        403,
        'Expected same-site JSON',
      )
    req.sessionHash = digest(typeof req.cookies.session === 'string' ? req.cookies.session : '')
    next()
  })
  api.get('/api/demo', async (req, res) =>
    res.json(await sql(pool, 'SELECT id,name FROM users WHERE id BETWEEN 1 AND 4 ORDER BY id')),
  )
  api.post('/api/demo', async (req, res) => {
    const id = req.body?.id
    check(demo(id), 403, 'Select a demo account')
    await startSession(pool, req, res, async (db) => {
      check(
        (await sql(db, 'SELECT id FROM users WHERE id=?', [id])).length,
        404,
        'Seed the demo first',
      )
      return id
    })
  })
  api.post('/api/register', async (req, res) => {
    await throttle(pool, req.ip)
    const { email, password } = credentials(req.body)
    const name = req.body.name
    check(
      typeof name === 'string' && name.trim().length > 0 && name.trim().length <= 40,
      400,
      'Enter a name up to 40 characters',
    )
    const salt = randomBytes(16)
    const hash = await hashPassword(password, salt)
    await startSession(pool, req, res, async (db) => {
      try {
        const { insertId: id } = await sql(
          db,
          'INSERT INTO accounts(email,salt,password_hash) VALUES(?,?,?)',
          [email, salt, hash],
        )
        await sql(db, 'INSERT INTO users VALUES(?,?)', [id, name.trim()])
        await sql(db, 'INSERT INTO wallets(id,user_id) VALUES(?,?)', [id, id])
        await post(db, 0, id, 10000)
        return id
      } catch (error) {
        if (error.code === 'ER_DUP_ENTRY') check(false, 409, 'Email already registered')
        throw error
      }
    })
  })
  api.post('/api/login', async (req, res) => {
    await throttle(pool, req.ip)
    const { email, password } = credentials(req.body)
    const [account] = await sql(pool, 'SELECT * FROM accounts WHERE email=?', [email])
    const hash = await hashPassword(password, account?.salt ?? Buffer.alloc(16))
    check(
      account && timingSafeEqual(hash, account.password_hash),
      401,
      'Incorrect email or password',
    )
    await startSession(pool, req, res, async () => account.id)
  })
  api.post('/api/logout', async (req, res) => {
    await sql(pool, 'DELETE FROM sessions WHERE token_hash=?', [req.sessionHash])
    res.clearCookie('session', cookie).json({ ok: true })
  })
  api.use('/api', async (req, res, next) => {
    const [session] = await sql(
      pool,
      'SELECT user_id FROM sessions WHERE token_hash=? AND expires_at>NOW()',
      [req.sessionHash],
    )
    check(session, 401, 'Please sign in again')
    req.actor = session.user_id
    check(
      !req.get('X-Current-User') || req.get('X-Current-User') === String(req.actor),
      401,
      'Account changed. Reload to continue.',
    )
    next()
  })
}
