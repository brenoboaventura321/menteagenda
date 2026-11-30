# MenteAgenda — MVP

Agendamento online para clínicas de psicologia. Node.js + Express + PostgreSQL (Neon). Front-end em HTML/Tailwind/JS puro, servido pelo próprio Express.

## Perfis e acessos
| Perfil | O que acessa |
|---|---|
| Paciente | Agendar (profissional → horário → confirmar), minhas consultas, remarcar, cancelar, sala online |
| Psicólogo(a) | Agenda própria, publicar/bloquear horários, **importar agenda (texto ou planilha)**, registrar presença/falta, **relatório de faltas por paciente**, **dashboard de abstenções**, prontuário (só das suas consultas) |
| Recepção | Todas as consultas, encaixe, presença/falta, notificações, taxa de absenteísmo |

As permissões são validadas **no servidor** (`auth(...)` em `server.js`), não só escondendo botões.

## Login padrão para teste (senha de todos: `demo1234`)
| Perfil | E-mail |
|---|---|
| Paciente | mariana@menteagenda.demo |
| Psicólogo(a) | amanda@menteagenda.demo |
| Recepção | recepcao@menteagenda.demo |

## Rodando local
1. Crie um projeto em neon.tech e copie a *connection string* (Connect).
2. `cp .env.example .env` e cole em `DATABASE_URL`.
3. `npm install`
4. `npm run db:init` (cria tabelas + contas de teste; **apaga** dados existentes — rode de novo ao atualizar o projeto)
5. `npm start` → http://localhost:3000

## Atualizando um banco que já está em uso
`npm run db:init` apaga os dados. Para receber só as novidades (relatório de faltas e importação de agenda) **sem apagar nada**:
`psql "$DATABASE_URL" -f db/migrations/001_relatorio_faltas_agenda.sql` (pode rodar mais de uma vez) e depois `npm install` (nova dependência: `read-excel-file`).
Detalhes em [`docs/MODELAGEM_FALTAS_AGENDA.md`](docs/MODELAGEM_FALTAS_AGENDA.md).

## Deploy no Render
Web Service → Build: `npm install` · Start: `npm start` · Variáveis: `DATABASE_URL`, `SALA_SECRET`, `CODIGO_CLINICA`, `DEMO_LOGIN=on`.

## Limitações do MVP (próximos passos)
- Cadastro: paciente se cadastra livremente; psicólogo e recepção precisam do **código da clínica** (`CODIGO_CLINICA`, padrão `menteagenda-equipe`) para proteger os dados dos pacientes. Psicólogo novo informa CRP, especialidade e valor.
- Login com e-mail e senha (hash scrypt) e cadastro público só para pacientes. Contas de teste (senha `demo1234`): amanda@, lucas@, helena@ (psicólogos), recepcao@ e mariana@ (paciente), todos `@menteagenda.demo`. Em produção: `DEMO_LOGIN=off` (esconde a lista de contas de teste), troque/remova as contas de teste e adicione recuperação de senha ou login Google.
- E-mail/SMS são **simulados** (registrados na tabela `notificacoes`). Integrações reais: Resend/Twilio, Google Calendar API.
- Prontuário é dado sensível de saúde (LGPD): em produção, criptografar o texto e registrar acessos.
- Chatbot MenteIA do protótipo não foi portado.
"# menteagenda" 
