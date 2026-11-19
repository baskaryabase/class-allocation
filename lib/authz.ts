/**
 * TDD 10.1 -- the authorisation boundary, deliberately separate from the
 * Auth.js provider wiring in lib/auth.ts.
 *
 * Every Server Action calls requireAdmin() at the top, independently of
 * middleware, which is not a security boundary for direct action invocation.
 * Keeping it here means adding a VIEWER role later is a change at one place,
 * and that the actions can be exercised without loading the whole provider
 * stack.
 */

import { DESKTOP_USER, isDesktop } from './desktop';

export class UnauthorizedError extends Error {
  constructor() {
    super('You must be signed in as an administrator.');
    this.name = 'UnauthorizedError';
  }
}

export type AdminSession = { userId: string; email: string };

export async function requireAdmin(): Promise<AdminSession> {
  if (isDesktop()) return { ...DESKTOP_USER };
  // Imported lazily so that the provider configuration -- and its
  // next-auth/next/server dependencies -- load only where a session is
  // actually being read.
  const { auth } = await import('./auth');
  const session = await auth();
  const user = session?.user;
  const role = (user as { role?: string } | undefined)?.role ?? 'ADMIN';
  if (!user?.email || role !== 'ADMIN') throw new UnauthorizedError();
  return { userId: (user as { id?: string }).id ?? user.email, email: user.email };
}

/** The signed-in user for rendering, or null. Desktop mode is always "signed in". */
export async function currentUser(): Promise<{ email: string } | null> {
  if (isDesktop()) return { email: DESKTOP_USER.email };
  const { auth } = await import('./auth');
  const session = await auth();
  return session?.user?.email ? { email: session.user.email } : null;
}
