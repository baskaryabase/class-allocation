import { redirect } from 'next/navigation';
import { AuthError } from 'next-auth';
import { auth, signIn } from '@/lib/auth';
import { isDesktop } from '@/lib/desktop';
import { Button, Card, Field, Input } from '@/components/ui/primitives';

export default async function LoginPage({
  searchParams,
}: {
  searchParams: Promise<{ from?: string; error?: string }>;
}) {
  const params = await searchParams;
  if (isDesktop()) redirect('/');
  const session = await auth();
  if (session?.user) redirect(params.from ?? '/');

  async function login(formData: FormData) {
    'use server';
    const from = (formData.get('from') as string) || '/';
    try {
      await signIn('credentials', {
        email: formData.get('email'),
        password: formData.get('password'),
        redirectTo: from,
      });
    } catch (error) {
      if (error instanceof AuthError) {
        redirect(`/login?error=1&from=${encodeURIComponent(from)}`);
      }
      throw error;
    }
  }

  return (
    <main className="mx-auto flex min-h-screen max-w-sm items-center px-4">
      <Card title="Allocate" description="Sign in to manage the school timetable." className="w-full">
        <form action={login} className="space-y-3 px-4 py-4">
          <input type="hidden" name="from" value={params.from ?? '/'} />
          <Field label="Email" htmlFor="email">
            <Input id="email" name="email" type="email" autoComplete="username" required />
          </Field>
          <Field
            label="Password"
            htmlFor="password"
            error={params.error ? 'Those credentials were not recognised.' : undefined}
          >
            <Input id="password" name="password" type="password" autoComplete="current-password" required />
          </Field>
          <Button type="submit" variant="primary" className="w-full">
            Sign in
          </Button>
        </form>
      </Card>
    </main>
  );
}
