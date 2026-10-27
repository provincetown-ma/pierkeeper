import { DetailRow } from "../ui/DetailRow";
import { formatAddress } from "./display";

// Contact values remain plain text when missing. A role or account is never inferred here.
export function ContactDetails({ email, phone, addresses = [] }: {
  email?: string | null;
  phone?: string | null;
  addresses?: { key: string; label: string; value: unknown }[];
}) {
  return (
    <dl className="space-y-2 text-sm [&_dt]:text-slate-500 [&_dd]:min-w-0 [&_dd]:wrap-anywhere">
      {email && <DetailRow label="Email" value={<a className="underline" href={`mailto:${email}`}>{email}</a>} />}
      {phone && <DetailRow label="Phone" value={<a className="underline" href={`tel:${phone}`}>{phone}</a>} />}
      {addresses.map((address) => <DetailRow key={address.key} label={address.label} value={formatAddress(address.value)} />)}
    </dl>
  );
}
