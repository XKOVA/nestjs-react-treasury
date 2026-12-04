import { spawnSync, spawn } from 'node:child_process';
import { randomUUID, randomBytes } from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';

const name = `xkova-starter-treasury-test-${randomUUID()}`;
const password = randomBytes(24).toString('hex');
const image =
  'postgres:17-alpine@sha256:18cfe3ef5e6815560c98237d6216d1e5119702fb0f3894c8785dd58b8bbe5d73';
function docker(args) {
  const result = spawnSync('docker', args, { encoding: 'utf8' });
  if (result.status !== 0)
    throw new Error(`Docker failed: ${result.stderr.trim()}`);
  return result.stdout.trim();
}
let started = false;
try {
  docker([
    'run',
    '--detach',
    '--rm',
    '--name',
    name,
    // This disposable real database needs process/replica persistence, not host power-loss storage.
    // Keep stock WAL/fsync settings; avoid shared Docker disk I/O with a bounded private data mount.
    '--tmpfs',
    '/var/lib/postgresql/data:rw,nosuid,noexec,size=256m',
    '--label',
    'xkova.starter=starter-treasury-test',
    '--publish',
    '127.0.0.1::5432',
    '--env',
    `POSTGRES_PASSWORD=${password}`,
    '--env',
    'POSTGRES_DB=starter_test',
    image,
  ]);
  started = true;
  const mounts = JSON.parse(
    docker(['inspect', '--format', '{{json .HostConfig.Tmpfs}}', name]),
  );
  if (mounts['/var/lib/postgresql/data'] !== 'rw,nosuid,noexec,size=256m')
    throw new Error('Owned test database lacks its bounded private data mount');
  const hostPort = JSON.parse(
    docker(['inspect', '--format', '{{json .NetworkSettings.Ports}}', name]),
  )['5432/tcp'][0].HostPort;
  let ready = false;
  for (let i = 0; i < 60; i++) {
    if (
      spawnSync('docker', ['exec', name, 'pg_isready', '-U', 'postgres'], {
        stdio: 'ignore',
      }).status === 0
    ) {
      ready = true;
      break;
    }
    await delay(500);
  }
  if (!ready)
    throw new Error(
      'Isolated PostgreSQL did not become ready within 30 seconds',
    );
  console.log(
    `Testing real PostgreSQL: ${docker(['exec', name, 'postgres', '--version'])}`,
  );
  const exit = await new Promise((resolve) => {
    const child = spawn(
      process.execPath,
      [
        'node_modules/vitest/vitest.mjs',
        'run',
        '--config',
        'vitest.db.config.ts',
        // Forward contributor test filters as argv, never through a shell.
        ...process.argv.slice(2),
      ],
      {
        stdio: 'inherit',
        env: {
          ...process.env,
          DATABASE_URL: `postgresql://postgres:${password}@127.0.0.1:${hostPort}/starter_test`,
        },
      },
    );
    child.on('exit', (code) => resolve(code ?? 1));
  });
  process.exitCode = exit;
} finally {
  // Only the exact uniquely named test container created by this invocation is stopped.
  if (started) docker(['stop', '--time', '3', name]);
}
