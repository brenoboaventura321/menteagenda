insert into usuarios (papel, nome, email) values
 ('psicologo','Dra. Amanda Silva','amanda@menteagenda.demo'),
 ('psicologo','Dr. Lucas Andrade','lucas@menteagenda.demo'),
 ('psicologo','Dra. Helena Rocha','helena@menteagenda.demo'),
 ('recepcionista','Carla Mendes','recepcao@menteagenda.demo'),
 ('paciente','Mariana Costa','mariana@menteagenda.demo'),
 ('paciente','João Pereira','joao@menteagenda.demo');

insert into psicologos (usuario_id, especialidade, crp, valor, nota)
select u.id, v.esp, v.crp, v.valor, v.nota from usuarios u
join (values
  ('amanda@menteagenda.demo','Terapia Cognitivo-Comportamental','CRP 11/12345',150,4.9),
  ('lucas@menteagenda.demo','Ansiedade e Depressão','CRP 11/23456',180,4.8),
  ('helena@menteagenda.demo','Psicologia de Casal e Família','CRP 11/34567',170,5.0)
) v(email, esp, crp, valor, nota) on v.email = u.email;

-- horários dos próximos 7 dias (somente dias úteis)
insert into horarios (psicologo_id, data, hora)
select u.id, current_date + d, t.h::time
from usuarios u
cross join generate_series(1,7) d
cross join (values ('09:00'),('10:00'),('14:00'),('15:00'),('16:00')) t(h)
where u.papel = 'psicologo' and extract(isodow from current_date + d) < 6;

-- consulta futura da Mariana com a Dra. Amanda
with s as (
  update horarios set status = 'reservado'
  where id = (select id from horarios where psicologo_id = (select id from usuarios where email='amanda@menteagenda.demo') order by data, hora limit 1)
  returning id, psicologo_id)
insert into consultas (paciente_id, psicologo_id, horario_id, modalidade)
select (select id from usuarios where email='mariana@menteagenda.demo'), psicologo_id, id, 'online' from s;

-- histórico para o relatório de absenteísmo
with h as (
  insert into horarios (psicologo_id, data, hora, status)
  select id, current_date - 2, '10:00', 'reservado' from usuarios where email='lucas@menteagenda.demo' returning id, psicologo_id)
insert into consultas (paciente_id, psicologo_id, horario_id, modalidade, status)
select (select id from usuarios where email='joao@menteagenda.demo'), psicologo_id, id, 'presencial', 'falta' from h;

with h as (
  insert into horarios (psicologo_id, data, hora, status)
  select id, current_date - 1, '14:00', 'reservado' from usuarios where email='helena@menteagenda.demo' returning id, psicologo_id)
insert into consultas (paciente_id, psicologo_id, horario_id, modalidade, status)
select (select id from usuarios where email='mariana@menteagenda.demo'), psicologo_id, id, 'online', 'confirmada' from h;

-- fotos dos profissionais
update psicologos p set foto = v.foto from usuarios u,
 (values ('amanda@menteagenda.demo','https://images.unsplash.com/photo-1559839734-2b71ea197ec2?auto=format&fit=crop&w=240&q=80'),
         ('lucas@menteagenda.demo','https://images.unsplash.com/photo-1612349317150-e413f6a5b16d?auto=format&fit=crop&w=240&q=80'),
         ('helena@menteagenda.demo','https://images.unsplash.com/photo-1594824476967-48c8b964273f?auto=format&fit=crop&w=240&q=80')) v(email, foto)
where u.id = p.usuario_id and u.email = v.email;
