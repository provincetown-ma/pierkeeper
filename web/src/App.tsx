import { Routes, Route } from "react-router-dom";
import { TenantThemeProvider } from "./tenant/TenantThemeProvider";
import { AuthProvider } from "./auth/AuthProvider";
import { RequireAdmin } from "./auth/guards";
import Home from "./pages/Home";
import Login from "./pages/Login";
import Register from "./pages/Register";
import SetPassword from "./pages/SetPassword";
import RequestReset from "./pages/RequestReset";
import VerifyEmail from "./pages/VerifyEmail";
import AdminUsers from "./pages/AdminUsers";

export default function App() {
  return (
    <TenantThemeProvider>
      <AuthProvider>
        <Routes>
          <Route path="/" element={<Home />} />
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
        </Routes>
      </AuthProvider>
    </TenantThemeProvider>
  );
}
