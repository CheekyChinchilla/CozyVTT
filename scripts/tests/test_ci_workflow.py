"""When the CI workflow runs, read from the file.

A commit is checked once. A push to dev, main, a release branch or a hotfix
branch starts a run, and so does a pull request into dev. A pull request
into main starts none: its branch's push already ran, and the checks main
requires are that run's. A job that could be skipped would leave a required
check unreported, so no job carries a condition or waits on another.

Run with: python3 -m unittest discover -s scripts/tests
"""

import io
import os
import re
import unittest

ROOT = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))

# The checks the ruleset on main requires, by the name each job reports.
REQUIRED = [
    'Frontend',
    'Backend',
    'Docs',
    'Dependency advisories',
    'Production images, nginx and smoke tests',
]


class WhenItRuns(unittest.TestCase):
    def setUp(self):
        with io.open(os.path.join(ROOT, '.github', 'workflows', 'ci.yml'), encoding='utf-8') as f:
            text = f.read()
        self.code = '\n'.join(line for line in text.split('\n') if not line.lstrip().startswith('#'))
        self.triggers = self.code[self.code.index('\non:'):self.code.index('\npermissions:')]
        self.jobs = self.code[self.code.index('\njobs:'):]

    def test_a_push_and_a_pull_request_are_the_only_triggers(self):
        self.assertEqual(re.findall(r'^  (\w+):', self.triggers, re.M), ['push', 'pull_request'])

    def test_a_push_runs_on_dev_main_release_and_hotfix_branches(self):
        push = self.triggers[self.triggers.index('  push:'):self.triggers.index('  pull_request:')]
        self.assertEqual(re.findall(r'branches: (.+)', push), ["[dev, main, 'release/**', 'hotfix/**']"])

    def test_a_pull_request_runs_only_into_dev(self):
        pull = self.triggers[self.triggers.index('  pull_request:'):]
        self.assertEqual(re.findall(r'branches: (.+)', pull), ['[dev]'])
        self.assertNotIn('pull_request_target', self.code)

    def test_no_job_can_be_skipped(self):
        self.assertEqual(re.findall(r'^    if:.*', self.jobs, re.M), [])

    def test_no_job_waits_on_another(self):
        # A job whose needed job fails is skipped, and reports nothing.
        self.assertEqual(re.findall(r'^    needs:.*', self.jobs, re.M), [])

    def test_the_checks_main_requires_are_all_reported(self):
        names = re.findall(r'^    name: (.+)', self.jobs, re.M)
        for required in REQUIRED:
            with self.subTest(check=required):
                self.assertIn(required, names)

    def test_fails_on_purpose_to_show_main_holds_the_pull_request(self):
        self.fail('on purpose: this branch is never merged')


if __name__ == '__main__':
    unittest.main()
