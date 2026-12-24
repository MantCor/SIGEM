import { RouterProvider } from "react-router";
import apps from "@/apps";
import { AuthProvider } from "@/core/session";
import { createAppRouter } from "@/core/shell";

const router = createAppRouter(apps);

export default function App() {
  return (
    <AuthProvider>
      <RouterProvider router={router} />
    </AuthProvider>
  );
}
