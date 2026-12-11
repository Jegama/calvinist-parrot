// app/forgot-password/page.tsx

import { ForgotPasswordForm } from "@/components/ForgotPasswordForm";

export default async function ForgotPasswordPage({ searchParams }: { searchParams: Promise<{ continue?: string }> }) {
  const params = await searchParams;
  return <ForgotPasswordForm shareReturn={params.continue === "share"} />;
}
