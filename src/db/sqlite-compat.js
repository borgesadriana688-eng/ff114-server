'use strict';

// Compatibility layer for the subset of better-sqlite3 used by this project.
// Uses Node.js' built-in SQLite engine; no native npm addon is required.
// Requires Node.js >=22.13 (the project runtime is Node.js 26 on Termux).

const { DatabaseSync } = require('node:sqlite');

class SQLiteDatabase {
  constructor(filename, options = {}) {
    const nativeOptions = {};
    if (options.readonly === true) nativeOptions.readOnly = true;
    this._db = new DatabaseSync(filename, nativeOptions);
    this._transactionDepth = 0;
    this._savepointId = 0;
  }

  prepare(sql) {
    const statement = this._db.prepare(sql);
    // better-sqlite3 tolerates extra keys in a named-parameter object; Node's
    // built-in driver is strict unless this compatibility option is enabled.
    if (typeof statement.setAllowUnknownNamedParameters === 'function') {
      statement.setAllowUnknownNamedParameters(true);
    }
    return statement;
  }

  exec(sql) {
    return this._db.exec(sql);
  }

  pragma(source) {
    // The project's pragma calls are fixed internal statements, not user input.
    return this._db.exec(`PRAGMA ${source}`);
  }

  close() {
    return this._db.close();
  }

  transaction(callback) {
    if (typeof callback !== 'function') {
      throw new TypeError('SQLite transaction callback must be a function');
    }

    const execute = (mode, receiver, args) => {
      const nested = this._transactionDepth > 0;
      const savepoint = `compat_sp_${++this._savepointId}`;

      if (nested) this._db.exec(`SAVEPOINT ${savepoint}`);
      else this._db.exec(`BEGIN ${mode}`);

      this._transactionDepth += 1;
      try {
        const result = callback.apply(receiver, args);
        if (result && typeof result.then === 'function') {
          throw new TypeError('SQLite transaction callbacks must be synchronous');
        }
        this._transactionDepth -= 1;
        if (nested) this._db.exec(`RELEASE SAVEPOINT ${savepoint}`);
        else this._db.exec('COMMIT');
        return result;
      } catch (error) {
        this._transactionDepth -= 1;
        try {
          if (nested) {
            this._db.exec(`ROLLBACK TO SAVEPOINT ${savepoint}`);
            this._db.exec(`RELEASE SAVEPOINT ${savepoint}`);
          } else {
            this._db.exec('ROLLBACK');
          }
        } catch (_) {
          // Preserve the original operation error.
        }
        throw error;
      }
    };

    const wrapped = (...args) => execute('DEFERRED', this, args);
    wrapped.deferred = (...args) => execute('DEFERRED', this, args);
    wrapped.immediate = (...args) => execute('IMMEDIATE', this, args);
    wrapped.exclusive = (...args) => execute('EXCLUSIVE', this, args);
    return wrapped;
  }
}

module.exports = SQLiteDatabase;
