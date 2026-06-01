import { Routes, Route } from "react-router-dom";
import { TenantThemeProvider } from "./tenant/TenantThemeProvider";
import Home from "./pages/Home";

export default function App() {
  return (
    <TenantThemeProvider>
      <Routes>
        <Route path="/" element={<Home />} />
      </Routes>
    </TenantThemeProvider>
  );
}
