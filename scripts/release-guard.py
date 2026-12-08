"""
May this tag publish images, and under which names?

The release workflow (.github/workflows/release.yml) runs when a version tag
is pushed. Before it builds anything it asks this script, which answers one
of three things:

  publish               the image tags to push, `latest` among them;
  publish, no latest    the image tags to push, without `latest`;
  refuse                why, and the workflow stops with nothing published.

The rules, each of which the tests in scripts/tests/test_release_guard.py
hold:

  - The tag is `vX.Y.Z` (a release) or `vX.Y.Z-rc.N` (a release candidate).
    Nothing else publishes.
  - `X.Y.Z` is the version in backend/package.json at the tagged commit.
  - A release's commit is on `main`. A candidate's is on `main` or `dev`.
  - A candidate publishes `X.Y.Z-rc.N` alone: never `latest`, never `X.Y`.
    A candidate of a version already released is refused.
  - A release publishes `X.Y.Z`. It also moves `X.Y` when it is the highest
    release of that line, and `latest` when it is the highest release of all,
    so a fix to an older line never takes `latest`.

Versions are ordered as numbers, so 1.10.0 is above 1.9.0. Tags that are not
`vX.Y.Z` or `vX.Y.Z-rc.N`, the oldest releases' tags without a `v` among them,
are ignored. A branch push never reaches this script: the workflow has no
branch trigger.

In the workflow it reads the facts from git and writes its answer for the
later steps (run from the repository root, with the full history and every
tag fetched):

    python3 scripts/release-guard.py --tag "$GITHUB_REF_NAME"

Standard library only.
"""

import argparse
import collections
import io
import json
import os
import re
import subprocess
import sys

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))

TAG = re.compile(r'^v(\d+)\.(\d+)\.(\d+)(?:-rc\.(\d+))?$')

Decision = collections.namedtuple('Decision', 'publish image_tags latest reason')


def parse(tag):
    """((major, minor, patch), candidate number or None) of a version tag; None for any other tag."""
    m = TAG.match(tag)
    if not m:
        return None
    core = (int(m.group(1)), int(m.group(2)), int(m.group(3)))
    return core, (int(m.group(4)) if m.group(4) is not None else None)


def refuse(reason):
    return Decision(False, (), False, reason)


def decide(tag, package_version, on_main, on_dev, tags):
    """
    What pushing `tag` publishes. `package_version` is backend/package.json's
    at the tagged commit, `on_main` and `on_dev` say whether that commit is in
    the history of each branch, and `tags` is every tag in the repository.
    """
    parsed = parse(tag)
    if parsed is None:
        return refuse(f'{tag} is not a version tag: a release is vX.Y.Z and a release candidate vX.Y.Z-rc.N.')
    core, candidate = parsed
    version = '.'.join(str(n) for n in core)
    if version != package_version:
        return refuse(f'{tag} names version {version}, and backend/package.json at that commit says {package_version}.')

    releases = set()
    for other in tags:
        other_parsed = parse(other)
        if other_parsed is not None and other_parsed[1] is None:
            releases.add(other_parsed[0])

    if candidate is not None:
        if not (on_main or on_dev):
            return refuse(f'The commit {tag} names is on neither dev nor main.')
        if core in releases:
            return refuse(f'{tag} is a candidate of {version}, which is already released as v{version}.')
        return Decision(True, (f'{version}-rc.{candidate}',), False, f'Release candidate {candidate} of {version}: its own tag only.')

    if not on_main:
        return refuse(f'The commit {tag} names is not on main. A release is tagged on main, after the pull request from dev is merged.')

    releases.add(core)
    image_tags = [version]
    if core == max(r for r in releases if r[:2] == core[:2]):
        image_tags.append(f'{core[0]}.{core[1]}')
    latest = core == max(releases)
    if latest:
        image_tags.append('latest')
        return Decision(True, tuple(image_tags), True, f'{version} is the highest release: latest moves to it.')
    highest = '.'.join(str(n) for n in max(releases))
    return Decision(True, tuple(image_tags), False, f'{version} is below the highest release, {highest}: latest stays where it is.')


def git(*args):
    return subprocess.run(('git',) + args, cwd=ROOT, stdout=subprocess.PIPE, stderr=subprocess.DEVNULL, universal_newlines=True)


def on_branch(tag, branch):
    """Whether the commit `tag` names is in the history of origin's `branch`."""
    return git('merge-base', '--is-ancestor', f'{tag}^{{commit}}', f'refs/remotes/origin/{branch}').returncode == 0


def package_version_at(tag):
    shown = git('show', f'{tag}^{{commit}}:backend/package.json')
    if shown.returncode != 0:
        sys.exit(f'release-guard: cannot read backend/package.json at {tag}.')
    return json.loads(shown.stdout)['version']


def main(argv=None):
    parser = argparse.ArgumentParser(description='Decide what a pushed version tag publishes.')
    parser.add_argument('--tag', required=True, help='the pushed tag, such as v1.8.1')
    args = parser.parse_args(argv)

    if parse(args.tag) is None:
        decision = decide(args.tag, '', False, False, ())
    else:
        tags = git('tag', '--list').stdout.split()
        decision = decide(args.tag, package_version_at(args.tag), on_branch(args.tag, 'main'), on_branch(args.tag, 'dev'), tags)

    if not decision.publish:
        print(f'release-guard: refused. {decision.reason}', file=sys.stderr)
        return 1

    print(f'release-guard: {decision.reason}')
    print(f'release-guard: image tags: {" ".join(decision.image_tags)}')
    output = os.environ.get('GITHUB_OUTPUT')
    if output:
        with io.open(output, 'a', encoding='utf-8') as f:
            f.write(f'version={decision.image_tags[0]}\n')
            f.write(f'image_tags={" ".join(decision.image_tags)}\n')
            f.write(f'latest={"true" if decision.latest else "false"}\n')
    return 0


if __name__ == '__main__':
    sys.exit(main())
