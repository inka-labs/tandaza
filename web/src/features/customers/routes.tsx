// The customers area: every address under /customers. The app finds this file by its folder's name.
// A page checks what the signed-in role may do before it asks the API for anything.

import { Route, Routes } from "react-router";
import { NotFoundPage } from "@/ui";
import { CategoriesPage } from "./CategoriesPage";
import { CategoryFormPage } from "./CategoryFormPage";
import { CustomerFormPage } from "./CustomerFormPage";
import { CustomerPage } from "./CustomerPage";
import { CustomersPage } from "./CustomersPage";

export default function CustomersRoutes() {
  return (
    <Routes>
      <Route index element={<CustomersPage />} />
      <Route path="new" element={<CustomerFormPage />} />
      {/* The fixed words come before ":id", so "categories" is never taken for a customer's id. */}
      <Route path="categories" element={<CategoriesPage />} />
      <Route path="categories/new" element={<CategoryFormPage />} />
      <Route path="categories/:id/edit" element={<CategoryFormPage />} />
      <Route path=":id" element={<CustomerPage />} />
      <Route path=":id/edit" element={<CustomerFormPage />} />
      <Route path="*" element={<NotFoundPage />} />
    </Routes>
  );
}
