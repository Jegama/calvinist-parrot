import { useQuery } from "@tanstack/react-query";
import { z } from "zod";

const annualFields = z.object({
  characterGoal: z.string(),
  characterScripture: z.string().nullable(),
  characterAction: z.string().nullable(),
  competencyGoal: z.string(),
  competencyScripture: z.string().nullable(),
  competencyAction: z.string().nullable(),
  competencyType: z.enum(["PROFESSIONAL", "PERSONAL"]),
  blessingsPlan: z.string().nullable(),
  consequencesPlan: z.string().nullable(),
  themeVerse: z.string().nullable(),
});
export const annualDraft = annualFields.partial();

export type AnnualPlan = z.infer<typeof annualFields> & {
  id: string;
  year: number;
  createdAt: string;
  updatedAt: string;
};

export type AnnualPlans = {
  // A save confirms that year only. A successful GET supplies the full list.
  children: { memberId: string; plans: AnnualPlan[]; receiptOnly?: true }[];
};

export function useMonthlyVisions(userId: string, memberId: string) {
  return useQuery({
    queryKey: ["kids-discipleship", "monthly-vision", memberId],
    queryFn: async () => {
      const response = await fetch(`/api/kids-discipleship/monthly-vision?memberId=${memberId}`);
      if (!response.ok) throw new Error("Failed to fetch monthly visions");
      return response.json();
    },
    enabled: !!userId && !!memberId,
  });
}

export function useAnnualPlans(userId: string, memberId: string) {
  return useQuery({
    queryKey: ["kids-discipleship", "annual-plan", memberId],
    queryFn: async () => {
      const response = await fetch(`/api/kids-discipleship/annual-plan?memberId=${memberId}`);
      if (!response.ok) throw new Error("Failed to fetch annual plans");
      return response.json() as Promise<AnnualPlans>;
    },
    enabled: !!userId && !!memberId,
    networkMode: "always",
    retry: false,
    select: (data) => data.children.find(child => child.memberId === memberId),
  });
}

export function formatMonthLabel(yearMonth: string): string {
  const [year, month] = yearMonth.split("-");
  const date = new Date(parseInt(year), parseInt(month) - 1);
  return date.toLocaleDateString("en-US", { month: "long", year: "numeric" });
}
