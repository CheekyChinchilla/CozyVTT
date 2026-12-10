"""
scripts/release-guard.py decides what a pushed version tag publishes. These
hold each of its rules, so a refusal is proved here and not by pushing a bad
tag: only a release on main moves `latest`, a candidate publishes its own
tag alone, and a tag that disagrees with the package version, sits on the
wrong branch or is not a version tag publishes nothing.

    python3 -m unittest discover -s scripts/tests
"""

import importlib.util
import io
import os
import re
import unittest

SCRIPTS = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
ROOT = os.path.dirname(SCRIPTS)
spec = importlib.util.spec_from_file_location('release_guard', os.path.join(SCRIPTS, 'release-guard.py'))
rg = importlib.util.module_from_spec(spec)
spec.loader.exec_module(rg)

# The repository's tags before 1.8.1: the oldest have no `v`.
TAGS = ('1.0.0', '1.0.1', 'v1.1.0', 'v1.6.0', 'v1.7.0', 'v1.7.1', 'v1.8.0')


def decide(tag, package_version, on_main=True, on_dev=True, tags=TAGS):
    return rg.decide(tag, package_version, on_main, on_dev, tuple(tags) + (tag,))


class Release(unittest.TestCase):
    def test_the_highest_release_on_main_publishes_its_version_its_line_and_latest(self):
        decision = decide('v1.8.1', '1.8.1')
        self.assertTrue(decision.publish)
        self.assertEqual(decision.image_tags, ('1.8.1', '1.8', 'latest'))
        self.assertTrue(decision.latest)

    def test_a_release_whose_commit_is_not_on_main_is_refused_even_on_dev(self):
        decision = decide('v1.8.1', '1.8.1', on_main=False, on_dev=True)
        self.assertFalse(decision.publish)
        self.assertEqual(decision.image_tags, ())
        self.assertFalse(decision.latest)
        self.assertIn('not on main', decision.reason)

    def test_a_tag_that_disagrees_with_the_package_version_is_refused(self):
        decision = decide('v1.8.1', '1.8.0')
        self.assertFalse(decision.publish)
        self.assertIn('1.8.0', decision.reason)

    def test_a_fix_to_an_older_line_publishes_without_latest(self):
        decision = decide('v1.7.2', '1.7.2')
        self.assertTrue(decision.publish)
        self.assertEqual(decision.image_tags, ('1.7.2', '1.7'))
        self.assertFalse(decision.latest)

    def test_a_release_below_a_later_one_of_its_own_line_moves_neither_its_line_nor_latest(self):
        decision = decide('v1.7.2', '1.7.2', tags=TAGS + ('v1.7.3',))
        self.assertEqual(decision.image_tags, ('1.7.2',))
        self.assertFalse(decision.latest)

    def test_versions_are_ordered_as_numbers(self):
        self.assertEqual(decide('v1.10.0', '1.10.0', tags=TAGS + ('v1.9.0',)).image_tags, ('1.10.0', '1.10', 'latest'))
        self.assertEqual(decide('v1.9.1', '1.9.1', tags=TAGS + ('v1.9.0', 'v1.10.0')).image_tags, ('1.9.1', '1.9'))

    def test_a_later_version_s_candidate_does_not_keep_latest_from_a_release(self):
        self.assertEqual(decide('v1.8.1', '1.8.1', tags=TAGS + ('v1.9.0-rc.1',)).image_tags, ('1.8.1', '1.8', 'latest'))

    def test_the_tags_without_a_v_are_ignored(self):
        self.assertEqual(decide('v1.8.1', '1.8.1', tags=TAGS + ('9.9.9', 'nightly', 'v2')).image_tags, ('1.8.1', '1.8', 'latest'))


class Candidate(unittest.TestCase):
    def test_a_candidate_on_dev_publishes_its_own_tag_alone(self):
        decision = decide('v1.8.1-rc.1', '1.8.1', on_main=False, on_dev=True)
        self.assertTrue(decision.publish)
        self.assertEqual(decision.image_tags, ('1.8.1-rc.1',))
        self.assertFalse(decision.latest)

    def test_a_candidate_on_main_still_never_moves_latest_or_its_line(self):
        decision = decide('v1.8.1-rc.2', '1.8.1', on_main=True, on_dev=True)
        self.assertEqual(decision.image_tags, ('1.8.1-rc.2',))
        self.assertFalse(decision.latest)

    def test_a_candidate_on_neither_branch_is_refused(self):
        self.assertFalse(decide('v1.8.1-rc.1', '1.8.1', on_main=False, on_dev=False).publish)

    def test_a_candidate_must_agree_with_the_package_version_too(self):
        self.assertFalse(decide('v1.8.1-rc.1', '1.8.0').publish)

    def test_a_candidate_of_a_version_already_released_is_refused(self):
        decision = decide('v1.8.0-rc.1', '1.8.0')
        self.assertFalse(decision.publish)
        self.assertIn('already released', decision.reason)


class NotAVersionTag(unittest.TestCase):
    def test_nothing_else_publishes(self):
        for tag in ('1.8.1', 'v1.8', 'v1.8.1-beta.1', 'v1.8.1-rc1', 'v1.8.1-rc.1.2', 'v1.8.1+build', 'latest', 'nightly', 'v1.8.1 ', 'v01.8.x', ''):
            with self.subTest(tag=tag):
                decision = rg.decide(tag, '1.8.1', True, True, TAGS)
                self.assertFalse(decision.publish)
                self.assertEqual(decision.image_tags, ())

    def test_no_decision_that_refuses_carries_a_tag_and_none_names_latest_without_saying_so(self):
        for tag in ('v1.8.1', 'v1.8.1-rc.1', 'v1.7.2', 'bad'):
            for on_main in (True, False):
                for on_dev in (True, False):
                    decision = decide(tag, tag.lstrip('v').split('-')[0], on_main, on_dev)
                    with self.subTest(tag=tag, on_main=on_main, on_dev=on_dev):
                        self.assertEqual('latest' in decision.image_tags, decision.latest)
                        if not decision.publish:
                            self.assertEqual(decision.image_tags, ())
                        if decision.latest:
                            self.assertTrue(on_main)
                            self.assertIsNone(rg.parse(tag)[1])


# The two kinds of machine a release is built for, and the runner of each.
ARCHITECTURES = {'amd64': 'ubuntu-24.04', 'arm64': 'ubuntu-24.04-arm'}
IMAGES = ['backend', 'frontend', 'proxy']
REPOSITORY_ONLY = "if: github.repository == 'CheekyChinchilla/CozyVTT'"


class TheWorkflow(unittest.TestCase):
    """The workflow's own locks, read from the file: a change that loosens one fails here."""

    def setUp(self):
        with io.open(os.path.join(ROOT, '.github', 'workflows', 'release.yml'), encoding='utf-8') as f:
            self.text = f.read()
        self.code = '\n'.join(line for line in self.text.split('\n') if not line.lstrip().startswith('#'))
        # Each job's own lines, by its name.
        body = self.code[self.code.index('\njobs:\n') + len('\njobs:\n'):]
        starts = [(found.start(), found.group(1)) for found in re.finditer(r'^  ([\w-]+):\n', body, re.M)]
        self.jobs = {
            name: body[at:(starts[i + 1][0] if i + 1 < len(starts) else len(body))]
            for i, (at, name) in enumerate(starts)
        }

    def job(self, name):
        self.assertIn(name, self.jobs)
        return self.jobs[name]

    def lines_with(self, wanted):
        return [line.strip() for line in self.code.split('\n') if wanted in line]

    def test_only_a_pushed_version_tag_starts_it(self):
        triggers = self.code[self.code.index('\non:'):self.code.index('\npermissions:')]
        self.assertEqual(re.findall(r'^  (\w+):', triggers, re.M), ['push'])
        self.assertIn("tags:\n      - 'v*.*.*'", triggers)
        self.assertNotIn('branches', triggers)
        for trigger in ('pull_request', 'workflow_dispatch', 'schedule', 'workflow_run', 'workflow_call', 'release:'):
            self.assertNotIn(trigger, self.code)

    def test_the_workflow_itself_may_only_read(self):
        top = self.code[self.code.index('\npermissions:'):self.code.index('\nconcurrency:')]
        self.assertEqual(top.strip(), 'permissions:\n  contents: read')

    def test_its_jobs_are_the_guard_the_build_and_the_publish(self):
        self.assertEqual(list(self.jobs), ['guard', 'build', 'publish'])

    def test_every_job_runs_in_this_repository_alone(self):
        for name, job in self.jobs.items():
            with self.subTest(job=name):
                self.assertEqual(job.count(REPOSITORY_ONLY), 1)
                self.assertEqual(job.count('runs-on:'), 1)
                # The one condition a job carries. A step's own begins `if: always()`.
                self.assertEqual(re.findall(r'^    if: .*$', job, re.M), ['    ' + REPOSITORY_ONLY])

    def test_only_the_publish_job_may_write_and_it_waits_in_the_release_environment(self):
        publish = self.job('publish')
        self.assertEqual(self.code.count('packages: write'), 1)
        self.assertIn('packages: write', publish)
        self.assertEqual(self.code.count('environment:'), 1)
        self.assertIn('\n    environment: release\n', publish)
        self.assertRegex(publish, r'\n    needs: \[guard, build\]\n')
        # What the publish job may write: the packages and the three of the build record.
        self.assertEqual(
            sorted(re.findall(r'^      ([\w-]+): write$', publish, re.M)),
            ['artifact-metadata', 'attestations', 'id-token', 'packages'])
        for name, job in self.jobs.items():
            if name == 'publish':
                continue
            with self.subTest(job=name):
                self.assertNotIn('write', job)
                self.assertNotIn('environment', job)

    def test_only_the_publish_job_signs_in_and_it_signs_out_whatever_happens(self):
        publish = self.job('publish')
        self.assertEqual(self.code.count('docker login'), 1)
        self.assertIn('docker login', publish)
        self.assertRegex(publish, r'if: always\(\)\n\s+run: docker logout "\$REGISTRY"')
        for name, job in self.jobs.items():
            if name == 'publish':
                continue
            with self.subTest(job=name):
                self.assertNotIn('secrets.', job)
                self.assertNotIn('GITHUB_TOKEN', job)
                self.assertNotIn('docker login', job)

    def test_no_stored_secret_is_read(self):
        self.assertEqual(set(re.findall(r'secrets\.(\w+)', self.code)), {'GITHUB_TOKEN'})

    def test_every_action_is_pinned_to_a_commit(self):
        for used in re.findall(r'uses:\s*(\S+)', self.code):
            if used.startswith('./'):
                continue
            with self.subTest(action=used):
                self.assertRegex(used, r'^[\w.-]+/[\w./-]+@[0-9a-f]{40}$')

    def test_each_job_uses_the_actions_it_is_known_to_and_no_other(self):
        # A new action is named to the maintainer, and then here.
        known = {
            'guard': {'actions/checkout'},
            'build': {'actions/checkout', './.github/actions/build-and-smoke', 'actions/upload-artifact'},
            'publish': {'actions/download-artifact', 'actions/attest'},
        }
        for name, job in self.jobs.items():
            with self.subTest(job=name):
                self.assertEqual({used.split('@')[0] for used in re.findall(r'uses:\s*(\S+)', job)}, known[name])

    def test_the_guard_decides_before_anything_is_built(self):
        self.assertIn('python3 scripts/release-guard.py --tag "$GITHUB_REF_NAME"', self.job('guard'))
        self.assertEqual(self.code.count('scripts/release-guard.py'), 1)
        self.assertIn('\n    needs: guard\n', self.job('build'))

    def test_a_release_is_built_for_both_architectures_or_not_at_all(self):
        build = self.job('build')
        matrix = build[build.index('matrix:'):build.index('runs-on:')]
        self.assertEqual(dict(re.findall(r'- arch: (\w+)\n\s+runner: ([\w.-]+)\n', matrix)), ARCHITECTURES)
        self.assertEqual(matrix.count('- arch:'), len(ARCHITECTURES))
        self.assertIn('\n    runs-on: ${{ matrix.runner }}\n', build)
        # Neither may fail quietly, and nothing leaves a step out for one of them.
        self.assertNotIn('continue-on-error', self.code)
        self.assertNotIn('exclude', build)
        self.assertEqual(re.findall(r'if: .*matrix.*', build), [])

    def test_the_images_are_built_in_the_build_job_and_only_there(self):
        self.assertEqual(self.code.count('./.github/actions/build-and-smoke'), 1)
        self.assertIn('./.github/actions/build-and-smoke', self.job('build'))
        for name in ('guard', 'publish'):
            with self.subTest(job=name):
                for building in ('docker build', 'docker buildx build', 'compose build', '--build'):
                    self.assertNotIn(building, self.job(name))

    def test_every_push_and_the_join_are_in_the_publish_job_and_nowhere_else(self):
        publish = self.job('publish')
        for name, job in self.jobs.items():
            if name == 'publish':
                continue
            with self.subTest(job=name):
                self.assertNotIn('docker push', job)
                self.assertNotIn('imagetools create', job)
                self.assertNotIn('docker manifest push', job)
        # An architecture's image goes up under its own tag and no other.
        pushes = self.lines_with('docker push')
        self.assertEqual(pushes, ['docker push "$image:$VERSION-$arch"'])
        self.assertIn('for arch in amd64 arm64; do', publish)
        # Every tag people pull is made by the join, from both architectures.
        joins = self.lines_with('imagetools create')
        self.assertEqual(joins, ['docker buildx imagetools create --tag "$image:$tag" "$image:$VERSION-amd64" "$image:$VERSION-arm64"'])
        self.assertIn('for tag in $IMAGE_TAGS; do', publish)
        self.assertNotIn('docker tag', publish.replace('docker tag "$loaded" "$image:$VERSION-$arch"', ''))
        self.assertLess(publish.index('docker push'), publish.index('imagetools create'))

    def test_a_version_already_published_stops_the_run_before_the_build_and_before_the_first_push(self):
        refusal = 'is already published. A version is never pushed twice.'
        build, publish = self.job('build'), self.job('publish')
        self.assertIn(refusal, build)
        self.assertLess(build.index(refusal), build.index('./.github/actions/build-and-smoke'))
        self.assertIn(refusal, publish)
        self.assertLess(publish.index(refusal), publish.index('docker push'))
        # An architecture's tag that holds a different image stops it too.
        self.assertIn('holds a different image', publish)
        self.assertLess(publish.index('holds a different image'), publish.index('docker push'))

    def test_the_publish_job_checks_each_image_against_its_build_before_the_first_push(self):
        publish = self.job('publish')
        for check in ('org.opencontainers.image.revision', 'is not the image its build job made'):
            with self.subTest(check=check):
                self.assertIn(check, publish)
                self.assertLess(publish.index(check), publish.index('docker login'))
        self.assertLess(publish.index('docker login'), publish.index('docker push'))

    def test_every_image_the_compose_file_names_is_one_it_publishes(self):
        # A compose file naming an image nobody publishes would fail every
        # `docker compose pull` of that release.
        with io.open(os.path.join(ROOT, 'docker-compose.yml'), encoding='utf-8') as f:
            named = sorted(set(re.findall(r'^\s+image:\s*ghcr\.io/cheekychinchilla/cozyvtt-([a-z]+):', f.read(), re.M)))
        self.assertEqual(named, IMAGES)
        for name in ('build', 'publish'):
            loops = re.findall(r'for name in ([a-z ]+); do', self.job(name))
            with self.subTest(job=name):
                self.assertGreaterEqual(len(loops), 1)
                for loop in loops:
                    self.assertEqual(sorted(loop.split()), named)
        # Each build record names an image and a digest pushed for that same
        # image: the joined one, and each architecture's.
        recorded = re.findall(
            r'subject-name: \$\{\{ env\.REGISTRY \}\}/cheekychinchilla/cozyvtt-([a-z]+)\n\s+subject-digest: \$\{\{ steps\.\w+\.outputs\.(\w+)_digest \}\}',
            self.job('publish'))
        self.assertEqual(
            sorted(recorded),
            sorted((name, name + of) for name in named for of in ('', '_amd64', '_arm64')))
        self.assertEqual(self.code.count('subject-name:'), 3 * len(named))

if __name__ == '__main__':
    unittest.main()
