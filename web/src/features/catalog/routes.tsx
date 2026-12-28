// The catalog area: every address under /catalog. The app finds this file by its folder's name.
// A page checks what the signed-in role may do before it asks the API for anything.

import { Navigate, Route, Routes } from "react-router";
import { NotFoundPage } from "@/ui";
import { CategoriesPage } from "./CategoriesPage";
import { CategoryFormPage } from "./CategoryFormPage";
import { PriceListFormPage } from "./PriceListFormPage";
import { PriceListPage } from "./PriceListPage";
import { PriceListsPage } from "./PriceListsPage";
import { ProductFormPage } from "./ProductFormPage";
import { ProductPage } from "./ProductPage";
import { ProductsPage } from "./ProductsPage";

export default function CatalogRoutes() {
  return (
    <Routes>
      <Route index element={<Navigate to="products" replace />} />
      {/* The fixed words come before ":id", so "new" is never taken for a record's id. */}
      <Route path="products" element={<ProductsPage />} />
      <Route path="products/new" element={<ProductFormPage />} />
      <Route path="products/:id" element={<ProductPage />} />
      <Route path="categories" element={<CategoriesPage />} />
      <Route path="categories/new" element={<CategoryFormPage />} />
      <Route path="categories/:id/edit" element={<CategoryFormPage />} />
      <Route path="price-lists" element={<PriceListsPage />} />
      <Route path="price-lists/new" element={<PriceListFormPage />} />
      <Route path="price-lists/:id" element={<PriceListPage />} />
      <Route path="*" element={<NotFoundPage />} />
    </Routes>
  );
}
