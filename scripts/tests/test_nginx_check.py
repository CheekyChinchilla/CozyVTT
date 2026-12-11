"""
scripts/nginx-check.py renders the nginx container's configuration from the
compose file and the deployment guide. These check the reading it does
before Docker is involved: compose's defaults, the guide's HTTPS example and
the mounts, so a change to either file's shape fails here and not quietly.

    python3 -m unittest discover -s scripts/tests
"""

import importlib.util
import os
import re
import unittest

SCRIPTS = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
spec = importlib.util.spec_from_file_location('nginx_check', os.path.join(SCRIPTS, 'nginx-check.py'))
nc = importlib.util.module_from_spec(spec)
spec.loader.exec_module(nc)


class Interpolate(unittest.TestCase):
    def test_gives_each_setting_its_default_as_with_no_env_file(self):
        self.assertEqual(nc.interpolate('${NGINX_MAX_BODY_SIZE:-55M}'), '55M')
        self.assertEqual(nc.interpolate('${NGINX_TRUSTED_PROXIES:-}'), '')
        self.assertEqual(nc.interpolate('${UNSET}'), '')
        self.assertEqual(nc.interpolate('NGINX_MAX_BODY_SIZE|NGINX_REAL_IP_FROM'), 'NGINX_MAX_BODY_SIZE|NGINX_REAL_IP_FROM')

    def test_takes_a_setting_it_is_given_over_the_default(self):
        self.assertEqual(nc.interpolate('proxy:${COZYVTT_IMAGE_TAG:-1.8.1}', {'COZYVTT_IMAGE_TAG': '1.9.0-rc.1'}), 'proxy:1.9.0-rc.1')
        self.assertEqual(nc.interpolate('proxy:${COZYVTT_IMAGE_TAG:-1.8.1}', {'COZYVTT_IMAGE_TAG': ''}), 'proxy:1.8.1')


class HttpsExample(unittest.TestCase):
    def test_takes_the_example_out_of_its_list_item_as_a_self_hoster_copies_it(self):
        guide = '2. Create it:\n\n   ```nginx\n   # nginx/conf.d/https.conf: HTTPS\n   server {\n       listen 443 ssl;\n   }\n   ```\n'
        self.assertEqual(nc.https_example(guide), '# nginx/conf.d/https.conf: HTTPS\nserver {\n    listen 443 ssl;\n}\n')

    def test_stops_when_the_guide_has_none(self):
        with self.assertRaises(SystemExit):
            nc.https_example('```nginx\nserver {}\n```\n')

    def test_finds_the_one_in_the_deployment_guide(self):
        with open(nc.GUIDE, encoding='utf-8') as f:
            example = nc.https_example(f.read())
        self.assertIn('include /etc/nginx/cozyvtt/locations.conf;', example)


class Mounts(unittest.TestCase):
    def test_swaps_the_self_hosters_folders_and_keeps_the_rest(self):
        args = nc.mounts(
            ['./nginx/nginx.conf:/etc/nginx/templates/default.conf.template:ro', './nginx/conf.d:/etc/nginx/cozyvtt.d:ro',
             './nginx/certs:/etc/nginx/certs:ro'],
            '/tmp/conf', '/tmp/certs',
        )
        self.assertEqual(args, [
            '-v', os.path.join(nc.ROOT, 'nginx/nginx.conf') + ':/etc/nginx/templates/default.conf.template:ro',
            '-v', '/tmp/conf:/etc/nginx/cozyvtt.d:ro',
            '-v', '/tmp/certs:/etc/nginx/certs:ro',
        ])

    def test_gives_a_named_volume_a_throwaway_one_in_its_place(self):
        # docker run --rm removes an anonymous volume with the container, so
        # the check leaves no volume behind and never touches the instance's.
        self.assertEqual(nc.mounts(['nginx_temp:/var/cache/nginx'], '/a', '/b'), ['-v', '/var/cache/nginx'])

    def test_stops_on_a_mount_it_does_not_know(self):
        with self.assertRaises(SystemExit):
            nc.mounts([{'type': 'bind', 'source': './nginx', 'target': '/x'}], '/a', '/b')
        with self.assertRaises(SystemExit):
            nc.mounts(['/srv/nginx:/var/cache/nginx'], '/a', '/b')

    def test_reads_the_compose_files_nginx_service(self):
        with open(nc.COMPOSE, encoding='utf-8') as f:
            try:
                service = nc.nginx_service(f.read())
            except ImportError:
                self.skipTest('PyYAML is not installed')
        # The proxy image, at the tag the compose file names where none is chosen.
        self.assertRegex(service.image, r'^ghcr\.io/cheekychinchilla/cozyvtt-proxy:\d+\.\d+\.\d+$')
        self.assertEqual(service.environment['NGINX_MAX_BODY_SIZE'], '55M')
        self.assertIn('NGINX_ENVSUBST_FILTER', service.environment)
        # Only the self-hoster's two folders and the scratch volume: the
        # settings are in the image, and no file of the repository hides them.
        self.assertEqual(sorted(v.split(':')[0] for v in service.volumes), ['./nginx/certs', './nginx/conf.d', 'nginx_temp'])
        # nginx -T runs with the capabilities the container has, no more.
        flags = service.flags
        self.assertIn(['--cap-drop', 'ALL'], [flags[i:i + 2] for i in range(len(flags))])
        self.assertIn(['--cap-add', 'DAC_READ_SEARCH'], [flags[i:i + 2] for i in range(len(flags))])
        self.assertIn(['--security-opt', 'no-new-privileges:true'], [flags[i:i + 2] for i in range(len(flags))])
        self.assertIn('--read-only', flags)
        self.assertIn(['--tmpfs', '/etc/nginx/conf.d'], [flags[i:i + 2] for i in range(len(flags))])
        self.assertIn('nginx_temp:/var/cache/nginx', service.volumes)

    def test_reads_the_image_at_a_chosen_tag(self):
        with open(nc.COMPOSE, encoding='utf-8') as f:
            try:
                service = nc.nginx_service(f.read(), '1.9.0-rc.1')
            except ImportError:
                self.skipTest('PyYAML is not installed')
        self.assertEqual(service.image, 'ghcr.io/cheekychinchilla/cozyvtt-proxy:1.9.0-rc.1')


class ProxyImage(unittest.TestCase):
    def test_takes_the_name_compose_prints_for_the_proxy(self):
        listed = 'postgres:15-alpine\nghcr.io/cheekychinchilla/cozyvtt-proxy:1.9.0-rc.1\nghcr.io/cheekychinchilla/cozyvtt-backend:1.9.0-rc.1\n'
        self.assertEqual(nc.proxy_image(listed, 'fallback:1'), 'ghcr.io/cheekychinchilla/cozyvtt-proxy:1.9.0-rc.1')

    def test_falls_back_when_compose_printed_none(self):
        self.assertEqual(nc.proxy_image('', 'fallback:1'), 'fallback:1')


class Copied(unittest.TestCase):
    def test_reads_the_three_files_and_their_paths_from_the_dockerfile(self):
        with open(os.path.join(nc.ROOT, 'nginx', 'Dockerfile'), encoding='utf-8') as f:
            files = nc.copied(f.read())
        self.assertEqual([name for name, _ in files], ['nginx.conf', 'locations.conf', 'trusted-proxies.envsh'])
        for _, path in files:
            self.assertTrue(path.startswith('/'))


class OwnSettingsMounts(unittest.TestCase):
    EXAMPLE = (
        'services:\n  nginx:\n    profiles: ["disabled"]\n'
        '# Keep a file you edited:\n'
        '#   nginx:\n#     volumes:\n'
        '#       - ./nginx/nginx.conf:/etc/nginx/templates/default.conf.template:ro\n'
        '#       - ./nginx/locations.conf:/etc/nginx/cozyvtt/locations.conf:ro\n'
        '#       - ./nginx/trusted-proxies.envsh:/docker-entrypoint.d/19-cozyvtt-trusted-proxies.envsh:ro\n'
        '#   database:\n#     ports:\n#       - "127.0.0.1:5432:5432"\n'
    )

    def test_reads_the_commented_mounts_of_nginx_files_from_the_override_example(self):
        self.assertEqual(nc.own_settings_mounts(self.EXAMPLE), [
            ('nginx/nginx.conf', '/etc/nginx/templates/default.conf.template'),
            ('nginx/locations.conf', '/etc/nginx/cozyvtt/locations.conf'),
            ('nginx/trusted-proxies.envsh', '/docker-entrypoint.d/19-cozyvtt-trusted-proxies.envsh'),
        ])

    def test_stops_when_the_example_has_none(self):
        with self.assertRaises(SystemExit):
            nc.own_settings_mounts('services:\n  nginx:\n    profiles: ["disabled"]\n')

    def test_the_override_example_mounts_each_file_where_the_image_holds_it(self):
        # A mount anywhere else would leave the image's copy in use with no sign of it.
        with open(nc.OVERRIDE_EXAMPLE, encoding='utf-8') as f:
            example = nc.own_settings_mounts(f.read())
        with open(os.path.join(nc.ROOT, 'nginx', 'Dockerfile'), encoding='utf-8') as f:
            copied = dict(nc.copied(f.read()))
        # Every file the image holds can be replaced, and no other.
        self.assertEqual(sorted(source for source, _ in example), sorted('nginx/' + name for name in copied))
        for source, target in example:
            with self.subTest(file=source):
                self.assertEqual(target, copied[os.path.basename(source)])
                self.assertTrue(os.path.isfile(os.path.join(nc.ROOT, source)))

    def test_the_guide_gives_the_mounts_the_override_example_gives(self):
        # Two copies of one fact: the guide's block is what people paste.
        with open(nc.OVERRIDE_EXAMPLE, encoding='utf-8') as f:
            example = nc.own_settings_mounts(f.read())
        with open(nc.GUIDE, encoding='utf-8') as f:
            guide = re.findall(r'^\s+- \./(nginx/[\w.-]+\.(?:conf|envsh)):(/[^:\s]+):ro\s*$', f.read(), re.M)
        self.assertEqual(guide, example)

    def test_a_copy_of_the_script_says_so_when_it_runs_and_a_settings_file_carries_a_comment(self):
        self.assertEqual(nc.own_line('nginx/nginx.conf', '# mine'), '\n# mine\n')
        self.assertEqual(nc.own_line('nginx/trusted-proxies.envsh', '# mine'), "\necho '# mine' >&2\n")


class RunFlags(unittest.TestCase):
    def test_passes_on_what_limits_the_container(self):
        self.assertEqual(nc.run_flags({
            'security_opt': ['no-new-privileges:true'],
            'cap_drop': ['ALL'],
            'cap_add': ['CHOWN', 'SETUID'],
            'read_only': True,
            'tmpfs': ['/run', '/etc/nginx/conf.d'],
        }), [
            '--security-opt', 'no-new-privileges:true',
            '--cap-drop', 'ALL',
            '--cap-add', 'CHOWN', '--cap-add', 'SETUID',
            '--read-only',
            '--tmpfs', '/run', '--tmpfs', '/etc/nginx/conf.d',
        ])

    def test_adds_nothing_for_a_service_that_sets_none_of_them(self):
        self.assertEqual(nc.run_flags({'image': 'nginx:1.30-alpine', 'read_only': False}), [])


if __name__ == '__main__':
    unittest.main()
