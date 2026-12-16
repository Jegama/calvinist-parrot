import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { renderToStaticMarkup } from "react-dom/server";
import { JSDOM } from "jsdom";
import { expect, it, vi } from "vitest";
import { SermonEvaluationDetailFeature } from "@/components/sermon-evaluation/detail-shell";
import { SermonEvaluationFeature } from "@/components/sermon-evaluation/feature-shell";

vi.mock("next/navigation", () => ({ useRouter: () => ({}) }));
vi.mock("@/hooks/use-auth", () => ({
  useAuth: () => ({ user: { $id: "reader" }, loading: false }),
}));

it.each(["dashboard", "report"])("offers the same private beta request on the restricted %s", page => {
  const client = new QueryClient();
  client.setQueryData(["sermon-evaluations", "capabilities"], { hasAccess: false });
  const html = renderToStaticMarkup(
    <QueryClientProvider client={client}>
      {page === "report" ? <SermonEvaluationDetailFeature evaluationId="sample" /> : <SermonEvaluationFeature />}
    </QueryClientProvider>,
  );
  const fragment = JSDOM.fragment(html);
  expect(fragment.textContent).toContain("Sermon Evaluation is in private beta");
  expect(fragment.textContent).not.toMatch(/server-managed|evaluator label/);
  const email = fragment.querySelector('a[href^="mailto:"]');
  expect(email?.textContent).toContain("Request access");
  expect(email?.getAttribute("href")).toBe("mailto:contact@calvinistparrotministries.org?subject=Sermon%20Evaluation%20beta%20access");
  if (page === "report") {
    expect(fragment.querySelector('a[href="/sermon-evaluation"]')?.textContent).toBe("Back to dashboard");
  }
});
