// The settings area: people and roles. (A person's own account is its own area, at /account.)
// A page checks what the signed-in role may do before it asks the API for anything.

import { Route, Routes } from "react-router";
import { NotFoundPage } from "@/ui";
import { RoleFormPage } from "./RoleFormPage";
import { RolesPage } from "./RolesPage";
import { UserFormPage } from "./UserFormPage";
import { UsersPage } from "./UsersPage";

export default function SettingsRoutes() {
  return (
    <Routes>
      <Route path="users" element={<UsersPage />} />
      <Route path="users/new" element={<UserFormPage />} />
      <Route path="users/:id/edit" element={<UserFormPage />} />
      <Route path="roles" element={<RolesPage />} />
      <Route path="roles/new" element={<RoleFormPage />} />
      <Route path="roles/:id/edit" element={<RoleFormPage />} />
      <Route path="*" element={<NotFoundPage />} />
    </Routes>
  );
}
