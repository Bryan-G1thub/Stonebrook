/** Shared Turbo workspace — all signed-in teammates see the same streams. */
export function turboWorkspaceId() {
  return process.env.NEXT_PUBLIC_TURBO_WORKSPACE_ID || "turbo";
}
