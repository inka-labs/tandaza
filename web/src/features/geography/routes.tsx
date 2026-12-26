// The geography area: every address under /geography. The app finds this file by its folder's name.
// A page checks what the signed-in role may do before it asks the API for anything.

import { Route, Routes } from "react-router";
import { NotFoundPage } from "@/ui";
import { GeographyPage } from "./GeographyPage";
import { RegionFormPage } from "./RegionFormPage";
import { RouteFormPage } from "./RouteFormPage";
import { TerritoryFormPage } from "./TerritoryFormPage";

export default function GeographyRoutes() {
  return (
    <Routes>
      <Route index element={<GeographyPage />} />
      <Route path="regions/new" element={<RegionFormPage />} />
      <Route path="regions/:id/edit" element={<RegionFormPage />} />
      <Route path="territories/new" element={<TerritoryFormPage />} />
      <Route path="territories/:id/edit" element={<TerritoryFormPage />} />
      <Route path="routes/new" element={<RouteFormPage />} />
      <Route path="routes/:id/edit" element={<RouteFormPage />} />
      <Route path="*" element={<NotFoundPage />} />
    </Routes>
  );
}
