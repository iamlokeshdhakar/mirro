import Link from "next/link";
import { Logo } from "@/components/logo";
import { buttonVariants } from "@/components/ui/button";

export default function LandingPage() {
  return (
    <main className="p-10">
      <Logo />{" "}
      <Link className={buttonVariants()} href="/login">
        Get started
      </Link>
    </main>
  );
}
