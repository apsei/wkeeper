import * as dotenv from 'dotenv'
dotenv.config()
import * as bcrypt from 'bcryptjs'
import { closeDb, query } from '../src/db'

async function main() {
  await query(
    `TRUNCATE TABLE "TransactionEdit", "TransactionItem", "transaction", "ToolAssignment", tool, worker, supplier, location, product, "User" RESTART IDENTITY CASCADE`,
  )

  const axPass = await bcrypt.hash('tNNzvoO44', 10)
  const adminPass = await bcrypt.hash('admin123', 10)
  const workerPass = await bcrypt.hash('worker123', 10)

  await query(
    `INSERT INTO "User" (username, "passwordHash", role) VALUES ($1, $2, $3), ($4, $5, $6), ($7, $8, $9)`,
    ['axelerator', axPass, 'admin', 'admin', adminPass, 'admin', 'worker1', workerPass, 'worker'],
  )

  const workers = [
    { fullName: '\u0420\u0430\u0431\u043e\u0442\u044f\u0433\u0430 1', phone: '+7-900-000-0001', position: '\u041c\u043e\u043d\u0442\u0430\u0436\u043d\u0438\u043a' },
    { fullName: '\u0420\u0430\u0431\u043e\u0442\u044f\u0433\u0430 2', phone: '+7-900-000-0002', position: '\u0421\u043b\u0435\u0441\u0430\u0440\u044c' },
    { fullName: '\u0420\u0430\u0431\u043e\u0442\u044f\u0433\u0430 3', phone: '+7-900-000-0003', position: '\u042d\u043b\u0435\u043a\u0442\u0440\u0438\u043a' },
  ]
  for (const w of workers) {
    await query('INSERT INTO worker ("fullName", phone, position) VALUES ($1, $2, $3)', [w.fullName, w.phone, w.position])
  }

  const suppliers = [
    { name: '\u041e\u041e\u041e \u0420\u043e\u0433\u0430 \u0438 \u041a\u043e\u043f\u044b\u0442\u0430', phone: '+7-495-111-1111', email: 'horns@hooves.com' },
    { name: '\u0418\u041f \u0421\u0438\u0434\u043e\u0440\u043e\u0432', phone: null, email: 'sidorov@vendor.net' },
  ]
  for (const s of suppliers) {
    await query('INSERT INTO supplier (name, phone, email) VALUES ($1, $2, $3)', [s.name, s.phone, s.email])
  }

  const locations = [
    { name: '\u041e\u0431\u044a\u0435\u043a\u0442 \u042e\u043f\u0438\u0442\u0435\u0440', city: '\u0412\u043e\u0440\u043e\u043d\u0435\u0436', address: '\u0443\u043b. \u041b\u0435\u043d\u0438\u043d\u0430 1' },
    { name: '\u041e\u0431\u044a\u0435\u043a\u0442 \u041c\u0430\u0440\u0441', city: '\u0412\u043e\u0440\u043e\u043d\u0435\u0436', address: '\u041b\u0435\u043d\u0438\u043d\u0441\u043a\u0438\u0439 \u043f\u0440. 10' },
  ]
  for (const l of locations) {
    await query('INSERT INTO location (name, city, address) VALUES ($1, $2, $3)', [l.name, l.city, l.address])
  }

  const products = [
    { name: '\u041e\u0442\u0432\u0435\u0440\u0442\u043a\u0430', nameNormalized: '\u043e\u0442\u0432\u0435\u0440\u0442\u043a\u0430', unit: '\u0448\u0442', quantity: 50 },
    { name: '\u0421\u0430\u043c\u043e\u0440\u0435\u0437', nameNormalized: '\u0441\u0430\u043c\u043e\u0440\u0435\u0437', unit: '\u0448\u0442', quantity: 5000 },
    { name: '\u041f\u0440\u043e\u0432\u043e\u043b\u043e\u043a\u0430', nameNormalized: '\u043f\u0440\u043e\u0432\u043e\u043b\u043e\u043a\u0430', unit: '\u043c', quantity: 200 },
    { name: '\u041b\u0438\u0441\u0442 2\u043c\u043c', nameNormalized: '\u043b\u0438\u0441\u0442 2\u043c\u043c', unit: '\u0448\u0442', quantity: 800 },
    { name: '\u041f\u0438\u0432\u043e', nameNormalized: '\u043f\u0438\u0432\u043e', unit: '\u043b', quantity: 20 },
  ]
  for (const p of products) {
    await query(
      'INSERT INTO product (name, "nameNormalized", unit, quantity) VALUES ($1, $2, $3, $4)',
      [p.name, p.nameNormalized, p.unit, p.quantity],
    )
  }

  console.log('seed done')
}

main()
  .catch((e) => {
    console.error(e)
    process.exitCode = 1
  })
  .finally(async () => {
    await closeDb()
  })
