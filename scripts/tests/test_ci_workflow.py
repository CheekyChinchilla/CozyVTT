"""When the CI workflow runs and what it leaves to the coverage workflow, read
from the files.

A commit is checked once. A push to dev, main, a release branch or a hotfix
branch starts a run, and so does a pull request into dev. A pull request
into main starts none: its branch's push already ran, and the checks main
requires are that run's. GitHub counts a skipped job as a passed check, so no
job carries a condition or waits on another, except Backend: it waits for the
backend's checks and every part of its tests, runs whatever became of them,
and passes only when all of them succeeded.

Coverage is a report that fails nothing and slows the tests, so CI runs them
without it and coverage.yml measures it, on a schedule or when asked.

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


def read_code(name='ci.yml'):
    """The workflow, comment lines left out."""
    with io.open(os.path.join(ROOT, '.github', 'workflows', name), encoding='utf-8') as f:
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
        self.assertEqual(counts, [str(len(parts))] * 2)
        self.assertEqual(self.tests.count('matrix.part'), 2)
        # The developer's guide names the first and the last part, and one to run by hand.
        with io.open(os.path.join(ROOT, 'docs', 'DEVELOPMENT.md'), encoding='utf-8') as f:
            guide = f.read()
        self.assertEqual(re.findall(r'\bpart (\d+) of (\d+)\b', guide), [('1', str(len(parts))), (str(len(parts)), str(len(parts)))])
        self.assertEqual(re.findall(r'--shard=\d+/(\d+)', guide), [str(len(parts))])

    def test_each_part_runs_its_own_share_of_the_suite(self):
        self.assertEqual(len(re.findall(r'^      - run: npx jest --shard=\$\{\{ matrix\.part \}\}/\d+$', self.tests, re.M)), 1)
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


class TheCoverageWorkflow(unittest.TestCase):
    def setUp(self):
        self.ci = read_code()
        self.code = read_code('coverage.yml')
        self.jobs = read_jobs(self.code)

    def test_ci_runs_the_tests_without_coverage(self):
        jobs = read_jobs(self.ci)
        self.assertRegex(jobs['frontend'], r'(?m)^      - run: npx vitest run$')
        for key in ('frontend', 'backend-tests'):
            with self.subTest(job=key):
                self.assertNotIn('coverage', jobs[key].lower())
        self.assertNotIn('--coverage', self.ci)

    def test_it_runs_each_week_and_when_asked_and_at_no_other_time(self):
        triggers = self.code[self.code.index('\non:'):self.code.index('\npermissions:')]
        self.assertEqual(re.findall(r'^  (\w+):', triggers, re.M), ['workflow_dispatch', 'schedule'])
        # One time, on one day of the week.
        self.assertEqual(len(re.findall(r'cron:', triggers)), 1)
        self.assertRegex(triggers, r"(?m)^    - cron: '\d+ \d+ \* \* [0-6]'$")

    def test_it_reads_the_code_and_nothing_more(self):
        self.assertEqual(self.code.count('permissions:'), 1)
        self.assertIn('\npermissions:\n  contents: read\n\njobs:', self.code)
        for word in ('secrets', 'github.token', 'GITHUB_TOKEN', 'write', 'upload-artifact', 'git push', 'docker'):
            with self.subTest(word=word):
                self.assertNotIn(word, self.code)

    def test_each_project_has_one_job_that_runs_its_whole_suite_and_shows_the_table(self):
        suites = {'frontend-coverage': ('npx vitest run --coverage ', 'Frontend'), 'backend-coverage': ('npx jest --coverage ', 'Backend')}
        self.assertEqual(sorted(self.jobs), sorted(suites))
        for key, (command, label) in suites.items():
            with self.subTest(job=key):
                self.assertEqual(self.jobs[key].count(command), 1)
                self.assertNotIn('--shard', self.jobs[key])
                self.assertIn(f'python3 ../scripts/coverage-summary.py {label} coverage/coverage-summary.json >> "$GITHUB_STEP_SUMMARY"', self.jobs[key])
                self.assertRegex(self.jobs[key], r'(?m)^    timeout-minutes: \d+$')

    def test_no_job_of_it_takes_the_name_of_a_check_main_requires(self):
        names = re.findall(r'^    name: (.+)', self.code, re.M)
        self.assertEqual(len(names), len(self.jobs))
        self.assertEqual([name for name in names if name in REQUIRED], [])

    def test_its_actions_runner_and_database_are_the_ones_ci_uses(self):
        for pattern in (r'^\s+(?:- )?uses: (.+)$', r'^    runs-on: (.+)$', r'^        image: (.+)$'):
            with self.subTest(pattern=pattern):
                used = set(re.findall(pattern, self.code, re.M))
                self.assertGreater(len(used), 0)
                self.assertLessEqual(used, set(re.findall(pattern, self.ci, re.M)))


if __name__ == '__main__':
    unittest.main()
