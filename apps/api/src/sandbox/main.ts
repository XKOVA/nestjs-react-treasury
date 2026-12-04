import { readFile } from 'node:fs/promises';
import { z } from 'zod';
import { loadWorkforceSettings } from './config.js';
import { createWorkforceApp } from './app.js';

/** Explicit loopback HTTPS sandbox entry; the separate preview listener is never stopped or reused. */
async function start() {
  const host = z
    .object({
      APP_MODE: z.literal('sandbox'),
      APP_ORIGIN: z.url(),
      PORT: z.coerce.number().int().min(1024).max(65535),
      TLS_KEY_FILE: z.string().min(1),
      TLS_CERT_FILE: z.string().min(1),
    })
    .parse(process.env);
  const url = new URL(host.APP_ORIGIN);
  if (
    url.protocol !== 'https:' ||
    url.origin !== host.APP_ORIGIN ||
    Number(url.port || 443) !== host.PORT
  )
    throw new Error('The HTTPS origin/listener must match exactly');
  const settings = await loadWorkforceSettings(
    process.env,
    host.APP_ORIGIN,
    'treasury',
  );
  const app = await createWorkforceApp(settings, {
    key: await readFile(host.TLS_KEY_FILE),
    cert: await readFile(host.TLS_CERT_FILE),
  });
  try {
    await app.listen(host.PORT, '127.0.0.1');
    process.stdout.write(
      `Treasury sandbox workforce application: ${host.APP_ORIGIN}. Real provider/signing/outcome qualification remains separate.\n`,
    );
  } catch {
    await app.close();
    throw new Error('The sandbox listener is unavailable');
  }
}
start().catch(() => {
  process.stderr.write(
    'Sandbox workforce startup failed. Check the explicit private settings, migrated database and unused HTTPS listener. No preview fallback was started.\n',
  );
  process.exitCode = 1;
});
