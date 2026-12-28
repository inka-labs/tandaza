import type { PermissionInfo } from "@/api/generated/model";

/**
 * The permissions the API describes, in its groups (Sales, Collections, Stock), in the order the
 * groups first appear: how a role's permissions are laid out wherever they are listed.
 */
export function groupPermissions(permissions: readonly PermissionInfo[]): [string, PermissionInfo[]][] {
  const groups = new Map<string, PermissionInfo[]>();
  for (const permission of permissions) {
    const group = groups.get(permission.group);
    if (group) group.push(permission);
    else groups.set(permission.group, [permission]);
  }
  return [...groups];
}
