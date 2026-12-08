# Servidor 1.114.1 / OB50

Backend em Node.js (live, login, main, gateway TCP, chat), servidor de partida em Go (UDP) e
servicos auxiliares. Nenhuma credencial, dominio ou dado do autor original esta incluido aqui.

## Estrutura

1. `src/` - servidores HTTP (live/login/main), gateway TCP, chat, handlers por endpoint.
2. `protocol/` - definicoes protobuf, mapa de endpoints e comandos.
3. `match-server/` - servidor de partida em Go (UDP), CS e Battle Royale.
4. `auth/` - servico de auth (Discord OAuth) e painel de chaves em Python.
5. `config/` - itens, loja, badges e demais tabelas de configuracao.
6. `docs/` - especificacoes de HTTP, TCP e UDP.
7. `migrations/` - schema do Postgres.
8. `scripts/` - utilitarios de admin e testes.

## Requisitos

1. Node.js 22.13 ou superior (usa `node:sqlite` nativo).
2. Redis (o matchmaker depende dele).
3. Postgres e Mongo apenas se for usar o stack completo do `docker-compose`.
4. Servidor de partida em Go compilado a partir de `match-server/`.

## Configuracao

1. Copie `.env.example` para `.env`.
2. Preencha os hosts publicos e os segredos com os seus.
3. `GAME_VERSION` deve bater com a versao do cliente.

## Portas

1. HTTP: live, login e main (19134, 19132, 19133 no exemplo).
2. Lobby/notificacao TCP: `TCP_PORT`.
3. Partida: UDP `GAME_SERVER_PORT` (10100).
4. Chat: `CHAT_PORT` (10200).

Os hosts e portas entregues ao cliente saem do proprio servidor nas respostas de login.
