/**
 * Desktop (Electron) mode.
 *
 * The packaged app runs this Next server on 127.0.0.1 for one person on one
 * computer, so there is no login. Instead the Electron shell generates a random
 * token per launch, hands it to this process in ALLOCATE_DESKTOP_TOKEN and to
 * its own window as a cookie; middleware refuses any request without it. That
 * keeps other programs, and web pages in other browsers, from driving the
 * server just because they can reach the port.
 *
 * Unset (every web deployment, tests, `next dev`), nothing here changes.
 */
export const DESKTOP_COOKIE = 'allocate_desktop';

export const desktopToken = (): string | null => process.env.ALLOCATE_DESKTOP_TOKEN || null;

export const isDesktop = (): boolean => desktopToken() !== null;

export const DESKTOP_USER = { userId: 'desktop-user', email: 'This computer' } as const;
