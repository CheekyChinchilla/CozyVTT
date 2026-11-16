/**
 * Why the server refused a package file: each issue's place in the file and
 * its reason, as sent. An empty place is the file as a whole. A place can
 * hold a few characters of a key from the file, so it is shown as text.
 */

import type { PackageIssue } from '@/types/adminGameSystems';
import { ISSUES_SHOWN } from './answers';

export function PackageIssues({ issues }: { issues: readonly PackageIssue[] }) {
  return (
    <div className="space-y-1">
      <ul aria-label="Issues" className="list-disc pl-5 space-y-0.5 text-xs wrap-anywhere">
        {issues.map((issue, index) => (
          <li key={index}>
            <code className="font-mono">{issue.path === '' ? 'The whole file' : issue.path}</code>
            {`: ${issue.reason}`}
          </li>
        ))}
      </ul>
      {issues.length >= ISSUES_SHOWN && (
        <p className="text-xs">The server lists the first {ISSUES_SHOWN} issues it finds; fix these and preview the file again for any others.</p>
      )}
    </div>
  );
}

export default PackageIssues;
