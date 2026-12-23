import { pool } from "../src/database/pool.js"

export default async function teardown() {
  await pool.end()
}
