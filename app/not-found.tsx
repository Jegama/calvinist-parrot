import Link from "next/link";
import { ArrowLeft } from "lucide-react";
import { Button } from "@/components/ui/button";

export default function NotFound() {
  return (
    <main className="mx-auto max-w-xl space-y-6 px-4 py-16 text-center [overflow-wrap:anywhere]">
      <h1 className="font-serif text-3xl font-semibold">We couldn’t find this page.</h1>
      <Button asChild className="h-auto min-h-11 max-w-full whitespace-normal">
        <Link href="/">
          <ArrowLeft aria-hidden="true" />
          Back to chat
        </Link>
      </Button>
    </main>
  );
}
