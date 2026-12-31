// Minimal Kysely dialect that sends compiled SQLite queries to the DB worker via DbClient.
import {
  CompiledQuery,
  SqliteAdapter,
  SqliteIntrospector,
  SqliteQueryCompiler,
  type DatabaseConnection,
  type DatabaseIntrospector,
  type Dialect,
  type DialectAdapter,
  type Driver,
  type Kysely,
  type QueryCompiler,
  type QueryResult,
} from "kysely";
import type { DbClient } from "./client";

export type QueryClient = Pick<DbClient, "query">;

/** A promise-queue mutex: callers get the lock strictly in request order. */
class Mutex {
  private tail: Promise<void> = Promise.resolve();

  lock(): Promise<() => void> {
    let release!: () => void;
    const released = new Promise<void>((resolve) => {
      release = resolve;
    });
    const acquired = this.tail.then(() => release);
    this.tail = this.tail.then(() => released);
    return acquired;
  }
}

class WorkerSqliteConnection implements DatabaseConnection {
  constructor(private readonly client: QueryClient) {}

  async executeQuery<R>(compiledQuery: CompiledQuery): Promise<QueryResult<R>> {
    const out = await this.client.query(compiledQuery.sql, compiledQuery.parameters);
    return {
      rows: out.rows as R[],
      numAffectedRows: BigInt(out.changes),
      insertId: BigInt(out.lastInsertRowid),
    };
  }

  streamQuery<R>(): AsyncIterableIterator<QueryResult<R>> {
    throw new Error("streamQuery not supported");
  }
}

/** One logical connection, held exclusively from acquireConnection to releaseConnection. */
class WorkerSqliteDriver implements Driver {
  private readonly mutex = new Mutex();
  private readonly connection: WorkerSqliteConnection;
  private release: (() => void) | null = null;

  constructor(client: QueryClient) {
    this.connection = new WorkerSqliteConnection(client);
  }

  async init(): Promise<void> {}

  async acquireConnection(): Promise<DatabaseConnection> {
    this.release = await this.mutex.lock();
    return this.connection;
  }

  async beginTransaction(connection: DatabaseConnection): Promise<void> {
    await connection.executeQuery(CompiledQuery.raw("BEGIN"));
  }

  async commitTransaction(connection: DatabaseConnection): Promise<void> {
    await connection.executeQuery(CompiledQuery.raw("COMMIT"));
  }

  async rollbackTransaction(connection: DatabaseConnection): Promise<void> {
    await connection.executeQuery(CompiledQuery.raw("ROLLBACK"));
  }

  async releaseConnection(): Promise<void> {
    const release = this.release;
    this.release = null;
    release?.();
  }

  async destroy(): Promise<void> {}
}

export class WorkerSqliteDialect implements Dialect {
  constructor(private readonly client: QueryClient) {}

  createDriver(): Driver {
    return new WorkerSqliteDriver(this.client);
  }

  createQueryCompiler(): QueryCompiler {
    return new SqliteQueryCompiler();
  }

  createAdapter(): DialectAdapter {
    return new SqliteAdapter();
  }

  createIntrospector(db: Kysely<unknown>): DatabaseIntrospector {
    return new SqliteIntrospector(db);
  }
}
