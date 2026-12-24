import { createHashRouter, RouterProvider, Navigate } from "react-router";
import MainLayout from "@/Layout/MainLayout";
import { AuthProvider, useAuth } from "@/Context/AuthContext";
import CreatePassword from "@/pages/CreatePassword";
import Login from "@/pages/Login";
import Inicio from "@/pages/Inicio";
import Admin from "@/pages/Admin";
import Metricas from "@/pages/Metricas";
import Supervisor from "@/pages/Supervisor";
import Mantenedor from "@/pages/Mantenedor";
import OrderDetail from "@/pages/OrderDetail";
import TaskDetail from "@/pages/TaskDetail";
import { getHome } from "@/utils/views";


function ProtectedRoute({ children, roles }) {
  const { user, loading } = useAuth();
  if (loading) return null;
  if (!user) return <Navigate to="/login" replace />;
  if (user.hasTemporaryPassword) return <CreatePassword />;
  if (roles && !roles.includes(user.role))
    return <Navigate to={getHome(user.role)} replace />;
  return children;
}

function DefaultRedirect() {
  const { user, loading } = useAuth();
  if (loading) return null;
  if (!user) return <Navigate to="/login" replace />;
  return <Navigate to={getHome(user.role)} replace />;
}

// 1. Declaración de rutas encapsuladas en MainLayout
const router = createHashRouter([
  {
    element: <MainLayout />,
    children: [
      {
        path: "/login",
        element: <Login />,
      },
      {
        path: "/inicio",
        element: (
          <ProtectedRoute roles={["admin"]}>
            <Inicio />
          </ProtectedRoute>
        ),
      },
      {
        path: "/metricas",
        element: (
          <ProtectedRoute roles={["admin", "metricas"]}>
            <Metricas />
          </ProtectedRoute>
        ),
      },
      {
        path: "/admin",
        element: (
          <ProtectedRoute roles={["admin"]}>
            <Admin />
          </ProtectedRoute>
        ),
      },
      {
        path: "/supervisor",
        element: (
          <ProtectedRoute roles={["supervisor"]}>
            <Supervisor />
          </ProtectedRoute>
        ),
      },
      {
        path: "/mantenedor",
        element: (
          <ProtectedRoute roles={["mantenedor"]}>
            <Mantenedor />
          </ProtectedRoute>
        ),
      },
      {
        path: "/mantenedor/orden/:code",
        element: (
          <ProtectedRoute roles={["mantenedor"]}>
            <OrderDetail />
          </ProtectedRoute>
        ),
      },
      {
        path: "/mantenedor/orden/:code/tarea/:taskIndex",
        element: (
          <ProtectedRoute roles={["mantenedor"]}>
            <TaskDetail />
          </ProtectedRoute>
        ),
      },
      {
        path: "*",
        element: <DefaultRedirect />,
      },
    ],
  },
]);

export default function App() {
  return (
    <AuthProvider>
      <RouterProvider router={router} />
    </AuthProvider>
  );
}
