import { createApp } from './app.js';
import { createStoreFromEnv } from './store.js';

const port = Number(process.env.PORT ?? 4000);
const store = createStoreFromEnv();
const app = await createApp(store);

app.listen(port, () => {
  const backend = process.env.DATABASE_URL ? 'PostgreSQL' : 'local file store (data/db.json)';
  console.log(`Ajaia Docs API listening on http://localhost:${port} · storage: ${backend}`);
});
