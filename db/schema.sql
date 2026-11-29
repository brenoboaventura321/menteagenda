-- ATENÇÃO: recria todas as tabelas (apaga os dados existentes)
drop table if exists notificacoes, prontuarios, consultas, horarios, psicologos, sessoes, usuarios cascade;

create table usuarios (
  id serial primary key,
  papel text not null check (papel in ('paciente','psicologo','recepcionista')),
  nome text not null,
  email text not null unique,
  senha_hash text
);
create table psicologos (
  usuario_id int primary key references usuarios on delete cascade,
  especialidade text not null,
  crp text not null,
  valor numeric(8,2) not null,
  nota numeric(2,1) default 5,
  foto text
);
create table sessoes (
  token text primary key,
  usuario_id int not null references usuarios on delete cascade,
  criado_em timestamptz default now()
);
create table horarios (
  id serial primary key,
  psicologo_id int not null references usuarios on delete cascade,
  data date not null,
  hora time not null,
  status text not null default 'livre' check (status in ('livre','bloqueado','reservado')),
  unique (psicologo_id, data, hora)
);
create table consultas (
  id serial primary key,
  paciente_id int not null references usuarios,
  psicologo_id int not null references usuarios,
  horario_id int not null references horarios,
  modalidade text not null check (modalidade in ('online','presencial')),
  status text not null default 'agendada' check (status in ('agendada','confirmada','falta','cancelada')),
  criado_em timestamptz default now()
);
-- impede duas consultas ativas no mesmo horário
create unique index consulta_horario_ativo on consultas (horario_id) where status <> 'cancelada';
create table prontuarios (
  consulta_id int primary key references consultas on delete cascade,
  texto text not null,
  atualizado_em timestamptz default now()
);
create table notificacoes (
  id serial primary key,
  consulta_id int references consultas on delete cascade,
  canal text not null,
  mensagem text not null,
  criado_em timestamptz default now()
);
