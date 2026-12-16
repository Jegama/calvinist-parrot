import Link from "next/link";
import { LockKeyhole, Mail } from "lucide-react";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader } from "@/components/ui/card";

export function SermonBetaNotice({ report = false }: { report?: boolean }) {
  const Heading = report ? "h1" : "h2";
  return (
    <Card className="mx-auto max-w-2xl [overflow-wrap:anywhere]">
      <CardHeader className="text-center">
        <div className="mx-auto mb-3 rounded-full bg-muted p-3 text-muted-foreground">
          <LockKeyhole className="h-6 w-6" />
        </div>
        <Heading className="font-serif text-2xl font-semibold">Sermon Evaluation is in private beta</Heading>
        <CardDescription className="mx-auto max-w-lg text-foreground/80">
          Your account is working normally. We&apos;re opening this feature to a limited group while we refine the experience.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        <div className="rounded-lg border border-border bg-muted/30 p-4">
          <h3 className="font-medium text-foreground">Would you like access?</h3>
          <p className="mt-1 text-sm text-foreground/80">
            Email our ministry team from the address associated with your Calvinist Parrot account. We&apos;ll follow up with availability and next steps.
          </p>
          <Button asChild className="mt-4 h-auto min-h-11 w-full whitespace-normal text-center sm:w-auto">
            <a href="mailto:contact@calvinistparrotministries.org?subject=Sermon%20Evaluation%20beta%20access">
              <Mail />
              Request access by email
            </a>
          </Button>
          <p className="mt-3 wrap-break-word text-xs text-foreground/80">
            contact@calvinistparrotministries.org
          </p>
        </div>
        <Alert>
          <AlertTitle>Already approved?</AlertTitle>
          <AlertDescription>
            Sign out and back in, then return to this page to refresh your access. If you still can&apos;t enter, email us so we can check your account.
          </AlertDescription>
        </Alert>
        {report && (
          <Button variant="outline" asChild className="h-auto min-h-11 w-full whitespace-normal text-center sm:w-auto">
            <Link href="/sermon-evaluation">Back to dashboard</Link>
          </Button>
        )}
      </CardContent>
    </Card>
  );
}
