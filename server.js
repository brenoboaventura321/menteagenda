require('dotenv').config();
const express = require('express'), { Pool } = require('pg'), crypto = require('crypto'), path = require('path');

const pool = new Pool({ connectionString: process.env.DATABASE_URL });
pool.on('error', e => console.error('Conexão ociosa encerrada:', e.message)); // evita derrubar o servidor
const q = (sql, p) => pool.query(sql, p).then(r => r.rows);
const err = (status, message) => Object.assign(new Error(message), { status });
const SECRET = process.env.SALA_SECRET || 'troque-esta-chave';
const DEMO = process.env.DEMO_LOGIN !== 'off';
const CODIGO = process.env.CODIGO_CLINICA || 'menteagenda-equipe'; // exigido no cadastro de psicólogo e recepção

const app = express();
const json = express.json({ limit: '3mb' });   // usado só na importação de agenda (planilha em base64)
const jsonPadrao = express.json();
app.use((req, res, next) => req.path.startsWith('/api/psi/agenda/importar') ? next() : jsonPadrao(req, res, next));
app.use(express.static(path.join(__dirname, 'public')));

async function tx(fn) {
  const c = await pool.connect();
  try { await c.query('begin'); const r = await fn(c); await c.query('commit'); return r; }
  catch (e) { await c.query('rollback'); throw e; }
  finally { c.release(); }
}
// Notificações SIMULADAS (registradas no banco). Troque por e-mail/SMS reais depois.
const notificar = (c, id, evento) => c.query(
  "insert into notificacoes(consulta_id,canal,mensagem) select $1::int, canal, $2::text from (values ('E-mail'),('SMS')) v(canal)",
  [id, evento + ': aviso enviado ao paciente (simulado)']);

// Autenticação + controle de acesso por perfil (feito no servidor)
const auth = (...papeis) => async (req, res, next) => {
  const t = (req.headers.authorization || '').replace('Bearer ', '');
  const [u] = t ? await q("select u.id,u.nome,u.papel from sessoes s join usuarios u on u.id=s.usuario_id where s.token=$1 and s.criado_em > now() - interval '12 hours'", [t]) : [];
  if (!u) throw err(401, 'Sessão expirada. Entre novamente.');
  if (papeis.length && !papeis.includes(u.papel)) throw err(403, 'Seu perfil não tem acesso a este recurso.');
  req.u = u; next();
};

/* ---------- Login com e-mail e senha ---------- */
const hash = p => { const s = crypto.randomBytes(16).toString('hex'); return s + ':' + crypto.scryptSync(p, s, 64).toString('hex'); };
const confere = (p, h) => { const [s, k] = String(h || '').split(':'); if (!k) return false; const a = Buffer.from(k, 'hex'), b = crypto.scryptSync(String(p || ''), s, 64); return a.length === b.length && crypto.timingSafeEqual(a, b); };
const tentativas = new Map(); // limite simples: 5 erros por e-mail a cada 10 min
const sessao = async u => { const token = crypto.randomUUID(); await q('insert into sessoes(token,usuario_id) values($1,$2)', [token, u.id]); return { token, user: { id: u.id, nome: u.nome, papel: u.papel } }; };

app.get('/api/demo/:papel', async (req, res) => {  // só lista e-mails de teste quando DEMO_LOGIN != off
  res.json(DEMO ? await q('select nome,email from usuarios where papel=$1 order by id', [req.params.papel]) : []);
});
app.post('/api/entrar', async (req, res) => {
  const { papel, senha } = req.body, email = String(req.body.email || '').toLowerCase().trim();
  const t = tentativas.get(email) || { n: 0, ate: 0 };
  if (t.n >= 5 && Date.now() < t.ate) throw err(429, 'Muitas tentativas. Aguarde alguns minutos.');
  const [u] = await q('select id,nome,papel,senha_hash from usuarios where email=$1 and papel=$2', [email, papel]);
  if (!u || !confere(senha, u.senha_hash)) { tentativas.set(email, { n: t.n + 1, ate: Date.now() + 600000 }); throw err(401, 'E-mail ou senha incorretos para este perfil.'); }
  tentativas.delete(email);
  res.json(await sessao(u));
});
app.post('/api/cadastro', async (req, res) => {  // paciente: livre · psicólogo/recepção: exigem o código da clínica
  const { papel = 'paciente', nome, senha, codigo, crp, especialidade } = req.body, valor = +req.body.valor, email = String(req.body.email || '').toLowerCase().trim();
  if (!['paciente', 'psicologo', 'recepcionista'].includes(papel)) throw err(400, 'Perfil inválido.');
  if (!nome || !email.includes('@') || String(senha || '').length < 6) throw err(400, 'Informe nome, e-mail válido e senha com no mínimo 6 caracteres.');
  if (papel !== 'paciente' && codigo !== CODIGO) throw err(403, 'Código da clínica inválido. Peça à coordenação.');
  if (papel === 'psicologo' && (!crp || !especialidade || !(valor > 0))) throw err(400, 'Informe CRP, especialidade e valor da sessão.');
  const u = await tx(async c => {
    const u = (await c.query('insert into usuarios(papel,nome,email,senha_hash) values($1,$2,$3,$4) returning id,nome,papel', [papel, nome.trim(), email, hash(senha)])).rows[0];
    if (papel === 'psicologo') await c.query('insert into psicologos(usuario_id,especialidade,crp,valor,nota) values($1,$2,$3,$4,null)', [u.id, especialidade.trim(), crp.trim(), valor]);
    return u;
  });
  res.status(201).json(await sessao(u));
});

/* ---------- Psicólogos e horários ---------- */
app.get('/api/psicologos', auth(), async (req, res) => res.json(await q(
  'select u.id,u.nome,p.especialidade,p.crp,p.valor,p.nota,p.foto from psicologos p join usuarios u on u.id=p.usuario_id order by u.id')));

app.get('/api/horarios', auth(), async (req, res) => {
  const dono = req.u.papel === 'psicologo', psi = dono ? req.u.id : +req.query.psicologo;
  res.json(await q(`select id,to_char(data,'YYYY-MM-DD') data,to_char(hora,'HH24:MI') hora,status from horarios
    where psicologo_id=$1 and data>=current_date and ($2 or status='livre') order by data,hora`, [psi, dono]));
});
app.post('/api/horarios', auth('psicologo'), async (req, res) => {
  await q('insert into horarios(psicologo_id,data,hora) values($1,$2,$3)', [req.u.id, req.body.data, req.body.hora]);
  res.status(201).json({ ok: true });
});
app.patch('/api/horarios/:id', auth('psicologo'), async (req, res) => {
  const r = await q("update horarios set status = case status when 'livre' then 'bloqueado' else 'livre' end where id=$1 and psicologo_id=$2 and status<>'reservado' returning id", [req.params.id, req.u.id]);
  if (!r.length) throw err(409, 'Horário reservado ou inexistente.');
  res.json({ ok: true });
});

/* ---------- Consultas ---------- */
const CONS = `select c.id,c.status,c.modalidade,c.psicologo_id,to_char(h.data,'YYYY-MM-DD') data,to_char(h.hora,'HH24:MI') hora,
  pa.nome paciente,ps.nome psicologo,pp.foto psi_foto from consultas c join horarios h on h.id=c.horario_id left join psicologos pp on pp.usuario_id=c.psicologo_id
  join usuarios pa on pa.id=c.paciente_id join usuarios ps on ps.id=c.psicologo_id`;

app.get('/api/consultas', auth(), async (req, res) => {
  const col = { paciente: 'c.paciente_id', psicologo: 'c.psicologo_id' }[req.u.papel]; // recepção vê todas
  const rows = await q(`${CONS} ${col ? `where ${col}=$1` : ''} order by h.data desc,h.hora desc`, col ? [req.u.id] : []);
  res.json(rows.map(r => ({ ...r, sala: crypto.createHmac('sha256', SECRET).update(String(r.id)).digest('hex').slice(0, 12) })));
});

app.post('/api/consultas', auth('paciente', 'recepcionista'), async (req, res) => {
  const { horario_id, modalidade } = req.body, pac = req.u.papel === 'paciente' ? req.u.id : +req.body.paciente_id;
  if (!pac) throw err(400, 'Selecione o paciente.');
  const r = await tx(async c => {
    const h = (await c.query("update horarios set status='reservado' where id=$1 and status='livre' returning psicologo_id", [horario_id])).rows[0];
    if (!h) throw err(409, 'Esse horário acabou de ser ocupado. Escolha outro.');
    const n = (await c.query('insert into consultas(paciente_id,psicologo_id,horario_id,modalidade) values($1,$2,$3,$4) returning id', [pac, h.psicologo_id, horario_id, modalidade])).rows[0];
    await notificar(c, n.id, 'Agendamento');
    return n;
  });
  res.status(201).json(r);
});

app.patch('/api/consultas/:id', auth('paciente', 'recepcionista', 'psicologo'), async (req, res) => {
  const { acao, horario_id } = req.body, id = +req.params.id, u = req.u;
  await tx(async c => {
    const a = (await c.query('select * from consultas where id=$1 for update', [id])).rows[0];
    if (!a) throw err(404, 'Consulta não encontrada.');
    if (u.papel === 'paciente' && (a.paciente_id !== u.id || !['cancelar', 'remarcar'].includes(acao))) throw err(403, 'Sem permissão.');
    if (u.papel === 'psicologo') {   // só presença/falta, só das próprias consultas, e só depois do horário
      if (a.psicologo_id !== u.id || !['confirmar', 'faltar'].includes(acao)) throw err(403, 'Sem permissão.');
      const ok = (await c.query("select 1 from horarios where id=$1 and (data + hora) <= (now() at time zone 'America/Fortaleza')", [a.horario_id])).rows[0];
      if (!ok) throw err(409, 'Só é possível registrar presença ou falta depois do horário da consulta.');
    }
    if (a.status === 'cancelada') throw err(409, 'Consulta já cancelada.');
    const liberar = () => c.query("update horarios set status='livre' where id=$1", [a.horario_id]);
    if (acao === 'cancelar') { await liberar(); await c.query("update consultas set status='cancelada' where id=$1", [id]); }
    else if (acao === 'remarcar') {
      const n = (await c.query("update horarios set status='reservado' where id=$1 and status='livre' and psicologo_id=$2 returning id", [horario_id, a.psicologo_id])).rows[0];
      if (!n) throw err(409, 'Horário indisponível.');
      await liberar(); await c.query("update consultas set horario_id=$1,status='agendada' where id=$2", [horario_id, id]);
    }
    else if (acao === 'confirmar' || acao === 'faltar') await c.query('update consultas set status=$1 where id=$2', [acao === 'confirmar' ? 'confirmada' : 'falta', id]);
    else throw err(400, 'Ação inválida.');
    if (['cancelar', 'remarcar'].includes(acao)) await notificar(c, id, acao === 'cancelar' ? 'Cancelamento' : 'Remarcação');
  });
  res.json({ ok: true });
});

/* ---------- Prontuário (somente o psicólogo responsável) ---------- */
const minha = async (req) => { const [c] = await q('select id from consultas where id=$1 and psicologo_id=$2', [req.params.id, req.u.id]); if (!c) throw err(404, 'Consulta não encontrada.'); };
app.get('/api/prontuarios/:id', auth('psicologo'), async (req, res) => {
  await minha(req);
  const [p] = await q('select texto from prontuarios where consulta_id=$1', [req.params.id]);
  res.json({ texto: p ? p.texto : '' });
});
app.put('/api/prontuarios/:id', auth('psicologo'), async (req, res) => {
  await minha(req);
  await q('insert into prontuarios(consulta_id,texto) values($1,$2) on conflict (consulta_id) do update set texto=$2, atualizado_em=now()', [req.params.id, String(req.body.texto || '')]);
  res.json({ ok: true });
});

/* ---------- Recepção ---------- */
app.get('/api/pacientes', auth('recepcionista'), async (req, res) => res.json(await q("select id,nome from usuarios where papel='paciente' order by nome")));
app.get('/api/notificacoes', auth('recepcionista'), async (req, res) => res.json(await q(
  "select n.canal,n.mensagem,to_char(n.criado_em at time zone 'America/Fortaleza','DD/MM HH24:MI') quando,pa.nome paciente from notificacoes n join consultas c on c.id=n.consulta_id join usuarios pa on pa.id=c.paciente_id order by n.id desc limit 12")));
app.get('/api/relatorio', auth('recepcionista'), async (req, res) => {
  const [r] = await q(`select count(*)::int total, count(*) filter (where c.status='confirmada')::int confirmadas, count(*) filter (where c.status='falta')::int faltas
    from consultas c join horarios h on h.id=c.horario_id
    where c.status<>'cancelada' and ($1::int is null or c.psicologo_id=$1) and ($2::date is null or h.data=$2)`,
    [req.query.psicologo || null, req.query.data || null]);
  res.json(r);
});

require('./routes/psicologo')({ app, q, tx, err, auth, json });   // faltas, dashboard e importação de agenda

app.use((e, req, res, next) => {
  if (e.code === '23505') e = err(409, 'Registro já existe (e-mail ou horário duplicado).');
  else if (String(e.code).startsWith('22')) e = err(400, 'Dados inválidos.');
  const s = e.status || 500; if (s === 500) console.error(e);
  res.status(s).json({ erro: s === 500 ? 'Erro interno do servidor.' : e.message });
});
app.listen(process.env.PORT || 3000, () => console.log('MenteAgenda no ar: http://localhost:' + (process.env.PORT || 3000)));
