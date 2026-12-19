import { AuthForm } from '@/components/auth-form';
export default async function Page({ searchParams }: { searchParams: Promise<{ link?: string }> }) {
  return <AuthForm action="login" expired={(await searchParams).link === 'expired'} />;
}
