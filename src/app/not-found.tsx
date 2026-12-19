import { CustomerShell } from '@/components/customer-shell';

export default function NotFound() {
  return <CustomerShell><div className="panel empty"><h1 className="text-2xl font-bold">Link unavailable</h1>
    <p>Check your tracking link or scan the shop’s current QR code.</p></div></CustomerShell>;
}
