// The payments area: every address under /payments. The app finds this file by its folder's name.
// A page checks what the signed-in role may do before it asks the API for anything.

import { Route, Routes } from "react-router";
import { NotFoundPage } from "@/ui";
import { PaymentFormPage } from "./PaymentFormPage";
import { PaymentPage } from "./PaymentPage";
import { PaymentsPage } from "./PaymentsPage";

export default function PaymentsRoutes() {
  return (
    <Routes>
      <Route index element={<PaymentsPage />} />
      {/* "new" comes before ":id", so it is never taken for a payment's id. */}
      <Route path="new" element={<PaymentFormPage />} />
      <Route path=":id" element={<PaymentPage />} />
      <Route path="*" element={<NotFoundPage />} />
    </Routes>
  );
}
