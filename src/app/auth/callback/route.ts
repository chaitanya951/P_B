import { cookies } from 'next/headers';
import { z } from 'zod';
import { appOrigin } from '@/lib/config';
import { recoveryProof } from '@/lib/server/recovery';
import { ownerClient } from '@/lib/server/db';
import { endpoint } from '@/lib/server/http';
import { limitIp } from '@/lib/server/rate';

const query = z.object({ token_hash: z.string().regex(/^[A-Za-z0-9_-]{32,128}$/), type: z.enum(['email', 'recovery']) });

export function GET(request: Request) {
  return endpoint(async () => {
    await limitIp(request, 'confirm', 20);
    const input = query.safeParse(Object.fromEntries(new URL(request.url).searchParams));
    const login = new URL('/owner/login?link=expired', appOrigin());
    const code = new URL(request.url).searchParams.get('code');
    if (code && code.length <= 512) {
      const client = await ownerClient();
      const { data, error } = await client.auth.exchangeCodeForSession(code);
      if (error || !data.user || !data.session) return Response.redirect(new URL('/owner/login', appOrigin()), 303);
      const isRecovery = 'redirectType' in data && data.redirectType === 'recovery';
      if (isRecovery) (await cookies()).set('pb-recovery', recoveryProof(data.session.access_token), { httpOnly: true, sameSite: 'lax', secure: appOrigin().startsWith('https:'), path: '/', maxAge: 600 });
      return Response.redirect(new URL(isRecovery ? '/owner/reset-password' : '/owner/dashboard', appOrigin()), 303);
    }
    
    if (!input.success) return Response.redirect(login, 303);
    const client = await ownerClient();
    const { data, error } = await client.auth.verifyOtp(input.data);
    if (error || !data.user || !data.session) return Response.redirect(login, 303);
    if (input.data.type === 'recovery') {
      (await cookies()).set('pb-recovery', recoveryProof(data.session.access_token), {
        httpOnly: true, sameSite: 'lax', secure: appOrigin().startsWith('https:'), path: '/', maxAge: 600
      });
    }
    const path = input.data.type === 'recovery' ? '/owner/reset-password' : '/owner/dashboard';
    return Response.redirect(new URL(path, appOrigin()), 303);
  });
}
