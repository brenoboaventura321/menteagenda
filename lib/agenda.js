// Leitura da agenda do psicólogo a partir de texto colado ou planilha (.xlsx/.csv).
// Só lê DATA, HORÁRIO e SITUAÇÃO. Qualquer outro texto da linha (ex.: nome de paciente) é ignorado.
const TZ = 'America/Fortaleza';
const MAX_ITENS = 500, MAX_LINHAS = 2000;
const pad = n => String(n).padStart(2, '0');
const sem = s => String(s).normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
const iso = t => t.toISOString().slice(0, 10);
const hojeISO = () => new Date().toLocaleDateString('en-CA', { timeZone: TZ });
const dataValida = (y, m, d) => { const t = new Date(Date.UTC(y, m - 1, d)); return t.getUTCFullYear() === y && t.getUTCMonth() === m - 1 && t.getUTCDate() === d; };
const DIAS = { dom: 0, seg: 1, ter: 2, qua: 3, qui: 4, sex: 5, sab: 6 };

const RE_ISO = /(\d{4})-(\d{2})-(\d{2})/;
const RE_BR = /(\d{1,2})\/(\d{1,2})\/(\d{4}|\d{2})(?!\d)/;
const RE_FAIXA = /(\d{1,2})(?::|h)(\d{2})?\s*(?:-|–|a|as|ate)\s*(\d{1,2})(?::|h)(\d{2})?/g;
const RE_HORA = /(?<![\d:])(\d{1,2})(?::|h)(\d{2})?(?!\d)/g;
const RE_DIA = /\b(dom(?:ingo)?|seg(?:unda)?|ter(?:ca)?|qua(?:rta)?|qui(?:nta)?|sex(?:ta)?|sab(?:ado)?)\b(?:-feira)?/;
const RE_BLOQ = /\b(bloquead[oa]s?|ocupad[oa]s?|indisponive[li]s?|folga)\b/;
const RE_CABECALHO = /^(data|dia|hora|horario|horarios|situacao|status)\b/;

const hm = (h, m) => `${pad(h)}:${pad(m)}`;

function lerLinha(bruta, hoje, semanas) {
  let s = sem(bruta).replace(/[;\t|]+/g, ' ').replace(/\s+/g, ' ').trim();
  if (!s) return { vazia: true };
  const status = RE_BLOQ.test(s) ? 'bloqueado' : 'livre';

  // data explícita
  let data = null, temData = false;
  let m = s.match(RE_ISO);
  if (m) { temData = true; if (dataValida(+m[1], +m[2], +m[3])) data = `${m[1]}-${m[2]}-${m[3]}`; s = s.replace(m[0], ' '); }
  else if ((m = s.match(RE_BR))) {
    temData = true; const y = m[3].length === 2 ? 2000 + +m[3] : +m[3];
    if (dataValida(y, +m[2], +m[1])) data = `${y}-${pad(m[2])}-${pad(m[1])}`; s = s.replace(m[0], ' ');
  }
  const dia = temData ? null : (s.match(RE_DIA) || [])[1];

  // horários: faixas (09:00-12:00 → de hora em hora) e horários avulsos
  const horas = [];
  let invalido = false;
  s = s.replace(RE_FAIXA, (_, h1, m1 = '0', h2, m2 = '0') => {
    const a = +h1 * 60 + +m1, b = +h2 * 60 + +m2;
    if (+h1 > 23 || +h2 > 24 || +m1 > 59 || +m2 > 59 || b <= a) { invalido = true; return ' '; }
    for (let t = a; t < b && horas.length < 48; t += 60) horas.push(hm(Math.floor(t / 60), t % 60));
    return ' ';
  });
  for (const x of s.matchAll(RE_HORA)) {
    if (+x[1] > 23 || +(x[2] || 0) > 59) { invalido = true; continue; }
    horas.push(hm(+x[1], +(x[2] || 0)));
  }

  if (!temData && !dia && !horas.length) return RE_CABECALHO.test(s) ? { cabecalho: true } : { erro: 'Não encontrei data, dia da semana nem horário.' };
  if (invalido) return { erro: 'Horário inválido (use HH:MM, de 00:00 a 23:59).' };
  if (temData && !data) return { erro: 'Data inválida (use DD/MM/AAAA ou AAAA-MM-DD).' };
  if (!horas.length) return { erro: 'Linha sem horário.' };

  const datas = [];
  if (data) {
    if (data < hoje) return { erro: 'Data no passado.' };
    datas.push(data);
  } else if (dia) {
    const alvo = DIAS[dia.slice(0, 3)], ini = new Date(hoje + 'T00:00:00Z');
    for (let i = 0; i < semanas * 7; i++) { const t = new Date(ini.getTime() + i * 864e5); if (t.getUTCDay() === alvo) datas.push(iso(t)); }
  } else return { erro: 'Informe a data (DD/MM/AAAA) ou o dia da semana (ex.: seg).' };

  return { itens: datas.flatMap(d => [...new Set(horas)].map(h => ({ data: d, hora: h, status }))) };
}

// texto → { itens, erros, linhas }
function lerAgenda(texto, { semanas = 4 } = {}) {
  semanas = Math.min(12, Math.max(1, parseInt(semanas, 10) || 4));
  const hoje = hojeISO(), linhas = String(texto || '').replace(/^\uFEFF/, '').split(/\r?\n/);
  if (linhas.length > MAX_LINHAS) return { erro: `Limite de ${MAX_LINHAS} linhas por importação.` };
  const mapa = new Map(), erros = [];
  let lidas = 0;
  linhas.forEach((l, i) => {
    const r = lerLinha(l, hoje, semanas);
    if (r.vazia || r.cabecalho) return;
    lidas++;
    if (r.erro) return erros.push({ linha: i + 1, texto: String(l).slice(0, 80), motivo: r.erro });
    for (const it of r.itens) { const k = it.data + ' ' + it.hora; if (!mapa.has(k)) mapa.set(k, it); }
  });
  const itens = [...mapa.values()].sort((a, b) => (a.data + a.hora).localeCompare(b.data + b.hora));
  if (itens.length > MAX_ITENS) return { erro: `Essa importação geraria ${itens.length} horários (máximo ${MAX_ITENS}). Divida em partes.` };
  return { itens, erros, lidas };
}

// planilha .xlsx (Buffer) → texto (uma linha por linha da planilha)
async function planilhaParaTexto(buf) {
  if (!buf || buf.length < 4 || buf[0] !== 0x50 || buf[1] !== 0x4b) throw Object.assign(new Error('Arquivo não parece ser uma planilha .xlsx.'), { status: 400 });
  const { readSheet } = require('read-excel-file/node');
  let rows;
  try { rows = await readSheet(buf); } catch { throw Object.assign(new Error('Não consegui ler a planilha. Salve como .xlsx ou .csv e tente de novo.'), { status: 400 }); }
  const cel = v => {
    if (v == null) return '';
    if (v instanceof Date) {            // datas do Excel chegam em UTC; horário puro vem com ano 1899
      const t = new Date(Math.round(v.getTime() / 60000) * 60000), h = hm(t.getUTCHours(), t.getUTCMinutes());
      return t.getUTCFullYear() < 1950 ? h : (h === '00:00' ? iso(t) : iso(t) + ' ' + h);
    }
    if (typeof v === 'number' && v > 0 && v < 1) { const mi = Math.round(v * 1440); return hm(Math.floor(mi / 60) % 24, mi % 60); }
    return String(v);
  };
  return rows.slice(0, MAX_LINHAS + 1).map(r => r.map(cel).join(' ; ')).join('\n');
}

module.exports = { lerAgenda, planilhaParaTexto, hojeISO, TZ };
