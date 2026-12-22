import type { Metadata } from "next";
import { BoardLoader } from "@/components/board/board-loader";

export const metadata: Metadata = { title: "Board", robots: { index: false } };

/** A static shell. Everything about the board is loaded in the browser, which also works offline. */
export default function BoardPage() {
  return <BoardLoader />;
}
