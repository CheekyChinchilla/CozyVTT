/** The address people open this instance at, without a trailing slash. */
export function publicUrl(): string {
  return (process.env.APP_URL || process.env.FRONTEND_URL || 'http://localhost:3000').replace(/\/$/, '');
}
