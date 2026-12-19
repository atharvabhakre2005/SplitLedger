import { database } from '../db/database.js'
import { app } from './app.js'
const port = Number(process.env.PORT || 3000)
const host = process.env.HOST || (process.env.NODE_ENV === 'production' ? '0.0.0.0' : '127.0.0.1')
app(database()).listen(port, host, () => console.log(`SplitLedger listening on ${host}:${port}`))
