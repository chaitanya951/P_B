import { redirect } from 'next/navigation';
import { OwnerShell } from '@/components/owner-shell';
import { requireOwner } from '@/lib/server/db';
import { HttpError } from '@/lib/server/http';

export default async function Layout({ children }: { children: React.ReactNode }) {
  try {
    await requireOwner(false);
  } catch (error) {
    if (error instanceof HttpError && error.status === 401) redirect('/owner/login');
    throw error;
  }
  return <OwnerShell>{children}</OwnerShell>;
}
