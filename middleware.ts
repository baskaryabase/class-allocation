import { NextResponse } from 'next/server';
import type { NextRequest } from 'next/server';
import { DESKTOP_COOKIE, desktopToken } from '@/lib/desktop';

/**
 * NFR-5 -- no public access. This is a convenience redirect only: every Server
 * Action re-checks the session itself, because middleware is not a security
 * boundary for direct action invocation (TDD 10.1).
 *
 * In desktop mode (lib/desktop.ts) there is no login: the request must carry
 * the per-launch token the Electron shell put in its window's cookies.
 */
export function middleware(request: NextRequest) {
  const desktop = desktopToken();
  if (desktop) {
    return request.cookies.get(DESKTOP_COOKIE)?.value === desktop
      ? NextResponse.next()
      : new NextResponse('Forbidden', { status: 403 });
  }

  const token =
    request.cookies.get('authjs.session-token') ?? request.cookies.get('__Secure-authjs.session-token');
  if (token) return NextResponse.next();

  const url = request.nextUrl.clone();
  url.pathname = '/login';
  url.search = `?from=${encodeURIComponent(request.nextUrl.pathname + request.nextUrl.search)}`;
  return NextResponse.redirect(url);
}

export const config = {
  // The login page and Auth.js routes sit outside the guard in every mode. In
  // desktop mode the login page just redirects to '/', which is guarded.
  matcher: ['/((?!login|api/auth|_next/static|_next/image|favicon.ico).*)'],
};
