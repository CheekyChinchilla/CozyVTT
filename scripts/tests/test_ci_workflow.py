"""When the CI workflow runs, read from the file.

A commit is checked once. A push to dev, main, a release branch or a hotfix
branch starts a run, and so does a pull request into dev. A pull request
into main starts none: its branch's push already ran, and the checks main
requires are that run's. GitHub counts a skipped job as a passed check, so no
job carries a condition or waits on another, except Backend: it waits for the
backend's checks and every part of its tests, runs whatever became of them,
and passes only when all of them succeeded.

Run with: python3 -m unittest discover -s scripts/tests
"""

import io
import os
import re
import subprocess
import unittest

ROOT = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))

# The checks the ruleset on main requires, by the name each job reports.
REQUIRED = [
    'Frontend',
    'Backend',
    'Docs',
    'Dependency advisories',
    'Production images, nginx and smoke tests',
    'Production images, nginx and smoke tests (arm64)',
]


def read_code():
    """The workflow, comment lines left out."""
    with io.open(os.path.join(ROOT, '.github', 'workflows', 'ci.yml'), encoding='utf-8') as f:
        return '\n'.join(line for line in f.read().split('\n') if not line.lstrip().startswith('#'))


def read_jobs(code):
    """Each job's block, by its key."""
    parts = re.split(r'\n  ([a-z][a-z0-9_-]*):\n', code[code.index('\njobs:') + len('\njobs:'):])
    return dict(zip(parts[1::2], parts[2::2]))


class WhenItRuns(unittest.TestCase):
    def setUp(self):
        self.code = read_code()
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

    def test_only_backend_has_a_condition_or_waits_on_another_job(self):
        # A job whose needed job fails is skipped, and a skipped check passes.
        held = [key for key, job in read_jobs(self.code).items() if re.search(r'^    (if|needs):', job, re.M)]
        self.assertEqual(held, ['backend'])

    def test_the_checks_main_requires_are_all_reported(self):
        names = re.findall(r'^    name: (.+)', self.jobs, re.M)
        for required in REQUIRED:
            with self.subTest(check=required):
                self.assertEqual(names.count(required), 1)

    def test_every_action_is_pinned_to_a_commit(self):
        used = re.findall(r'^\s+(?:- )?uses: (.+)$', self.jobs, re.M)
        self.assertGreater(len(used), 0)
        for action in used:
            with self.subTest(action=action):
                self.assertRegex(action, r'^(\./\S+|\S+@[0-9a-f]{40} # v\d+\.\d+\.\d+)$')


class TheBackendJobs(unittest.TestCase):
    def setUp(self):
        self.jobs = read_jobs(read_code())
        self.tests = self.jobs['backend-tests']
        self.checks = self.jobs['backend-checks']
        self.backend = self.jobs['backend']

    def test_the_parts_are_every_one_from_the_first_to_the_last(self):
        parts = [int(n) for n in re.search(r'^        part: \[([\d, ]+)\]$', self.tests, re.M).group(1).split(',')]
        self.assertGreater(len(parts), 1)
        self.assertEqual(parts, list(range(1, len(parts) + 1)))
        # Nothing takes a part out of the list or adds one to it.
        self.assertNotRegex(self.tests, r'\b(include|exclude):')
        # The count, everywhere else it is written.
        counts = re.findall(r'\$\{\{ matrix\.part \}\}(?:/| of )(\d+)', self.tests)
        self.assertEqual(counts, [str(len(parts))] * 3)
        self.assertEqual(self.tests.count('matrix.part'), 3)

    def test_each_part_runs_its_own_share_of_the_suite(self):
        self.assertEqual(len(re.findall(r'npx jest --shard=\$\{\{ matrix\.part \}\}/\d+ ', self.tests)), 1)
        self.assertEqual(''.join(self.jobs.values()).count('npx jest'), 1)

    def test_one_part_failing_neither_stops_the_others_nor_is_passed_over(self):
        self.assertIn('\n      fail-fast: false\n', self.tests)
        for job in (self.tests, self.checks, self.backend):
            self.assertNotIn('continue-on-error', job)

    def test_the_checks_that_are_not_tests_run_once(self):
        for command in ('npx prisma migrate diff ', 'npx tsc --noEmit', 'npm run lint'):
            with self.subTest(command=command):
                self.assertIn(command, self.checks)
                self.assertNotIn(command, self.tests)

    def test_backend_waits_for_every_backend_job_and_always_runs(self):
        self.assertIn('    name: Backend\n', self.backend)
        needs = re.search(r'^    needs: \[(.+)\]$', self.backend, re.M).group(1).split(', ')
        self.assertEqual(sorted(needs), sorted(key for key in self.jobs if key.startswith('backend-')))
        self.assertEqual(re.findall(r'^\s+if: (.+)$', self.backend, re.M), ['always()'])
        # Each needed job's result is one the script is given.
        self.assertEqual(sorted(re.findall(r'\$\{\{ needs\.([\w-]+)\.result \}\}', self.backend)), sorted(needs))

    @unittest.skipUnless(os.name == 'posix', 'the step is a shell script')
    def test_backend_passes_only_when_every_job_it_needs_succeeded(self):
        script = self.backend[self.backend.index('        run: |\n') + len('        run: |\n'):]
        variables = re.findall(r'^          (\w+): \$\{\{ needs\.', self.backend, re.M)
        self.assertEqual(len(variables), 2)

        def exit_code(results):
            env = dict(os.environ, **dict(zip(variables, results)))
            return subprocess.run(['bash', '-e', '-c', script], env=env, stdout=subprocess.DEVNULL).returncode

        self.assertEqual(exit_code(['success', 'success']), 0)
        for result in ('failure', 'cancelled', 'skipped', ''):
            for results in ([result, 'success'], ['success', result]):
                with self.subTest(results=results):
                    self.assertEqual(exit_code(results), 1)


if __name__ == '__main__':
    unittest.main()
