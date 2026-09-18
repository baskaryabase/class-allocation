import NextAuth from 'next-auth';
import Credentials from 'next-auth/providers/credentials';
import bcrypt from 'bcryptjs';
import { z } from 'zod';
import { prisma } from './db/client';

const Credential = z.object({ email: z.string().email(), password: z.string().min(1) });

/**
 * TDD 10.1 -- Auth.js with a credentials provider against a bcrypt hash.
 * A single ADMIN role in v1. The env-configured administrator exists so a
 * fresh deployment can be logged into before the seed has run.
 */
export const { handlers, auth, signIn, signOut } = NextAuth({
  session: { strategy: 'jwt' },
  pages: { signIn: '/login' },
  providers: [
    Credentials({
      credentials: { email: { label: 'Email' }, password: { label: 'Password', type: 'password' } },
      authorize: async (raw) => {
        const parsed = Credential.safeParse(raw);
        if (!parsed.success) return null;
        const { email, password } = parsed.data;

        const user = await prisma.user.findUnique({ where: { email: email.toLowerCase() } });
        if (user) {
          return (await bcrypt.compare(password, user.passwordHash))
            ? { id: user.id, email: user.email, name: user.name ?? user.email, role: user.role }
            : null;
        }

        // Bootstrap administrator from the environment (TDD 10.4).
        const bootstrapEmail = process.env.ADMIN_EMAIL?.toLowerCase();
        const bootstrapHash = process.env.ADMIN_PASSWORD_HASH;
        if (bootstrapEmail && bootstrapHash && email.toLowerCase() === bootstrapEmail) {
          return (await bcrypt.compare(password, bootstrapHash))
            ? { id: 'bootstrap-admin', email: bootstrapEmail, name: 'Administrator', role: 'ADMIN' }
            : null;
        }
        return null;
      },
    }),
  ],
  callbacks: {
    jwt({ token, user }) {
      if (user && 'role' in user) token.role = (user as { role?: string }).role ?? 'ADMIN';
      return token;
    },
    session({ session, token }) {
      if (session.user) (session.user as { role?: string }).role = (token.role as string) ?? 'ADMIN';
      return session;
    },
  },
});

export { requireAdmin, UnauthorizedError, type AdminSession } from './authz';
