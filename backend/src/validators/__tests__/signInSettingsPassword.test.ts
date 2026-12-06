import { UpdateSignInSettingsSchema } from '../signInSettings';

describe('the password that confirms a change to the sign-in settings', () => {
  it('is kept as typed, spaces at its ends included, as every other password check takes it', () => {
    const parsed = UpdateSignInSettingsSchema.parse({ currentPassword: '  spaced out  ' });
    expect(parsed.currentPassword).toBe('  spaced out  ');
  });

  it('is still held to a length', () => {
    expect(UpdateSignInSettingsSchema.safeParse({ currentPassword: 'x'.repeat(1025) }).success).toBe(false);
  });
});
