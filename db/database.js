import mysql from 'mysql2/promise'

export function database(test = false) {
  const production = process.env.NODE_ENV === 'production' && !test
  const missing = ['DB_HOST', 'DB_NAME', 'DB_USER', 'DB_PASSWORD'].filter((key) => !process.env[key])
  if (production && missing.length) {
    throw new Error(`Missing production database variables: ${missing.join(', ')}`)
  }
  return mysql.createPool({
    host: test ? '127.0.0.1' : (process.env.DB_HOST || '127.0.0.1'),
    port: test ? 3307 : Number(process.env.DB_PORT || 3307),
    connectionLimit: test ? 55 : 12,
    database: test ? 'splitledger_test' : (process.env.DB_NAME || 'splitledger'),
    user: test ? 'tester' : (process.env.DB_USER || 'demo'),
    password: test ? 'local-test' : (process.env.DB_PASSWORD || 'local-demo'),
    timezone: 'Z',
    ssl: production ? (process.env.DB_TLS === 'true' ? {} : undefined) : { rejectUnauthorized: false },
  })
}

export async function sql(db, query, params = []) {
  const [rows] = await db.execute(query, params)
  return rows
}

export async function transaction(pool, work) {
  const db = await pool.getConnection()
  try {
    await db.beginTransaction()
    const result = await work(db)
    await db.commit()
    return result
  } catch (error) {
    await db.rollback()
    throw error
  } finally {
    db.release()
  }
}
