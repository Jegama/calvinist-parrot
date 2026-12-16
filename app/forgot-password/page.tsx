// app/forgot-password/page.tsx

import { ForgotPasswordForm } from "@/components/ForgotPasswordForm";
import { authContinuation } from "@/lib/mcp/auth-return";

export default async function ForgotPasswordPage({ searchParams }: { searchParams: Promise<{ continue?: string }> }) {
  const params = await searchParams;
  return <ForgotPasswordForm continuation={authContinuation(params.continue)} />;
}
