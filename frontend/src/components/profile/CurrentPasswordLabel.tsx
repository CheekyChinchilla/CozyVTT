/**
 * The label above CurrentPasswordInput. An account the sign-in provider
 * signs in has no password and confirms at the provider, so its label
 * says that; any other account reads the wording given.
 */

import type { LabelHTMLAttributes } from 'react';
import { useAuth } from '@/contexts/AuthContext';

export default function CurrentPasswordLabel({ children, ...label }: LabelHTMLAttributes<HTMLLabelElement>) {
  const { user } = useAuth();
  return <label {...label}>{user?.hasPassword === false ? 'Confirm it is you' : children}</label>;
}
