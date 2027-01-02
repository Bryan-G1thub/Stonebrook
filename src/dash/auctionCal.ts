import { doc, getDoc, onSnapshot, type Unsubscribe } from "firebase/firestore";
import { inventoryDb } from "@/turbo-inventory/firebase";
import {
  parseAuctionCalJson,
  type AuctionCalStream,
} from "./auctionCalSummary";
import { turboWorkspaceId } from "./workspace";

export type { AuctionCalStream } from "./auctionCalSummary";
export { summarizeAuctionStream } from "./auctionCalSummary";

function metaDoc() {
  return doc(inventoryDb(), "workspaces", turboWorkspaceId());
}

function fromMeta(data: Record<string, unknown> | undefined) {
  const cached = parseAuctionCalJson(data?.auctionCalJson);
  return cached ? cached.sort((a, b) => b.start - a.start) : [];
}

export async function listAuctionCalStreams(): Promise<AuctionCalStream[]> {
  const meta = await getDoc(metaDoc());
  return fromMeta(meta.data() as Record<string, unknown> | undefined);
}

export function watchAuctionCalStreams(
  onData: (streams: AuctionCalStream[]) => void,
  onError?: (error: Error) => void,
): Unsubscribe {
  return onSnapshot(
    metaDoc(),
    (snap) => onData(fromMeta(snap.data() as Record<string, unknown> | undefined)),
    (error) => onError?.(error),
  );
}
