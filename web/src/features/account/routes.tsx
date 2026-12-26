// The signed-in person's own account, at /account. It is theirs whatever their role, so it is not
// in the menu and belongs to no section of it: it is reached from the person's block in the bar.

import { Route, Routes } from "react-router";
import { NotFoundPage } from "@/ui";
import { AccountPage } from "./AccountPage";

export default function AccountRoutes() {
  return (
    <Routes>
      <Route index element={<AccountPage />} />
      <Route path="*" element={<NotFoundPage />} />
    </Routes>
  );
}
