import { createBrowserRouter } from "react-router";
import { RouterProvider } from "react-router/dom";
import { routes } from "@/app/routes";
import { SessionProvider } from "@/app/SessionProvider";
import { Notifications } from "@/ui/overlays";

const router = createBrowserRouter(routes);

export function App() {
  return (
    <SessionProvider>
      <RouterProvider router={router} />
      <Notifications />
    </SessionProvider>
  );
}
