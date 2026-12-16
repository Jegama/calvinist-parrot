import Link from "next/link";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { answersPath } from "@/lib/mcp/auth-return";

export default function RetiredQaPage() {
  return (
    <main className="min-h-[calc(100vh-var(--app-header-height))] px-4 py-12">
      <Card className="mx-auto max-w-xl [overflow-wrap:anywhere]">
        <CardHeader>
          <CardTitle>
            <h1>Counsel of Three has retired</h1>
          </CardTitle>
        </CardHeader>
        <CardContent className="space-y-6">
          <p>Your saved answers are in Profile under Your Previous Questions.</p>
          <div className="flex flex-wrap gap-3">
            <Button asChild className="h-auto min-h-11 whitespace-normal text-center">
              <a href={answersPath}>View previous answers</a>
            </Button>
            <Button asChild variant="outline" className="h-auto min-h-11 whitespace-normal text-center">
              <Link href="/">Open Parrot chat</Link>
            </Button>
          </div>
        </CardContent>
      </Card>
    </main>
  );
}
