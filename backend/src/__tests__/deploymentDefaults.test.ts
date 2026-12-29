/**
 * What the shipped deployment files offer and promise, checked against what
 * CozyVTT actually supports.
 *
 * One address. The page, the API and the live connection are served from the
 * same address. The example env files used to offer VITE_API_URL and
 * VITE_SOCKET_URL for a backend on another address, and a self-hoster who
 * followed them got a page that signed in and then showed every map, token,
 * avatar, sound and document blank: the page's security policy, the
 * backend's resource policy and the canvas's anonymous image loads each
 * refuse a picture from another address. The offer is gone, and so are the
 * image build arguments that carried the two settings into the bundle and
 * into the page's security policy: a value left in an older .env no longer
 * reaches the image.
 *
 * The development stack. It is for a developer's own computer: its ports are
 * published on 127.0.0.1 only, where the guide said they were (Docker binds a
 * port with no address to every interface, past the firewall), and it runs
 * in development mode whatever NODE_ENV the copied .env.example sets.
 *
 * The images. nginx:alpine named whatever nginx was newest on the day of the
 * pull, so two installs of one CozyVTT version could run different nginx
 * releases under the same configuration. Both nginx images are pinned to one
 * stable line, the same in each. `npm ci --only=production` is a deprecated
 * spelling of `--omit=dev`.
 *
 * The bundled nginx. It sent everything as it was: every JSON answer the
 * backend gives (map tokens, walls, lights, fog, the roster) went out
 * uncompressed, which a phone on mobile data feels most. It now compresses
 * text on the way out, and leaves its version out of its answers.
 *
 * Hardening. Every container runs with no-new-privileges, so nothing in it
 * can gain privileges through a setuid program; the start scripts that drop
 * from root to an unprivileged user (the backend's, Postgres's, nginx's) do
 * not need any. Each also drops every Linux capability and adds back only
 * what its start script needs while it runs as root: changing owners,
 * switching user, a port below 1024 for the two nginx, and reading a folder
 * or file another account keeps private (the backups folder, Postgres's data,
 * a TLS key copied in by the guide's steps). Without the rest, root in a
 * container cannot write another account's files, so the maintenance
 * commands the guides give run as the backend's own user. The frontend
 * container, which only serves files, runs on a read-only filesystem with
 * memory-backed folders for nginx's own scratch files. So does the proxy,
 * whose settings the entrypoint renders into memory as it starts; its
 * request and response files, which a 50 MB upload fills, are on a volume,
 * outside its 64 MB memory limit. The backend's filesystem is read-only as
 * well, apart from its three data folders and /tmp, a volume of its own for
 * the dump a backup writes and the archive a restore unpacks; its start
 * script removes what a stopped one left there, and calls Prisma directly,
 * since npx writes to the home folder. The README says what runs as root,
 * and no more.
 */

import { spawnSync } from 'child_process';
import fs from 'fs';
import path from 'path';
import { prisma } from './helpers/db';

const root = path.resolve(__dirname, '../../..');
const read = (rel: string) => fs.readFileSync(path.join(root, rel), 'utf8').replace(/\r\n/g, '\n');

/** The settings an env file offers, set or commented out as an example. */
const offered = (rel: string) =>
  read(rel)
    .split('\n')
    .map((line) => /^#?\s*([A-Z][A-Z0-9_]*)=/.exec(line)?.[1])
    .filter((key): key is string => key !== undefined);

describe('one address for the page and the backend', () => {
  it.each(['.env.example'])('%s does not offer a backend on another address', (file) => {
    expect(offered(file).filter((key) => key === 'VITE_API_URL' || key === 'VITE_SOCKET_URL')).toEqual([]);
  });

  it('is not described as an option in the development guide', () => {
    expect(read('docs/DEVELOPMENT.md')).not.toMatch(/\|\s*`VITE_(API|SOCKET)_URL`\s*\|/);
  });

  it('is not passed to the production frontend build by docker-compose.yml', () => {
    expect(service('docker-compose.yml', 'frontend')).not.toMatch(/VITE_/);
  });

  it('is not taken as a build argument by the production frontend image', () => {
    expect(read('frontend/Dockerfile.prod')).not.toMatch(/^\s*ARG\s+VITE_/m);
  });

  it("leaves the page's security headers as the file writes them", () => {
    expect(read('frontend/security-headers.conf')).not.toContain('${');
    const dockerfile = read('frontend/Dockerfile.prod');
    expect(dockerfile).toMatch(/^COPY security-headers\.conf \/etc\/nginx\/security-headers\.conf$/m);
    expect(dockerfile).not.toContain('envsubst');
  });
});

/** One service's block of a compose file, from its name to the next service. */
function service(file: string, name: string): string {
  const text = read(file);
  const start = text.indexOf(`\n  ${name}:\n`);
  if (start === -1) throw new Error(`${file} has no ${name} service`);
  const rest = text.slice(start + 1);
  const end = rest.slice(1).search(/\n {2}[a-z]|\n[a-z]/);
  return end === -1 ? rest : rest.slice(0, end + 1);
}

/** The host side of each port a service publishes. */
function published(block: string): string[] {
  const ports = /\n {4}ports:\n((?: {6}- .*\n)+)/.exec(block);
  return ports ? [...ports[1].matchAll(/- "([^"]+)"/g)].map((m) => m[1]) : [];
}

describe('the development stack', () => {
  it.each(['database', 'backend', 'frontend'])('publishes the %s on this computer only', (name) => {
    const ports = published(service('docker-compose.dev.yml', name));
    expect(ports.length).toBeGreaterThan(0);
    expect(ports.filter((p) => !p.startsWith('127.0.0.1:'))).toEqual([]);
  });

  it('runs the backend in development mode, whatever .env says', () => {
    expect(service('docker-compose.dev.yml', 'backend')).toMatch(/\n {6}NODE_ENV: development\n/);
  });

  it('lets the browser reach the backend through the Vite proxy, on the page\'s own address', () => {
    const frontend = service('docker-compose.dev.yml', 'frontend');
    expect(frontend).not.toMatch(/VITE_API_URL|VITE_SOCKET_URL/);
    expect(frontend).toMatch(/\n {6}VITE_PROXY_TARGET: http:\/\/backend:4000\n/);
  });
});

/** Every image a file names, in FROM lines or image: keys. */
function images(rel: string): string[] {
  return [...read(rel).matchAll(/^(?:FROM\s+|\s+image:\s+)(\S+)/gm)].map((m) => m[1]);
}

describe('the images', () => {
  it('pin nginx to one stable line, the same for the proxy and the frontend', () => {
    const nginx = [...images('nginx/Dockerfile'), ...images('frontend/Dockerfile.prod')].filter((i) => /^nginx[:@]/.test(i));
    expect(nginx).toHaveLength(2);
    for (const image of nginx) expect(image).toMatch(/^nginx:1\.\d*[02468]-alpine$/);
    expect(new Set(nginx).size).toBe(1);
    // The compose file runs the proxy from CozyVTT's image, never nginx's own.
    expect(images('docker-compose.yml').filter((i) => /^nginx[:@]/.test(i))).toEqual([]);
  });

  it.each(['backend/Dockerfile.prod', 'backend/Dockerfile', 'frontend/Dockerfile.prod', 'frontend/Dockerfile'])(
    '%s installs without the deprecated --only=production',
    (file) => {
      expect(read(file)).not.toContain('--only=production');
    }
  );

  it('leave the development tools out of the backend image that runs', () => {
    const stages = read('backend/Dockerfile.prod').split(/^FROM\s/m);
    expect(stages[stages.length - 1]).toMatch(/^RUN npm ci --omit=dev(?: && .*)?$/m);
  });

  it("leave npm's compile cache out of the backend image's /tmp, which the backend_tmp volume copies", () => {
    // npm writes it as root; on the volume it outlives every rebuild, and
    // the backend's user can neither use nor remove it.
    const stages = read('backend/Dockerfile.prod').split(/^FROM\s/m);
    expect(stages[stages.length - 1]).toMatch(/^RUN npm ci --omit=dev && rm -rf \/tmp\/node-compile-cache$/m);
  });
});

describe('the bundled nginx', () => {
  /** Top-level directive values of the template, comments dropped. */
  const setting = (name: string) =>
    read('nginx/nginx.conf')
      .split('\n')
      .filter((line) => !line.startsWith(' '))
      .map((line) => line.replace(/#.*$/, '').trim())
      .find((line) => line.startsWith(`${name} `))
      ?.slice(name.length)
      .replace(/;$/, '')
      .trim();

  it("compresses the backend's JSON and other text, for every server it runs", () => {
    expect(setting('gzip')).toBe('on');
    expect(setting('gzip_types')?.split(/\s+/)).toEqual(
      expect.arrayContaining(['application/json', 'text/css', 'application/javascript', 'image/svg+xml'])
    );
    expect(setting('gzip_vary')).toBe('on');
    // A tunnel in front marks each request as proxied; compress those too.
    expect(setting('gzip_proxied')).toBe('any');
  });

  it('does not name its version', () => {
    expect(setting('server_tokens')).toBe('off');
  });
});

/** The items of a service's list setting (`cap_add:`, `tmpfs:`, `volumes:`), comments dropped. */
function listed(block: string, key: string): string[] {
  const items = new RegExp(`\\n {4}${key}:\\n((?: {6}(?:- .*|#.*)\\n)+)`).exec(block)?.[1] ?? '';
  return [...items.matchAll(/^ {6}- ([^#\n]*?)\s*(?:#.*)?$/gm)].map((m) => m[1]);
}

/**
 * The capabilities each container adds back once it has dropped them all.
 * Each is used by the image's start script while it runs as root, and by
 * nothing after it has switched to its unprivileged user.
 */
const CAPABILITIES: Record<string, string[]> = {
  // The entrypoint gives the data folder to postgres (CHOWN), looks inside
  // it although it is postgres's alone (DAC_READ_SEARCH), then switches user.
  database: ['CHOWN', 'DAC_READ_SEARCH', 'SETGID', 'SETUID'],
  // start.sh gives the mounted folders to appuser, reads the backups folder
  // (0700, appuser's) and any private folder under uploads on the way
  // (DAC_READ_SEARCH), sets the backups folder's mode once it is appuser's
  // (FOWNER), then switches user.
  backend: ['CHOWN', 'DAC_READ_SEARCH', 'FOWNER', 'SETGID', 'SETUID'],
  // nginx's master gives its scratch folders to the nginx user, listens on
  // port 80 and starts its workers as that user.
  frontend: ['CHOWN', 'NET_BIND_SERVICE', 'SETGID', 'SETUID'],
  // The same, plus port 443 and reading a TLS key the guide's steps leave
  // readable by the host account that copied it alone.
  nginx: ['CHOWN', 'DAC_READ_SEARCH', 'NET_BIND_SERVICE', 'SETGID', 'SETUID'],
};

/** The named volumes docker-compose.yml declares at its top level. */
function topLevelVolumes(): string[] {
  const block = /\nvolumes:\n((?: {2}.*\n|\n)+)/.exec(read('docker-compose.yml'))?.[1] ?? '';
  return [...block.matchAll(/^ {2}([a-z_]+):/gm)].map((m) => m[1]);
}

/** Every `docker compose exec` or `docker exec` line the self-hoster guides give for the backend. */
function backendExecLines(rel: string): string[] {
  return read(rel)
    .split('\n')
    .filter((line) => /docker(?: compose)? exec\b/.test(line))
    .filter((line) => /docker compose exec(?: -[A-Za-z]+(?: \S+)?)* backend\b|docker exec(?: -\S+)* cozyvtt-backend\b/.test(line));
}

// The backend's memory ceiling was fixed at 512 MB in the compose file, so a
// server with more memory could not give a large campaign import more room
// without an override file. It is a setting now; below the 256 MB reservation
// Docker refuses to create the container. What it is when unset is written in
// each file that tells of it (keepInStep.test.ts).
describe("the backend's memory limit", () => {
  it('is BACKEND_MEMORY_LIMIT, 768M when unset, above a 256M reservation', () => {
    const block = service('docker-compose.yml', 'backend');
    expect(block).toMatch(/limits:\n {10}memory: \$\{BACKEND_MEMORY_LIMIT:-768M\}\n/);
    expect(block).toMatch(/reservations:\n {10}memory: 256M\n/);
  });

  it.each(['.env.example', 'docs/DEPLOYMENT.md'])('is described in %s, with its 256M floor', (file) => {
    const text = read(file);
    expect(text).toContain('BACKEND_MEMORY_LIMIT');
    expect(text).toMatch(/256M/);
  });
});

describe('the containers', () => {
  it.each(['database', 'backend', 'frontend', 'nginx'])('run %s with no-new-privileges', (name) => {
    expect(service('docker-compose.yml', name)).toMatch(/\n {4}security_opt:\n {6}- no-new-privileges:true\n/);
  });

  it.each(Object.keys(CAPABILITIES))('drop every capability from %s and add back only what its start needs', (name) => {
    const block = service('docker-compose.yml', name);
    expect(listed(block, 'cap_drop')).toEqual(['ALL']);
    expect([...listed(block, 'cap_add')].sort()).toEqual(CAPABILITIES[name]);
  });

  it.each(['docs/DEPLOYMENT.md', 'backend/DATABASE_MIGRATIONS.md'])(
    '%s runs every command in the backend container as its own user',
    (file) => {
      const lines = backendExecLines(file);
      expect(lines.length).toBeGreaterThan(0);
      expect(lines.filter((line) => !/docker compose exec(?: -T)? -u appuser backend\b/.test(line))).toEqual([]);
    }
  );

  // The hint is printed while the container restarts, when `docker compose
  // exec` cannot reach it: it names a command that starts a container of its
  // own, as the backend's user, and the section that explains the recovery.
  it('suggest, when a migration fails, a command start.sh can be followed with while the backend restarts', () => {
    const script = read('backend/scripts/start.sh');
    const hint = script.split('\n').filter((line) => /migrate status/.test(line));
    expect(hint).toHaveLength(1);
    expect(hint[0]).toContain('docker compose run --rm -u appuser --entrypoint ./node_modules/.bin/prisma backend migrate status');
    expect(script).not.toMatch(/docker compose exec/);
    const heading = 'The backend keeps restarting, and its log says `Migration failed`';
    expect(read('docs/DEPLOYMENT.md')).toContain(`### ${heading}`);
    expect(script).toContain(`docs/DEPLOYMENT.md, '${heading.replace(/`/g, '')}'`);
  });

  it('give the frontend a read-only filesystem, with room for the files nginx writes as it runs', () => {
    const frontend = service('docker-compose.yml', 'frontend');
    expect(frontend).toMatch(/\n {4}read_only: true\n/);
    const tmpfs = /\n {4}tmpfs:\n((?: {6}- .*\n)+)/.exec(frontend)?.[1] ?? '';
    // Its pid file, and the folders it keeps request bodies and proxied answers in.
    expect([...tmpfs.matchAll(/- (\S+)/g)].map((m) => m[1])).toEqual(expect.arrayContaining(['/run', '/var/cache/nginx']));
  });

  it('give the proxy a read-only filesystem, with its rendered settings and pid file in memory', () => {
    const nginx = service('docker-compose.yml', 'nginx');
    expect(nginx).toMatch(/\n {4}read_only: true\n/);
    // The entrypoint renders the template into /etc/nginx/conf.d as it starts.
    expect([...listed(nginx, 'tmpfs')].sort()).toEqual(['/etc/nginx/conf.d', '/run', '/tmp']);
  });

  it('stop the proxy with SIGTERM, which a live connection does not hold up', () => {
    // The image's SIGQUIT waits for every websocket to close, which a
    // connected player's never does, so `docker compose stop` killed nginx
    // after 10 s. worker_shutdown_timeout would bound that wait, but it
    // belongs to nginx's main settings, which nginx/nginx.conf is not.
    expect(service('docker-compose.yml', 'nginx')).toMatch(/\n {4}stop_signal: SIGTERM\n/);
  });

  it("keep the proxy's request and response files on a volume, out of its memory limit", () => {
    // A 50 MB upload passes through /var/cache/nginx; in memory it would
    // count against the proxy's 64 MB and stop it.
    const nginx = service('docker-compose.yml', 'nginx');
    expect(listed(nginx, 'tmpfs')).not.toContain('/var/cache/nginx');
    expect(listed(nginx, 'volumes')).toContain('nginx_temp:/var/cache/nginx');
    expect(topLevelVolumes()).toContain('nginx_temp');
  });

  it("give the backend a read-only filesystem, with /tmp on a volume of its own", () => {
    const backend = service('docker-compose.yml', 'backend');
    expect(backend).toMatch(/\n {4}read_only: true\n/);
    // A backup's dump of the whole database and a restore's unpacked archive
    // go to /tmp; in memory they would count against the backend's memory limit.
    expect(listed(backend, 'tmpfs')).toEqual([]);
    expect(listed(backend, 'volumes')).toContain('backend_tmp:/tmp');
    expect(topLevelVolumes()).toContain('backend_tmp');
  });

  it('turn off the Prisma tools\' update check in the backend image, which writes to the home folder', () => {
    const stages = read('backend/Dockerfile.prod').split(/^FROM\s/m);
    expect(stages[stages.length - 1]).toMatch(/^ENV CHECKPOINT_DISABLE=1$/m);
  });

  describe('the backend start script', () => {
    const script = read('backend/scripts/start.sh');
    const lines = script.split('\n').filter((line) => !line.trimStart().startsWith('#'));
    /** Where the root phase ends: everything after it runs as appuser. */
    const appuserPhase = script.slice(script.indexOf('\nfi\n', script.indexOf('if [ "$(id -u)" = "0" ]')));

    /** The root phase: everything before appuserPhase. */
    const rootPhase = script.slice(script.indexOf('if [ "$(id -u)" = "0" ]'), script.length - appuserPhase.length);

    it('still starts when a mounted folder refuses an owner change, as a NAS, CIFS or FUSE mount does', () => {
      // Under set -e, a bare chown that fails stops the backend before it starts.
      const chowns = rootPhase.split('\n').filter((line) => !line.trimStart().startsWith('#') && /\bchown\b/.test(line));
      expect(chowns.length).toBeGreaterThan(0);
      expect(chowns.filter((line) => !/^\s*if ! chown -R appuser:appgroup \S+ 2>\/dev\/null; then$/.test(line))).toEqual([]);
      for (const folder of ['/app/uploads', '/app/logs', '/app/backups']) expect(rootPhase).toContain(folder);
    });

    it('stops when Docker stops it while it is still starting, once the step it is on is done', () => {
      // Until it hands over to node, the script is the container's first
      // process, and that process ignores a signal it has no handler for: a
      // stop while it waited for the database or ran the migrations waited
      // out docker-compose.yml's ten and a half minutes. The handlers come
      // before the first step; the root phase starts the script again as
      // appuser, which sets them again.
      const firstStep = script.indexOf('if [ "$(id -u)" = "0" ]');
      const term = script.search(/^trap '[^']*\b143\b[^']*' TERM$/m);
      const int = script.search(/^trap '[^']*\b130\b[^']*' INT$/m);
      expect(term).toBeGreaterThan(-1);
      expect(int).toBeGreaterThan(-1);
      expect(Math.max(term, int)).toBeLessThan(firstStep);
    });

    it('removes, as root, the compile cache an older image left on the backend_tmp volume', () => {
      expect(rootPhase).toMatch(/^ {2}rm -rf \/tmp\/node-compile-cache 2>\/dev\/null \|\| true$/m);
      expect(rootPhase.indexOf('rm -rf /tmp/node-compile-cache')).toBeLessThan(rootPhase.indexOf('exec su-exec'));
    });

    it('says, as the backend user, when it cannot write to the uploads or logs folder', () => {
      expect(appuserPhase).toMatch(/^for dir in \/app\/uploads \/app\/logs; do$/m);
      expect(appuserPhase).toMatch(/^ {2}if \[ -d "\$dir" \] && \[ ! -w "\$dir" \]; then$/m);
      expect(appuserPhase.indexOf('[ ! -w "$dir" ]')).toBeLessThan(appuserPhase.lastIndexOf('exec "$@"'));
    });

    it.each([
      ['names a port', 'postgresql://cozyvtt:secret@database:5433/cozyvtt', '5433'],
      ['names none', 'postgresql://cozyvtt:secret@database/cozyvtt', '5432'],
      ['names none and has options', 'postgresql://cozyvtt:secret@database/cozyvtt?schema=public', '5432'],
    ])('waits for the database on the right port when the address %s', (_label, url, port) => {
      // Only the lines that read the address, so nothing else in the script runs.
      const start = script.indexOf('# Parse DATABASE_URL');
      const parse = script.slice(start, script.indexOf('echo "   Host:', start));
      expect(parse).toMatch(/DB_PORT=/);
      const result = spawnSync('bash', ['-c', `${parse}\nprintf '%s' "$DB_PORT"`], {
        encoding: 'utf8',
        env: { PATH: process.env.PATH ?? '', DATABASE_URL: url },
      });
      expect(result.stdout).toBe(port);
    });

    it("runs the project's own Prisma, without npx, which writes to the home folder", () => {
      expect(lines.filter((line) => /\bnpx\b/.test(line))).toEqual([]);
      expect(script).toMatch(/^if \( set -o pipefail; \.\/node_modules\/\.bin\/prisma migrate deploy 2>&1 \| tee "\$DEPLOY_OUTPUT" \); then$/m);
    });

    /**
     * The failure branch of the migrations step, run with `prisma` standing
     * in as a script that prints `output` and fails: what start.sh says.
     */
    function failedStart(output: string): string {
      const start = script.indexOf('# The migrations\' output is kept');
      const end = script.indexOf('echo "🚀 Starting CozyVTT backend..."');
      expect(start).toBeGreaterThan(-1);
      const step = script.slice(start, end).replace(/\.\/node_modules\/\.bin\/prisma migrate deploy/g, 'fake_deploy');
      const result = spawnSync('bash', ['-c', `fake_deploy() { printf '%s' "$OUTPUT"; return 1; }\n${step}`], {
        encoding: 'utf8',
        env: { PATH: process.env.PATH ?? '', OUTPUT: output },
      });
      expect(result.status).toBe(1);
      return result.stdout;
    }

    it.each([
      ['as it fails to apply it', 'Applying migration `20261113200959_add_installed_game_systems`\nError: P3018\n\nA migration failed to apply.\n\nMigration name: 20261113200959_add_installed_game_systems\n\nDatabase error code: 0A000\n'],
      ['when an earlier start left it failed', 'Error: P3009\n\nmigrate found failed migrations in the target database, new migrations will not be applied.\nThe `20261113200959_add_installed_game_systems` migration started at 2026-12-01 03:33:17.671480 UTC failed\n'],
    ])('names the migration that failed, %s, which migrate status does not', (_when, output) => {
      const said = failedStart(output);
      // Prisma's own output is still shown, then the hint.
      expect(said.startsWith(output)).toBe(true);
      expect(said).toContain('❌ Error: Migration failed');
      expect(said).toContain('The migration that failed is 20261113200959_add_installed_game_systems.');
      expect(said).toContain('migrate status');
      expect(said).toContain("docs/DEPLOYMENT.md, 'The backend keeps restarting, and its log says Migration failed'");
    });

    it('gives the hint as before where the output names no migration', () => {
      const said = failedStart('Error: P1001: Can\'t reach database server\n');
      expect(said).toContain('❌ Error: Migration failed');
      expect(said).not.toContain('The migration that failed is');
      expect(said).toContain('migrate status');
    });

    it('removes the dumps a stopped backup or restore left in /tmp, which outlives the container, before the app starts', () => {
      // On the backend_tmp volume they would survive an upgrade, and each is a
      // copy of every credential on the instance.
      const removal = /\brm -rf ([^;|&\n]*)/.exec(appuserPhase)?.[1] ?? '';
      expect(removal.split(/\s+/)).toEqual(expect.arrayContaining(['/tmp/cozyvtt-db-*', '/tmp/cozyvtt-restore-*']));
      expect(appuserPhase.indexOf('rm -rf')).toBeLessThan(appuserPhase.lastIndexOf('exec "$@"'));
      expect(appuserPhase.indexOf('rm -rf')).toBeGreaterThan(0);
    });

    /** The SQL start.sh runs to check the database server's version, as the script writes it. */
    const versionCheck = (/^VERSION_CHECK="(.*)"$/m.exec(script)?.[1] ?? '').replace(/\\\$/g, '$');

    it('names the PostgreSQL the migrations need before it runs them, and the guide says the same', () => {
      // gen_random_uuid() is built in from PostgreSQL 13; the migrations call it.
      expect(versionCheck).toContain("current_setting('server_version_num')::int < 130000");
      expect(versionCheck).toContain('CozyVTT needs PostgreSQL 13 or newer');
      expect(appuserPhase.indexOf('VERSION_CHECK')).toBeGreaterThan(0);
      expect(appuserPhase.indexOf('VERSION_CHECK')).toBeLessThan(appuserPhase.indexOf('prisma migrate deploy'));
      expect(read('docs/DEPLOYMENT.md')).toContain('PostgreSQL 13 or newer');
    });

    it('passes the check on the PostgreSQL the tests run on, and refuses an older one by its words', async () => {
      await expect(prisma.$executeRawUnsafe(versionCheck)).resolves.toBe(0);
      const newer = versionCheck.replace('< 130000', '< 9990000');
      await expect(prisma.$executeRawUnsafe(newer)).rejects.toThrow(/CozyVTT needs PostgreSQL 13 or newer; this database server runs PostgreSQL \d+/);
    });
  });

  it.each(['docs/DEPLOYMENT.md', 'backend/DATABASE_MIGRATIONS.md'])(
    "%s runs Prisma in the backend container as the project's own, without npx",
    (file) => {
      // The command itself, from `docker` on: a table row also names the development form.
      const commands = backendExecLines(file).map((line) => line.slice(line.search(/docker(?: compose)? exec/)));
      expect(commands.filter((command) => /\bnpx\b/.test(command.split('`')[0]))).toEqual([]);
    }
  );

  it('are described in the README as they run: only the backend is said to drop to an unprivileged user', () => {
    const readme = read('README.md');
    expect(readme).not.toMatch(/non-root Docker containers/i);
    expect(readme).toMatch(/master process runs as root/);
    expect(readme).toMatch(/drops every Linux capability except the few its start-up needs/);
  });
});

afterAll(async () => {
  await prisma.$disconnect();
});
