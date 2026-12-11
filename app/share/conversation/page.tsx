import type { Metadata } from "next";
import { SharedConversation } from "./shared-conversation";
import { sharedConversationText } from "./strings";

export const dynamic = "force-dynamic";
export const metadata: Metadata = {
  title: sharedConversationText.title,
  description: sharedConversationText.introduction,
  robots: { index: false, follow: false, nosnippet: true },
  referrer: "no-referrer",
  openGraph: null,
  twitter: null,
};

export default function SharedPage() {
  return <SharedConversation />;
}
