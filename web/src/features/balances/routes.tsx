// The balances area: every address under /balances. The app finds this file by its folder's name.
// Every page here only reads; none has an action to hide.

import { Route, Routes } from "react-router";
import { NotFoundPage } from "@/ui";
import { BalancesPage } from "./BalancesPage";
import { InvoicesPage } from "./InvoicesPage";
import { StatementPage } from "./StatementPage";

export default function BalancesRoutes() {
  return (
    <Routes>
      <Route index element={<BalancesPage />} />
      {/* The fixed words come before the customer's id. */}
      <Route path="invoices" element={<InvoicesPage />} />
      <Route path="customers/:id" element={<StatementPage />} />
      <Route path="*" element={<NotFoundPage />} />
    </Routes>
  );
}
