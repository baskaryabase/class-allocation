import { NextResponse } from 'next/server';
import type { NextRequest } from 'next/server';

/**
 * NFR-5 -- no public access. This is a convenience redirect only: every Server
 * Action re-checks the session itself, because middleware is not a security
 * boundary for direct action invocation (TDD 10.1).
 */
export function middleware(request: NextRequest) {
  const token =
    request.cookies.get('authjs.session-token') ?? request.cookies.get('__Secure-authjs.session-token');
  if (token) return NextResponse.next();

  const url = request.nextUrl.clone();
  url.pathname = '/login';
  url.search = `?from=${encodeURIComponent(request.nextUrl.pathname + request.nextUrl.search)}`;
  return NextResponse.redirect(url);
}

export const config = {
  matcher: ['/((?!login|api/auth|_next/static|_next/image|favicon.ico).*)'],
};
