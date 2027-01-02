import { turboWorkspaceId } from "@/dash/workspace";
import {
  cleanHostName,
  closeOpenShifts,
  parseHostList,
  parseHostShifts,
  startHostShift,
  swapHostShift,
  type HostShift,
  type StreamHost,
} from "@/dash/streamHosts";
import { adminDb } from "./admin";

function metaRef() {
  return adminDb().doc(`workspaces/${turboWorkspaceId()}`);
}

function newHostId() {
  return `h${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
}

export async function listStreamHosts(): Promise<StreamHost[]> {
  const snap = await metaRef().get();
  return parseHostList(snap.data()?.streamHostsJson);
}

export async function addStreamHost(name: string): Promise<StreamHost> {
  const cleaned = cleanHostName(name);
  if (!cleaned) throw new Error("Enter a streamer name.");
  const hosts = await listStreamHosts();
  const existing = hosts.find(
    (host) => host.name.toLowerCase() === cleaned.toLowerCase(),
  );
  if (existing) return existing;
  const host = { id: newHostId(), name: cleaned };
  await metaRef().set(
    {
      streamHostsJson: JSON.stringify([...hosts, host]),
      updatedAt: Date.now(),
    },
    { merge: true },
  );
  return host;
}

export async function requireStreamHost(hostId: string | null | undefined) {
  const id = typeof hostId === "string" ? hostId.trim() : "";
  if (!id) throw new Error("Pick a streamer.");
  const hosts = await listStreamHosts();
  const host = hosts.find((item) => item.id === id);
  if (!host) throw new Error("Pick a streamer.");
  return host;
}

export function shiftsFromData(data: Record<string, unknown> | undefined) {
  return parseHostShifts(data?.hostsJson);
}

export function startShifts(host: StreamHost, start: number): HostShift[] {
  return startHostShift([], host, start);
}

export function swapShifts(
  shifts: HostShift[],
  host: StreamHost,
  at: number,
  streamStart: number,
) {
  return swapHostShift(shifts, host, at, streamStart);
}

export function endShifts(shifts: HostShift[], at: number) {
  return closeOpenShifts(shifts, at);
}
