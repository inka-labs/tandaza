// The route table. Each folder in src/features is one area of the app and serves every path under
// its own name: features/orders serves /orders and everything below it, and `home` serves "/".
// Adding a folder with a routes.tsx adds the area; nothing here needs to change.

import { type ComponentType, lazy } from "react";
import type { RouteObject } from "react-router";
import { PageError, RootError } from "@/app/errors";
import { Gate } from "@/app/Gate";
import { NotFoundPage } from "@/ui";

// Loaded on demand, so opening the app does not download screens the person never visits.
const modules = import.meta.glob<{ default: ComponentType }>("../features/*/routes.tsx");

const features = Object.entries(modules).map(([file, load]) => ({
  name: file.split("/").at(-2) ?? "",
  Component: lazy(load),
}));

export const routes: RouteObject[] = [
  {
    path: "/",
    Component: Gate,
    ErrorBoundary: RootError,
    children: [
      ...features.map(
        ({ name, Component }): RouteObject =>
          name === "home"
            ? { index: true, Component, ErrorBoundary: PageError }
            : { path: `${name}/*`, Component, ErrorBoundary: PageError },
      ),
      { path: "*", Component: NotFoundPage },
    ],
  },
];
