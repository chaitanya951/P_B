import { notFound } from 'next/navigation';
import { slugSchema } from '@/lib/shop';
import { CustomerUpload } from '@/components/customer-upload';

export default async function Page({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  if (!slugSchema.safeParse(slug).success) notFound();
  return <CustomerUpload slug={slug} />;
}
