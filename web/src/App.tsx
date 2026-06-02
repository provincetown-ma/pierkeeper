import { Routes, Route } from "react-router-dom";
import { TenantThemeProvider, useTenant } from "./tenant/TenantThemeProvider";
import { AuthProvider } from "./auth/AuthProvider";
import { RequireAdmin, RequireAuth, RequireSuperAdmin } from "./auth/guards";
import Harbor from "./pages/Harbor";
import Landing from "./pages/Landing";
import Municipalities from "./pages/Municipalities";
import Municipality from "./pages/Municipality";
import Login from "./pages/Login";
import Register from "./pages/Register";
import SetPassword from "./pages/SetPassword";
import RequestReset from "./pages/RequestReset";
import VerifyEmail from "./pages/VerifyEmail";
import AdminUsers from "./pages/AdminUsers";
import AdminHarbor from "./pages/AdminHarbor";
import MyApplications from "./pages/MyApplications";
import AdminApplications from "./pages/AdminApplications";

// The root path depends on host context: the platform apex (no tenant resolves)
// shows the product Landing page; a municipality host shows its harbor map.
function Root() {
  const tenant = useTenant();
  return tenant ? <Harbor /> : <Landing />;
}

export default function App() {
  return (
    <TenantThemeProvider>
      <AuthProvider>
        <Routes>
          <Route path="/" element={<Root />} />
          <Route path="/login" element={<Login />} />
          <Route path="/register" element={<Register />} />
          <Route path="/set-password" element={<SetPassword />} />
          <Route path="/reset" element={<RequestReset />} />
          <Route path="/verify-email" element={<VerifyEmail />} />
          <Route
            path="/admin/users"
            element={
              <RequireAdmin>
                <AdminUsers />
              </RequireAdmin>
            }
          />
          <Route
            path="/admin/harbor"
            element={
              <RequireAdmin>
                <AdminHarbor />
              </RequireAdmin>
            }
          />
          <Route
            path="/applications"
            element={
              <RequireAuth>
                <MyApplications />
              </RequireAuth>
            }
          />
          <Route
            path="/admin/applications"
            element={
              <RequireAdmin>
                <AdminApplications />
              </RequireAdmin>
            }
          />
          <Route
            path="/admin/municipalities"
            element={
              <RequireSuperAdmin>
                <Municipalities />
              </RequireSuperAdmin>
            }
          />
          <Route
            path="/admin/municipalities/:id"
            element={
              <RequireSuperAdmin>
                <Municipality />
              </RequireSuperAdmin>
            }
          />
        </Routes>
      </AuthProvider>
    </TenantThemeProvider>
  );
}
