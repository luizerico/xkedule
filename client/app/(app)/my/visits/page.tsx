import { redirect } from 'next/navigation';

export default function MyVisitsRedirectPage() {
  redirect('/my/appointments');
}
