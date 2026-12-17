import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import type { ChurchListItem } from "@/types/church";
import { statusLabels } from "./directory-summary";

const badges = {
  historic_reformed: {
    style: "status--confessional",
    description: "This church publicly subscribes to a historic Reformed confession.",
  },
  recommended: {
    style: "status--recommended",
    description: "We can commend this church based on essentials affirmed on its site.",
  },
  biblically_sound_with_differences: {
    style: "status--info",
    description: "Affirms essentials but differs on secondary positions or Reformed identity.",
  },
  limited_information: {
    style: "status--warning",
    description: "We found too little information to confirm the church’s beliefs. Ask the church for clarification.",
  },
  not_endorsed: {
    style: "status--danger",
    description: "We cannot endorse this church based on its published beliefs.",
  },
};

export function ChurchStatusBadges({ status, confessionAdopted }: Pick<ChurchListItem, "status" | "confessionAdopted">) {
  // An adopted confession replaces only the generic recommendation. Keep any cautions first.
  const visible: (keyof typeof badges)[] = [];
  if (status && !(confessionAdopted && status === "recommended")) visible.push(status);
  if (confessionAdopted) visible.push("historic_reformed");

  return visible.map(key => (
    <Tooltip key={key}>
      <TooltipTrigger asChild>
        <span data-church-badge className={`max-w-full rounded-full px-3 py-1 text-center font-medium wrap-anywhere ${badges[key].style}`}>
          {statusLabels[key]}
        </span>
      </TooltipTrigger>
      <TooltipContent side="bottom" className="max-w-xs">{badges[key].description}</TooltipContent>
    </Tooltip>
  ));
}
