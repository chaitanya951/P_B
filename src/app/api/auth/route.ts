import { authInput } from '@/lib/model';
import { appOrigin } from '@/lib/config';
import { recoveryProof } from '@/lib/server/recovery';
import { equal } from '@/lib/server/tokens';
import { ownerClient, requireOwner } from '@/lib/server/db';
import { body, endpoint, HttpError, json, sameOrigin } from '@/lib/server/http';
import { limit, limitIp } from '@/lib/server/rate';
import { cookies } from 'next/headers';

export function POST(request: Request) {
  return endpoint(async () => {
    sameOrigin(request);
    await limitIp(request, 'auth', 60);
    const input = await body(request, authInput, 4096);
    const { auth } = await ownerClient();
    if ('email' in input) await limit('auth:' + input.action + ':' + input.email.toLowerCase(), 6);

    switch (input.action) {
      case 'register': {
        const { error } = await auth.signUp({
          email: input.email, password: input.password,
          options: { data: { name: input.name }, captchaToken: input.captcha }
        });
        if (error) throw new HttpError(400, 'Registration could not be started. Check your details and retry.');
        return json({ message: 'Check your inbox to verify your email.' });
      }
      case 'login': {
        const { error } = await auth.signInWithPassword({
          email: input.email, password: input.password, options: { captchaToken: input.captcha }
        });
        if (error) throw new HttpError(401, 'Sign-in failed. Check your credentials and email verification.');
        return json({ next: '/owner/dashboard' });
      }
      case 'forgot': {
        const { error } = await auth.resetPasswordForEmail(input.email, {
          redirectTo: appOrigin(), captchaToken: input.captcha
        });
        if (error && !['user_not_found', 'email_not_confirmed'].includes(error.code || '')) {
          throw new HttpError(400, 'We could not start the reset. Please try again shortly.');
        }
        return json({ message: 'If your address is registered, you’ll receive a reset email.' });
      }
      case 'reset': {
        const jar = await cookies();
        const { accessToken } = await requireOwner();
        if (!equal(jar.get('pb-recovery')?.value ?? '', recoveryProof(accessToken))) {
          throw new HttpError(403, 'Open a valid password reset link from your email.');
        }
        const { error } = await auth.updateUser({ password: input.password });
        if (error) throw new HttpError(400, 'Choose a new password and try again.');
        jar.delete('pb-recovery');
        await auth.signOut();
        return json({ next: '/owner/login' });
      }
      case 'logout':
        await auth.signOut({ scope: 'local' });
        return json({ next: '/owner/login' });
    }
  });
}
