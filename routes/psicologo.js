// Perfil do psicólogo: relatório de faltas, dashboard de abstenções e importação de agenda.
// Todas as rotas filtram por req.u.id (o psicólogo só enxerga os próprios atendimentos).
const { lerAgenda, planilhaParaTexto, hojeISO, TZ } = require('../lib/agenda');

module.exports = ({ app, q, tx, err, auth, json }) => {
  const ISO = /^\d{4}-\d{2}-\d{2}$/;
  const addDias = (s, n) => { const d = new Date(s + 'T00:00:00Z'); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
  const dias = (a, b) => Math.round((new Date(b) - new Date(a)) / 864e5) + 1;

  function periodo(req) {
    const ate = req.query.ate || hojeISO(), de = req.query.de || addDias(ate, -89);
    if (!ISO.test(de) || !ISO.test(ate) || de > ate) throw err(400, 'Período inválido.');
    if (dias(de, ate) > 731) throw err(400, 'Período máximo: 2 anos.');
    return { de, ate };
  }
  // Base de cálculo: só atendimentos com desfecho registrado (confirmada ou falta). Canceladas e ainda "agendadas" ficam de fora.
  const BASE = `from consultas c join horarios h on h.id=c.horario_id join usuarios pa on pa.id=c.paciente_id
    where c.psicologo_id=$1 and c.status in ('confirmada','falta') and h.data between $2::date and $3::date`;
  const F = "count(*) filter (where c.status='falta')::int faltas, count(*)::int total";

  /* ---------- Relatório de faltas por paciente ---------- */
  app.get('/api/psi/faltas', auth('psicologo'), async (req, res) => {
    const { de, ate } = periodo(req), pac = +req.query.paciente || null, p = [req.u.id, de, ate];
    const [por_paciente, faltas, [resumo]] = await Promise.all([
      q(`select pa.id paciente_id, pa.nome paciente, ${F}, to_char(max(h.data) filter (where c.status='falta'),'YYYY-MM-DD') ultima_falta
         ${BASE} group by pa.id, pa.nome having count(*) filter (where c.status='falta')>0 order by faltas desc, pa.nome`, p),
      q(`select c.id, pa.id paciente_id, pa.nome paciente, to_char(h.data,'YYYY-MM-DD') data, to_char(h.hora,'HH24:MI') hora, c.modalidade
         ${BASE} and c.status='falta' and ($4::int is null or c.paciente_id=$4) order by h.data desc, h.hora desc`, [...p, pac]),
      q(`select ${F}, count(distinct pa.id) filter (where c.status='falta')::int pacientes ${BASE} and ($4::int is null or c.paciente_id=$4)`, [...p, pac]),
    ]);
    res.json({ de, ate, resumo, por_paciente, faltas });
  });

  /* ---------- Dashboard de abstenções ---------- */
  app.get('/api/psi/abstencoes', auth('psicologo'), async (req, res) => {
    const { de, ate } = periodo(req), p = [req.u.id, de, ate];
    const ant = [req.u.id, addDias(de, -dias(de, ate)), addDias(de, -1)];   // período anterior, de mesma duração
    const grupo = expr => q(`select ${expr} chave, ${F} ${BASE} group by 1 order by 1`, p);
    const [[resumo], [anterior], mes, dow, hora, modalidade, reincidentes, [pend]] = await Promise.all([
      q(`select ${F}, count(distinct pa.id) filter (where c.status='falta')::int pacientes ${BASE}`, p),
      q(`select ${F} ${BASE}`, ant),
      grupo("to_char(h.data,'YYYY-MM')"),
      grupo('extract(isodow from h.data)::int'),
      grupo('extract(hour from h.hora)::int'),
      grupo('c.modalidade'),
      q(`select pa.id paciente_id, pa.nome paciente, ${F} ${BASE} group by pa.id, pa.nome having count(*) filter (where c.status='falta')>=2 order by faltas desc, pa.nome limit 5`, p),
      // consultas já realizadas que ninguém marcou como presença/falta (distorcem a taxa)
      q(`select count(*)::int n from consultas c join horarios h on h.id=c.horario_id
         where c.psicologo_id=$1 and c.status='agendada' and (h.data + h.hora) <= (now() at time zone '${TZ}')`, [req.u.id]),
    ]);
    // preenche meses sem atendimento para o gráfico não "pular" meses
    const meses = new Map(mes.map(m => [m.chave, m])), por_mes = [];
    for (let d = new Date(de.slice(0, 7) + '-01T00:00:00Z'); d.toISOString().slice(0, 7) <= ate.slice(0, 7); d.setUTCMonth(d.getUTCMonth() + 1)) {
      const k = d.toISOString().slice(0, 7); por_mes.push(meses.get(k) || { chave: k, faltas: 0, total: 0 });
    }
    res.json({ de, ate, resumo, anterior, pendentes: pend.n, por_mes, por_dia_semana: dow, por_hora: hora, por_modalidade: modalidade, reincidentes });
  });

  /* ---------- Importação de agenda (texto ou planilha) ---------- */
  // Mesma rota para pré-visualizar (confirmar=false) e gravar (confirmar=true): o servidor sempre relê a origem.
  app.post('/api/psi/agenda/importar', auth('psicologo'), json, async (req, res) => {
    const { arquivo, confirmar, semanas } = req.body || {};
    let texto = String(req.body?.texto || ''), origem = 'texto';
    if (arquivo?.base64) {
      origem = 'planilha';
      if (String(arquivo.base64).length > 2.2e6) throw err(413, 'Arquivo muito grande (máx. 1,5 MB).');
      texto = await planilhaParaTexto(Buffer.from(arquivo.base64, 'base64'));
    }
    if (!texto.trim()) throw err(400, 'Cole o texto da agenda ou envie uma planilha.');
    const r = lerAgenda(texto, { semanas });
    if (r.erro) throw err(400, r.erro);

    const existentes = r.itens.length ? new Set((await q(`select to_char(data,'YYYY-MM-DD')||' '||to_char(hora,'HH24:MI') k from horarios where psicologo_id=$1 and data = any($2::date[])`,
      [req.u.id, [...new Set(r.itens.map(i => i.data))]])).map(x => x.k)) : new Set();
    const itens = r.itens.map(i => ({ ...i, situacao: existentes.has(i.data + ' ' + i.hora) ? 'existe' : 'novo' }));
    const novos = itens.filter(i => i.situacao === 'novo');
    const resumo = { lidas: r.lidas, novos: novos.length, ja_existiam: itens.length - novos.length, rejeitadas: r.erros.length };

    if (!confirmar) return res.json({ confirmado: false, resumo, itens, erros: r.erros });
    if (!novos.length) throw err(409, 'Nenhum horário novo para importar.');
    await tx(async c => {
      // ON CONFLICT protege contra importação simultânea; horários já reservados/existentes nunca são alterados
      await c.query(`insert into horarios(psicologo_id,data,hora,status)
        select $1, d, h, s from unnest($2::date[], $3::time[], $4::text[]) t(d,h,s) on conflict (psicologo_id,data,hora) do nothing`,
        [req.u.id, novos.map(i => i.data), novos.map(i => i.hora), novos.map(i => i.status)]);
      // auditoria sem o conteúdo original (a agenda importada pode conter dados de terceiros)
      await c.query('insert into agenda_importacoes(psicologo_id,origem,arquivo,linhas_lidas,importados,ja_existiam,rejeitados) values($1,$2,$3,$4,$5,$6,$7)',
        [req.u.id, origem, arquivo?.nome ? String(arquivo.nome).slice(0, 120) : null, resumo.lidas, resumo.novos, resumo.ja_existiam, resumo.rejeitadas]);
    });
    res.status(201).json({ confirmado: true, resumo });
  });

  app.get('/api/psi/agenda/importacoes', auth('psicologo'), async (req, res) => res.json(await q(
    `select origem, arquivo, linhas_lidas, importados, ja_existiam, rejeitados, to_char(criado_em at time zone '${TZ}','DD/MM/YYYY HH24:MI') quando
     from agenda_importacoes where psicologo_id=$1 order by id desc limit 5`, [req.u.id])));
};
