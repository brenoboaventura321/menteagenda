require('dotenv').config();
const fs = require('fs'), crypto = require('crypto'), { Client } = require('pg');
(async () => {
  const c = new Client({ connectionString: process.env.DATABASE_URL });
  await c.connect();
  for (const f of ['schema.sql', 'seed.sql']) await c.query(fs.readFileSync(__dirname + '/' + f, 'utf8'));
  const s = crypto.randomBytes(16).toString('hex');
  await c.query('update usuarios set senha_hash=$1', [s + ':' + crypto.scryptSync('demo1234', s, 64).toString('hex')]);
  console.log('Contas de teste com senha: demo1234');
  console.log('Banco pronto ✔ (tabelas criadas e dados de demonstração inseridos)');
  await c.end();
})().catch(e => { console.error('Falha:', e.message); process.exit(1); });
