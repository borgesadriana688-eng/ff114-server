# Cópia atualizada do PrjBeast

Esta cópia contém as alterações do servidor próprio que foram validadas:

- rota `/api/profile/:uid`, com `GARENA` e `nickname_color: "blue"` para o UID `1000000`;
- API local de teste de Training em `/api/training/session`, com ciclo `waiting` → `active` → `finished` e atualização limitada de estado;
- manifesto e entrega de arquivos próprios em `/api/resources/*`;
- handlers de estado da Collection para `GetManualCollectInfo`, `GetManualAllWeaponRewardStates` e `GetManualAllMapRewardStates`;
- sala personalizada e seus testes já presentes no projeto;
- letreiro de lobby com “Bem-vindo ao Project Server desenvolvido por Lucas!”;
- launcher com o processo de matchmaker incluído no `npm start`;
- scripts `match-server-build` e `match-server` para compilar e iniciar o servidor UDP de partida no Termux.

A conta local, o banco SQLite, o `dump.rdb`, o `.env` real, logs, tokens e cópias de backup não são distribuídos neste ZIP. Ao extrair a cópia, o banco será criado pelo próprio servidor; se o operador já possui um banco no Termux, deve fazer backup antes de substituir somente os arquivos de código.

O manifesto de recursos começa vazio. Só devem ser adicionados arquivos criados pelo operador ou cuja distribuição esteja autorizada. Não são incluídos nem devem ser copiados APKs, XAPKs, OBBs ou assets proprietários do Free Fire.

## Instalação no Termux

Depois de baixar o ZIP, extraia-o para uma pasta temporária e copie os arquivos de código para uma instalação existente, preservando `data/` e `.env` locais:

```sh
cd ~
mkdir -p prjbeast-update
unzip -o ~/storage/downloads/PrjBeast_atualizado.zip -d ~/prjbeast-update
cd ~/PrjBeast
cp -r ~/prjbeast-update/src .
cp -r ~/prjbeast-update/resources .
cp ~/prjbeast-update/UPDATE_NOTES.md .
node --check src/routes/index.js
node --check src/server.js
```

Se a instalação ainda não tiver dependências, use `npm install` dentro de `~/PrjBeast`. Não substitua o banco local sem criar um backup.

## Inicialização da stack completa

O Redis precisa estar ativo antes do Node e do matchmaker. Em um terminal:

```sh
redis-server --daemonize yes
redis-cli ping
```

A resposta esperada é `PONG`. Em outro terminal, dentro de `~/PrjBeast`, inicie os serviços Node e o matchmaker:

```sh
cd ~/PrjBeast
export REDIS_URL=redis://127.0.0.1:6379
npm start
```

O `npm start` inicia `live`, `login`, `main`, `tcp` e `matchmaker`. Em um terceiro terminal, inicie o servidor UDP de partida:

```sh
cd ~/PrjBeast
npm run match-server
```

Se precisar recompilar o binário para a arquitetura do aparelho, pare o servidor UDP e execute:

```sh
cd ~/PrjBeast
npm run match-server-build
npm run match-server
```

O servidor Go escuta a porta UDP `10100`. O binário incluído é específico da arquitetura em que foi compilado; no Termux ARM, prefira `npm run match-server-build` para gerar um binário local.

## Teste do Training próprio

Com o servidor HTTP principal ligado, crie uma sessão:

```sh
curl -X POST http://127.0.0.1:3002/api/training/session \\
  -H 'Content-Type: application/json' \\
  -d '{"uid":1000000,"map_id":1}'; echo
```

Use o `id` retornado para iniciar a sessão, atualizar um estado de teste e finalizá-la:

```sh
curl -X POST http://127.0.0.1:3002/api/training/session/ID/start; echo
curl -X POST http://127.0.0.1:3002/api/training/session/ID/state \\
  -H 'Content-Type: application/json' \\
  -d '{"hp":87,"ammo":30,"score":1,"position":{"x":10,"y":0,"z":-4}}'; echo
curl -X POST http://127.0.0.1:3002/api/training/session/ID/finish; echo
```

Substitua `ID` pelo número retornado. O teste automatizado equivalente é `npm run training-smoke`.

Essas rotas são para ferramentas próprias de teste e não são uma integração jogável com o cliente oficial do Free Fire.

## Store catalog expansion (Free Fire 1.114.1)
- Expanded `config/commerce114.json` store inventory to include every configured catalog item with a known supported store family: PRIME bundles, fashion pieces, weapon skins, emotes and collection cosmetics/banners.
- Added five LoginDesc store shelves: Featured Events, PRIME Store, Fashion, Weapons, and Collection.
- `GetStore` now emits stable category metadata and rarity/recommendation fields for the expanded catalog; `Purchase` continues to validate the configured item price and one-time purchase limit before granting the item.
- The source catalog currently contains 288 configured item definitions; 287 are store-eligible (the remaining entry is the gacha token). This does not claim to include every asset embedded in the full game OBB.
