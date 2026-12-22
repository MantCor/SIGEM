import { createHashRouter, RouterProvider, Navigate } from "react-router";
import MainLayout from "@/Layout/MainLayout";
import { AuthProvider, useAuth } from "@/Context/AuthContext";
import Login from "@/pages/Login";
import Admin from "@/pages/Admin";
import Supervisor from "@/pages/Supervisor";
import Mantenedor from "@/pages/Mantenedor";
import OrderDetail from "@/pages/OrderDetail";
import TaskDetail from "@/pages/TaskDetail";


function ProtectedRoute({ children, roles }) {
  const { user, loading } = useAuth();
  if (loading) return null;
  if (!user) return <Navigate to="/login" replace />;
  if (roles && !roles.includes(user.role))
    return <Navigate to="/login" replace />;
  return children;
}

function DefaultRedirect() {
  const { user, loading } = useAuth();
  if (loading) return null;
  if (!user) return <Navigate to="/login" replace />;
  if (user.role === "admin") return <Navigate to="/admin" replace />;
  if (user.role === "supervisor") return <Navigate to="/supervisor" replace />;
  if (user.role === "mantenedor") return <Navigate to="/mantenedor" replace />;
  return <Navigate to="/login" replace />;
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
