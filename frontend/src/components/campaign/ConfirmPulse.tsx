/**
 * A Confirm? state's pulse: a ring round the button, so its label keeps its
 * contrast through the pulse. The button is `relative`, and `ring` is the
 * class of a colour near its fill's.
 */
export function ConfirmPulse({ ring }: { ring: string }) {
  return <span aria-hidden="true" className={`absolute inset-0 rounded ring-2 ${ring} animate-pulse pointer-events-none`} />;
}
