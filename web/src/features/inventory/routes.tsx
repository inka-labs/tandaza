// The inventory area: every address under /inventory. The app finds this file by its folder's name.
// A page checks what the signed-in role may do before it asks the API for anything.

import { Navigate, Route, Routes } from "react-router";
import { NotFoundPage } from "@/ui";
import { BalancesPage } from "./BalancesPage";
import { EntriesPage } from "./EntriesPage";
import { MovementPage } from "./MovementPage";
import { ReceivePage } from "./ReceivePage";
import { TransferPage } from "./TransferPage";
import { WarehouseFormPage } from "./WarehouseFormPage";
import { WarehousesPage } from "./WarehousesPage";

export default function InventoryRoutes() {
  return (
    <Routes>
      <Route index element={<Navigate to="balances" replace />} />
      <Route path="balances" element={<BalancesPage />} />
      <Route path="movement" element={<MovementPage />} />
      <Route path="entries" element={<EntriesPage />} />
      <Route path="warehouses" element={<WarehousesPage />} />
      <Route path="warehouses/new" element={<WarehouseFormPage />} />
      <Route path="warehouses/:id/edit" element={<WarehouseFormPage />} />
      <Route path="receive" element={<ReceivePage />} />
      <Route path="transfer" element={<TransferPage />} />
      <Route path="*" element={<NotFoundPage />} />
    </Routes>
  );
}
