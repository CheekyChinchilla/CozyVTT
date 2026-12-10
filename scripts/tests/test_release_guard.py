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


class TheWorkflow(unittest.TestCase):
    """The workflow's own locks, read from the file: a change that loosens one fails here."""

    def setUp(self):
        with io.open(os.path.join(ROOT, '.github', 'workflows', 'release.yml'), encoding='utf-8') as f:
            self.text = f.read()
        self.code = '\n'.join(line for line in self.text.split('\n') if not line.lstrip().startswith('#'))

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

    def test_the_publishing_job_runs_in_this_repository_and_the_release_environment_only(self):
        self.assertEqual(self.code.count("if: github.repository == 'CheekyChinchilla/CozyVTT'"), self.code.count('runs-on:'))
        self.assertEqual(self.code.count('packages: write'), 1)
        publish = self.code[self.code.index('\n  publish:'):]
        self.assertIn('environment: release', publish)
        self.assertIn('packages: write', publish)
        self.assertIn('needs: guard', publish)

    def test_no_stored_secret_is_read(self):
        self.assertEqual(set(re.findall(r'secrets\.(\w+)', self.code)), {'GITHUB_TOKEN'})

    def test_every_action_is_pinned_to_a_commit(self):
        for used in re.findall(r'uses:\s*(\S+)', self.code):
            if used.startswith('./'):
                continue
            with self.subTest(action=used):
                self.assertRegex(used, r'^[\w.-]+/[\w./-]+@[0-9a-f]{40}$')

    def test_every_image_the_compose_file_names_is_one_it_publishes(self):
        # A compose file naming an image nobody publishes would fail every
        # `docker compose pull` of that release.
        with io.open(os.path.join(ROOT, 'docker-compose.yml'), encoding='utf-8') as f:
            named = sorted(set(re.findall(r'^\s+image:\s*ghcr\.io/cheekychinchilla/cozyvtt-([a-z]+):', f.read(), re.M)))
        self.assertEqual(named, ['backend', 'frontend', 'proxy'])
        loops = re.findall(r'for name in ([a-z ]+); do', self.code)
        # Refused if already published, checked against the commit, pushed.
        self.assertEqual(len(loops), 3)
        for loop in loops:
            self.assertEqual(sorted(loop.split()), named)
        # Each build record names an image and the digest pushed for that same image.
        recorded = re.findall(
            r'subject-name: \$\{\{ env\.REGISTRY \}\}/cheekychinchilla/cozyvtt-([a-z]+)\n\s+subject-digest: \$\{\{ steps\.push\.outputs\.([a-z]+)_digest \}\}',
            self.code)
        self.assertEqual(sorted(recorded), [(name, name) for name in named])
        self.assertEqual(self.code.count('subject-name:'), len(named))

    def test_the_guard_decides_before_anything_is_built(self):
        self.assertIn('python3 scripts/release-guard.py --tag "$GITHUB_REF_NAME"', self.code)
        self.assertLess(self.code.index('scripts/release-guard.py'), self.code.index('./.github/actions/build-and-smoke'))


if __name__ == '__main__':
    unittest.main()
