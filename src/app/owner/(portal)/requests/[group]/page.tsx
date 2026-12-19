import { notFound } from 'next/navigation';
import { RequestList } from '@/components/owner-requests';
import { groupSchema } from '@/lib/requests';
export default async function Page({ params }: { params: Promise<{ group: string }> }) {
  const group = groupSchema.safeParse((await params).group);
  if (!group.success) notFound();
  return <RequestList group={group.data} />;
}
