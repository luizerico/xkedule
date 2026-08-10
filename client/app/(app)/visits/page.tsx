import { redirect } from 'next/navigation';

export default function VisitsRedirectPage() {
  redirect('/appointments');
}
