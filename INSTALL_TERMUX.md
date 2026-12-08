# Termux installation

This build replaces `better-sqlite3` with Node.js built-in `node:sqlite`.
Use Node.js 22.13 or newer (your Node.js 26.3.1 is suitable).

```bash
pkg update
pkg install nodejs-lts python make clang pkg-config redis -y
cd ~/ffsigma
npm install
```

Keep your existing `data/accounts.db` and its SQLite `-wal` / `-shm` files.
Do not delete or replace them while the server is running. Back up the whole
SQLite database set before the first launch.

If Redis is used by the bus/matchmaking services, start it in another Termux
session:

```bash
redis-server --daemonize yes
redis-cli ping
```

The expected Redis response is `PONG`. Then start the project with:

```bash
npm start
```
