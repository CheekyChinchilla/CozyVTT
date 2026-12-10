"""
Does the bundled nginx start with the configuration CozyVTT ships?

nginx refuses to start on a mistake in its configuration, and the site is down
until someone reads its log. This renders the configuration the way the nginx
container does when it starts, then asks nginx to check it (`nginx -T`, which
also prints what it read), four times:

  as shipped      the proxy image's nginx/nginx.conf rendered by its own
                  entrypoint, with its nginx/trusted-proxies.envsh, the
                  environment docker-compose.yml gives the container, and its
                  nginx/locations.conf where the template includes it;
  with proxies    the same, with NGINX_TRUSTED_PROXIES naming an address, a
                  range and an IPv6 range, so the lines the script renders for
                  them are checked as well, and must appear;
  with HTTPS      the nginx/conf.d/https.conf example from docs/DEPLOYMENT.md in
                  nginx/conf.d/, with a throwaway self-signed certificate whose
                  key is readable by the account running this check alone, as
                  the guide's `cp` and `chown` steps leave a real one;
  with your own   a copy of nginx/nginx.conf and of nginx/locations.conf, each
  copies          with a line added, mounted over the image's as the example in
                  docker-compose.override.example.yml mounts them: the added
                  lines must be in what nginx read, so a self-hoster's edited
                  file is the one in use.

The image, environment, mounts and the settings that limit what the container
may do (its capabilities, no-new-privileges, a read-only filesystem and its
tmpfs folders) come from the nginx service in docker-compose.yml, so the check
follows it and nginx starts as it does there; each value takes its default, as
on an instance whose .env leaves it out. The repository's own nginx/conf.d/ and
nginx/certs/ are never mounted: a developer's own HTTPS file stays out of it.

The image is the proxy image as this machine holds it, under the name
Compose gives it here (`docker compose config --images`, so COZYVTT_IMAGE_TAG
counts wherever Compose reads it). When this machine has none it is built
first, with `docker compose build nginx`. An image built before nginx/ last
changed is checked as it was built, with a warning naming the file that
differs: pass --build to build it again first. A build that fails fails the check, whatever image is held.

Needs Docker, openssl and PyYAML (pip install pyyaml). Run from the repository
root; exits non-zero when nginx refuses any of the four:

    python3 scripts/nginx-check.py [--build]
"""

import collections
import io
import os
import re
import shutil
import subprocess
import sys
import tempfile
import textwrap

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
COMPOSE = os.path.join(ROOT, 'docker-compose.yml')
GUIDE = os.path.join(ROOT, 'docs', 'DEPLOYMENT.md')
OVERRIDE_EXAMPLE = os.path.join(ROOT, 'docker-compose.override.example.yml')

# Documentation addresses (RFC 5737 and RFC 3849), a list written the ways
# .env allows: separated by a comma and by spaces.
TRUSTED_PROXIES = '203.0.113.7, 198.51.100.0/24 2001:db8::/32'
RENDERED = ('set_real_ip_from 203.0.113.7;', 'set_real_ip_from 198.51.100.0/24;', 'set_real_ip_from 2001:db8::/32;',
            '203.0.113.7 1;', '198.51.100.0/24 1;', '2001:db8::/32 1;')


def read(path):
    with io.open(path, encoding='utf-8') as f:
        return f.read()


def interpolate(value, settings=None):
    """A compose value with each `${NAME:-default}` or `${NAME}` given its default, as with no .env, or what `settings` holds for the name."""
    settings = settings or {}
    return re.sub(r'\$\{(\w+)(?::?-([^}]*))?\}', lambda m: settings.get(m.group(1)) or m.group(2) or '', str(value))


Service = collections.namedtuple('Service', 'image environment volumes flags')


def run_flags(service):
    """docker run arguments for the service's settings that limit what the container may do."""
    flags = []
    for option in service.get('security_opt') or []:
        flags += ['--security-opt', option]
    for capability in service.get('cap_drop') or []:
        flags += ['--cap-drop', capability]
    for capability in service.get('cap_add') or []:
        flags += ['--cap-add', capability]
    if service.get('read_only'):
        flags.append('--read-only')
    for folder in service.get('tmpfs') or []:
        flags += ['--tmpfs', folder]
    return flags


def nginx_service(compose_text, image_tag=''):
    """The nginx service's image (at `image_tag` when one is given), environment, mounts and run flags from docker-compose.yml."""
    import yaml  # here, so the pure helpers above load without PyYAML
    service = yaml.safe_load(compose_text)['services']['nginx']
    environment = service.get('environment') or {}
    if isinstance(environment, list):
        environment = dict(item.split('=', 1) for item in environment)
    image = interpolate(service['image'], {'COZYVTT_IMAGE_TAG': image_tag})
    return Service(image, {key: interpolate(value) for key, value in environment.items()},
                   service.get('volumes') or [], run_flags(service))


def https_example(guide_text):
    """The nginx/conf.d/https.conf the deployment guide gives, as a self-hoster copies it."""
    for indent, body in re.findall(r'^( *)```nginx\n(.*?)^\1```', guide_text, re.M | re.S):
        example = textwrap.dedent(body)
        if example.lstrip().startswith('# nginx/conf.d/https.conf'):
            return example
    raise SystemExit('docs/DEPLOYMENT.md has no ```nginx block starting "# nginx/conf.d/https.conf"')


def own_settings_mounts(example_text):
    """The mounts of a file in nginx/ that docker-compose.override.example.yml gives, commented out, as (file, path in the container)."""
    found = re.findall(r'^#\s+- \./(nginx/[\w.-]+):(/[^:\s]+)(?::ro)?\s*$', example_text, re.M)
    if not found:
        raise SystemExit('docker-compose.override.example.yml has no commented mount of a file in nginx/')
    return found


def own_line(rel, mark):
    """What a copy of `rel` gains so that `mark` is printed when the copy is the one in use."""
    if rel.endswith('.envsh'):
        return f"\necho '{mark}' >&2\n"
    return f'\n{mark}\n'


def mounts(volumes, conf_d, certs):
    """docker run -v arguments for the service's mounts, its own folders swapped for the given ones and its named volumes for throwaway ones."""
    out = []
    for volume in volumes:
        if not isinstance(volume, str):
            raise SystemExit(f'docker-compose.yml: teach scripts/nginx-check.py this nginx mount: {volume!r}')
        source, target, *mode = volume.split(':')
        if source == './nginx/conf.d':
            source = conf_d
        elif source == './nginx/certs':
            source = certs
        elif source.startswith('./'):
            source = os.path.join(ROOT, source[2:])
        elif re.fullmatch(r'[A-Za-z0-9][A-Za-z0-9_.-]*', source):
            # A named volume: a throwaway one in its place, which docker run
            # --rm removes with the container.
            out += ['-v', target]
            continue
        else:
            raise SystemExit(f'docker-compose.yml: teach scripts/nginx-check.py this nginx mount: {volume!r}')
        out += ['-v', ':'.join([source, target] + mode)]
    return out


def nginx_t(service, environment, conf_d, certs, own=()):
    """nginx -T in a throwaway container, with each of `own` (file on this machine, path in the container) mounted too, as (passed, everything it printed)."""
    args = ['docker', 'run', '--rm', '--network', 'none'] + service.flags
    for key, value in environment.items():
        args += ['-e', f'{key}={value}']
    args += mounts(service.volumes, conf_d, certs)
    for source, target in own:
        args += ['-v', f'{source}:{target}:ro']
    args += [service.image, 'nginx', '-T']
    run = subprocess.run(args, capture_output=True, text=True)
    printed = run.stdout + run.stderr
    return run.returncode == 0 and 'test is successful' in run.stderr, printed


def proxy_image(listed, fallback):
    """The proxy image's name among those `docker compose config --images` printed, or `fallback` when it printed none."""
    names = [line.strip() for line in listed.splitlines() if '/cozyvtt-proxy:' in line]
    return names[0] if names else fallback


def copied(dockerfile_text):
    """The files nginx/Dockerfile copies into the image, as (file in nginx/, path in the image)."""
    return re.findall(r'^COPY (?:--chmod=\d+ )?(\S+) (\S+)$', dockerfile_text, re.M)


def held(image):
    """Whether this machine's Docker holds the image."""
    return subprocess.run(['docker', 'image', 'inspect', image], capture_output=True).returncode == 0


def differing(image):
    """The files of nginx/ that are not, byte for byte, the image's copy of them."""
    out = []
    for name, path in copied(read(os.path.join(ROOT, 'nginx', 'Dockerfile'))):
        run = subprocess.run(['docker', 'run', '--rm', '--network', 'none', '--entrypoint', 'cat', image, path], capture_output=True)
        with io.open(os.path.join(ROOT, 'nginx', name), 'rb') as f:
            if run.returncode != 0 or run.stdout != f.read():
                out.append(name)
    return out


def ready(image, build):
    """The proxy image, built first when this machine has none or `build` asks; False when it cannot be had."""
    if build or not held(image):
        print(f'{image}: building it (docker compose build nginx)')
        built = subprocess.run(['docker', 'compose', 'build', 'nginx'], cwd=ROOT, capture_output=True, text=True)
        if built.returncode != 0:
            print(textwrap.indent((built.stdout + built.stderr).strip()[-4000:], '    '))
            print(f'{image}: building it failed, so there is nothing to check')
            return False
    if not held(image):
        print(f'{image}: this machine has no such image after the build, so there is nothing to check')
        return False
    stale = differing(image)
    if stale:
        print(f'{image}: WARNING, its {", ".join(stale)} is not the one in nginx/; the image is checked as built (--build builds it again)')
    return True


def main(argv=()):
    service = nginx_service(read(COMPOSE), os.environ.get('COZYVTT_IMAGE_TAG', ''))
    # The name Compose itself gives the image, .env included: the build
    # below is Compose's, and must make the image this checks.
    listed = subprocess.run(['docker', 'compose', 'config', '--images'], cwd=ROOT, capture_output=True, text=True)
    service = service._replace(image=proxy_image(listed.stdout, service.image))
    image, environment = service.image, service.environment
    if not ready(image, '--build' in argv):
        return 1
    failed = False
    with tempfile.TemporaryDirectory() as tmp:
        empty, conf_d, certs = (os.path.join(tmp, name) for name in ('empty', 'conf.d', 'certs'))
        for folder in (empty, conf_d, certs):
            os.mkdir(folder)
        with io.open(os.path.join(conf_d, 'https.conf'), 'w', encoding='utf-8') as f:
            f.write(https_example(read(GUIDE)))
        subprocess.run(
            ['openssl', 'req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-days', '1', '-subj', '/CN=your-domain.com',
             '-keyout', os.path.join(certs, 'server.key'), '-out', os.path.join(certs, 'server.crt')],
            check=True, capture_output=True,
        )
        for folder in (empty, conf_d, certs):
            os.chmod(folder, 0o755)
        # The guide copies the key in with sudo and gives it to the account
        # that runs CozyVTT: readable by that account alone. nginx reads it as
        # root, and only the capability the compose file gives it lets it.
        os.chmod(os.path.join(certs, 'server.crt'), 0o644)
        os.chmod(os.path.join(certs, 'server.key'), 0o600)
        if os.geteuid() == 0:
            os.chown(os.path.join(certs, 'server.key'), 1000, 1000)

        # A self-hoster's edited copies: the repository's files with a line
        # of their own, mounted where the override example mounts them. A
        # settings file's line is a comment nginx prints back; the script's
        # prints itself, so it shows only if the entrypoint ran the copy. Each
        # copy keeps its file's permissions, the script's to run among them.
        own, marks = [], []
        for number, (rel, target) in enumerate(own_settings_mounts(read(OVERRIDE_EXAMPLE))):
            mark = f'# nginx-check: a copy of {rel} with this line added ({number})'
            copy = os.path.join(tmp, f'own-{number}-{os.path.basename(rel)}')
            with io.open(copy, 'w', encoding='utf-8') as f:
                f.write(read(os.path.join(ROOT, rel)) + own_line(rel, mark))
            shutil.copymode(os.path.join(ROOT, rel), copy)
            own.append((copy, target))
            marks.append(mark)

        runs = (
            ('as shipped', environment, empty, empty, (), ()),
            ('with proxies', {**environment, 'NGINX_TRUSTED_PROXIES': TRUSTED_PROXIES}, empty, empty, RENDERED, ()),
            ('with HTTPS', environment, conf_d, certs, ('listen 443 ssl;', 'include /etc/nginx/cozyvtt/locations.conf;'), ()),
            ('with your own copies', environment, empty, empty, tuple(marks), tuple(own)),
        )
        for label, env, conf, cert, expected, extra in runs:
            passed, printed = nginx_t(service, env, conf, cert, extra)
            missing = [line for line in expected if line not in printed]
            if passed and not missing:
                print(f'{image} {label}: nginx accepts the configuration')
                continue
            failed = True
            print(f'{image} {label}: ' + ('nginx refuses the configuration' if not passed else f'rendered without {missing}'))
            print(textwrap.indent(printed.strip()[-4000:], '    '))
    return 1 if failed else 0


if __name__ == '__main__':
    sys.exit(main(sys.argv[1:]))
