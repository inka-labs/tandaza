import type { Permission, PermissionInfo, RoleRead } from "@/api/generated/model";

/** The permissions grouped as the API describes them, in the order the groups first appear. */
export function groupPermissions(permissions: readonly PermissionInfo[]): [string, PermissionInfo[]][] {
  const groups = new Map<string, PermissionInfo[]>();
  for (const permission of permissions) {
    const group = groups.get(permission.group);
    if (group) group.push(permission);
    else groups.set(permission.group, [permission]);
  }
  return [...groups];
}

/** What a role allows, in the trade's words: the names of the groups it touches. */
export function allowsText(role: RoleRead, permissions: readonly PermissionInfo[]): string {
  if (role.permissions.length === 0) return "Nothing";
  const held = new Set<Permission>(role.permissions);
  if (permissions.length > 0 && permissions.every((one) => held.has(one.code))) return "Everything";
  return groupPermissions(permissions)
    .filter(([, group]) => group.some((one) => held.has(one.code)))
    .map(([name]) => name)
    .join(", ");
}

/** Ticking a permission also ticks what it needs; unticking one also unticks what needs it. */
export function tick(
  chosen: ReadonlySet<Permission>,
  permissions: readonly PermissionInfo[],
  code: Permission,
  on: boolean,
): Set<Permission> {
  const next = new Set(chosen);
  const pending = [code];
  while (pending.length > 0) {
    const current = pending.pop();
    if (current === undefined) break;
    if (on) {
      if (next.has(current)) continue;
      next.add(current);
      for (const needed of permissions.find((one) => one.code === current)?.requires ?? [])
        pending.push(needed);
    } else {
      if (!next.has(current)) continue;
      next.delete(current);
      for (const one of permissions) if (one.requires.includes(current)) pending.push(one.code);
    }
  }
  return next;
}
