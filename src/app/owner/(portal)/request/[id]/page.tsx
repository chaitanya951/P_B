import { notFound } from 'next/navigation';
import { OwnerRequestDetail } from '@/components/owner-requests';
import { uuid } from '@/lib/model';
export default async function Page({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!uuid.safeParse(id).success) notFound();
  return <OwnerRequestDetail id={id} />;
}
