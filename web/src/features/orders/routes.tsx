// The orders area: every address under /orders. The app finds this file by its folder's name.

import { Route, Routes } from "react-router";
import { NotFoundPage } from "@/ui";
import { NewSalePage } from "./NewSalePage";
import { OrderPage } from "./OrderPage";
import { OrdersPage } from "./OrdersPage";

export default function OrdersRoutes() {
  return (
    <Routes>
      <Route index element={<OrdersPage />} />
      {/* "new" comes before ":id", so it is never taken for an order's id. */}
      <Route path="new" element={<NewSalePage />} />
      <Route path=":id" element={<OrderPage />} />
      <Route path="*" element={<NotFoundPage />} />
    </Routes>
  );
}
