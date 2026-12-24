// Vercel serverless entrypoint. The Express app is built to dist-server/
// by `npm run build` (see vercel.json) and reused across warm invocations.
import { createApp } from '../dist-server/app.js';
import { createStoreFromEnv } from '../dist-server/store.js';

let appPromise;

export default async function handler(req, res) {
  appPromise ??= createApp(createStoreFromEnv());
  const app = await appPromise;
  return app(req, res);
}
