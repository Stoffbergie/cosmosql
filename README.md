<p align="center">
  <img src="apps/docs/src/app/icon.svg" width="72" height="72" alt="" />
</p>

<h1 align="center">cosmosql</h1>

<p align="center">
  <strong>Query Azure Cosmos DB with a type-safe, zero-dependency client.</strong>
</p>

<p align="center">
  <a href="https://www.npmjs.com/package/cosmosql"><img src="https://img.shields.io/npm/v/cosmosql?color=171717&label=npm" alt="npm version" /></a>
  <a href="LICENSE"><img src="https://img.shields.io/badge/license-MIT-171717" alt="MIT license" /></a>
</p>

<p align="center">
  <a href="#get-started">Get started</a> ·
  <a href="https://cosmosql.dev">Documentation</a> ·
  <a href="packages/cosmosql/README.md">Package README</a> ·
  <a href="packages/cosmosql/CHANGELOG.md">Changelog</a>
</p>

---

## Get started

```sh
npm install cosmosql
```

Describe a container once and every query is typed from it. A point read doesn't compile without the partition key, and a query across partitions needs an explicit opt-in.

```typescript
import { createClient, container, field } from "cosmosql";

const users = container("users", {
  id: field.string(),
  email: field.string(),
  name: field.string(),
}).partitionKey("email");

const db = await createClient({
  connectionString: process.env.COSMOS_CONNECTION_STRING!,
  database: "myapp",
}).withContainers({ users });

const user = await db.users.findUnique({
  where: { id: "user_123", email: "ada@example.com" },
});
```

The [documentation](https://cosmosql.dev) covers queries, writes, aggregations, migrations and the full API.

## Develop

<details>
<summary><strong>Repository layout and scripts</strong></summary>

| Path                | Contents                                                              |
| ------------------- | --------------------------------------------------------------------- |
| `packages/cosmosql` | The library published to npm as `cosmosql`                            |
| `apps/docs`         | [cosmosql.dev](https://cosmosql.dev), built with Next.js and Fumadocs |

Requires [Bun](https://bun.sh) 1.2 or newer. Running the Vitest tests also requires Node.js 22.12 or newer.

```sh
bun install          # install every workspace
bun run dev          # docs site on http://localhost:3000
bun run test         # library unit tests
bun run type-check   # type-check every workspace
bun run build        # build every workspace
bun run lint         # Biome across the repo
```

Run a script in one workspace with `bun run --filter <name> <script>`, for example `bun run --filter cosmosql test:integration`.

Integration tests use a configured Cosmos DB instance and can create, update, and delete data. The Azure authentication suite uses `COSMOSDB_CONNECTION_STRING` and is skipped when it is unset.

Publishing a GitHub release publishes `packages/cosmosql` to npm with provenance.

</details>

---

<p align="center">
  <a href="https://cosmosql.dev">cosmosql.dev</a> ·
  <a href="https://www.npmjs.com/package/cosmosql">npm</a> ·
  <a href="LICENSE">MIT licensed</a>
</p>
