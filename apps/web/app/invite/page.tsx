import type { Metadata } from "next";
import { AcceptInvite } from "@/components/accept-invite";

export const metadata: Metadata = { title: "Invitation", robots: { index: false } };

export default function InvitePage() {
  return <AcceptInvite />;
}
