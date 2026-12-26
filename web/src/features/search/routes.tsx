// The search area: one page, /search?q=. The app finds this file by its folder's name.

import { Route, Routes } from "react-router";
import { NotFoundPage } from "@/ui";
import { SearchPage } from "./SearchPage";

export default function SearchRoutes() {
  return (
    <Routes>
      <Route index element={<SearchPage />} />
      <Route path="*" element={<NotFoundPage />} />
    </Routes>
  );
}
