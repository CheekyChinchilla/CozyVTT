"""CI's two image jobs, read from the workflow file.

The production images are built and tried on both kinds of processor the
release publishes for. Each is a job of its own with its own name, so the
checks main requires keep the names they have, and both run the same shared
steps (.github/actions/build-and-smoke), so one cannot be tried less than
the other.

Run with: python3 -m unittest discover -s scripts/tests
"""

import io
import os
import re
import unittest

ROOT = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))


def jobs(text):
    """Each job's block of the workflow, by its key, comment lines left out."""
    code = '\n'.join(line for line in text.split('\n') if not line.lstrip().startswith('#'))
    body = code[code.index('\njobs:') + len('\njobs:'):]
    parts = re.split(r'\n  ([a-z][a-z0-9_-]*):\n', body)
    return dict(zip(parts[1::2], parts[2::2]))


class TheImageJobs(unittest.TestCase):
    def setUp(self):
        with io.open(os.path.join(ROOT, '.github', 'workflows', 'ci.yml'), encoding='utf-8') as f:
            self.jobs = jobs(f.read())
        with io.open(os.path.join(ROOT, '.github', 'actions', 'build-and-smoke', 'action.yml'), encoding='utf-8') as f:
            self.action = f.read()

    def test_the_images_are_tried_on_both_kinds_of_processor(self):
        self.assertRegex(self.jobs['images'], r'\n    runs-on: ubuntu-24\.04\n')
        self.assertIn('images-arm64', self.jobs)
        self.assertRegex(self.jobs['images-arm64'], r'\n    runs-on: ubuntu-24\.04-arm\n')

    def test_each_has_a_name_of_its_own_and_the_first_keeps_its_name(self):
        self.assertIn('    name: Production images, nginx and smoke tests\n', self.jobs['images'])
        self.assertIn('    name: Production images, nginx and smoke tests (arm64)\n', self.jobs['images-arm64'])

    def test_both_run_the_shared_steps_and_nothing_else(self):
        for key in ('images', 'images-arm64'):
            with self.subTest(job=key):
                steps = re.findall(r'^      - (uses|run|name): ?(.*)$', self.jobs[key], re.M)
                self.assertEqual([kind for kind, _ in steps], ['uses', 'uses'])
                self.assertTrue(steps[0][1].startswith('actions/checkout@'))
                self.assertEqual(steps[1][1], './.github/actions/build-and-smoke')
                # Whatever key a step begins with, there are the two.
                self.assertEqual(len(re.findall(r'^      - ', self.jobs[key], re.M)), 2)
                self.assertNotIn('continue-on-error', self.jobs[key])

    def test_neither_can_be_skipped_or_asks_for_more_than_reading_the_code(self):
        for key in ('images', 'images-arm64'):
            with self.subTest(job=key):
                self.assertNotRegex(self.jobs[key], r'\n    (if|needs|permissions|environment):')

    def test_a_failed_run_keeps_each_jobs_browser_report_under_its_own_name(self):
        # Two uploads of one name in a run: the second is refused.
        self.assertIn("name: playwright-report-${{ runner.arch }}", self.action)


if __name__ == '__main__':
    unittest.main()
