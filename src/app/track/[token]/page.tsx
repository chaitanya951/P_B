import { notFound } from 'next/navigation';
import { TrackRequest } from '@/components/tracking';
import { trackingToken } from '@/lib/requests';
export const metadata = { title: 'Track your request', robots: { index: false, follow: false } };
export default async function Page({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  if (!trackingToken.safeParse(token).success) notFound();
  return <TrackRequest token={token} />;
}
