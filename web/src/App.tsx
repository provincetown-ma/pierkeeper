import AdminInventoryRecords from "./pages/AdminInventoryRecords";
import { Routes, Route, Navigate, useLocation, useParams } from "react-router";
import { currentBasePath, useContextSlug } from "./tenant/context";
import { rootAuthHref } from "./auth/safeNext";
import { LeaveFor } from "./auth/LeaveFor";
import { TenantThemeProvider, useTenant } from "./tenant/TenantThemeProvider";
import { AuthProvider, useAuth } from "./auth/AuthProvider";
import { AppLayout } from "./nav/AppLayout";
import { RequireAdmin, RequireAuth, RequirePermission, RequireSuperAdmin } from "./auth/guards";
import { PERMISSION_RECORD_SALES, PERMISSION_SEND_MESSAGES } from "./auth/permissions";
import Harbor from "./pages/Harbor";
import Landing from "./pages/Landing";
import { TownsPage } from "./pages/ChooseMunicipality";
import Region from "./pages/Region";
import Municipalities from "./pages/Municipalities";
import Municipality from "./pages/Municipality";
import PlatformPeople from "./compliance/PlatformPeople";
import ComplianceOverview from "./compliance/ComplianceOverview";
import ProgramPage from "./compliance/ProgramPage";
import EvidencePage from "./compliance/EvidencePage";
import ProvidersPage from "./compliance/ProvidersPage";
import DevicesPage from "./compliance/DevicesPage";
import TrainingPage from "./compliance/TrainingPage";
import OffboardingPage from "./compliance/OffboardingPage";
import IncidentsPage from "./compliance/IncidentsPage";
import MonitoringPage from "./compliance/MonitoringPage";
import TrackerList from "./tracker/TrackerList";
import TrackerNew from "./tracker/TrackerNew";
import TrackerItemPage from "./tracker/TrackerItemPage";
import TrackerApiKeys from "./tracker/TrackerApiKeys";
import TrackerUnsubscribe from "./tracker/TrackerUnsubscribe";
import Login from "./pages/Login";
import Register from "./pages/Register";
import SetPassword from "./pages/SetPassword";
import RequestReset from "./pages/RequestReset";
import VerifyEmail from "./pages/VerifyEmail";
import AdminUsers from "./pages/AdminUsers";
import PersonPage from "./people/PersonPage";
import IssuePermitPage from "./issue/IssuePermitPage";
import SellPage from "./sales/SellPage";
import LogbookPage from "./activity/LogbookPage";
import AdminProducts from "./sales/AdminProducts";
import AdminVessels from "./pages/AdminVessels";
import AdminVesselCreate from "./vessels/AdminVesselCreate";
import AdminAccounting from "./pages/AdminAccounting";
import AdminMessages from "./messages/AdminMessages";
import ComposeMessage from "./messages/ComposeMessage";
import MessageDetail from "./messages/MessageDetail";
import { Inbox, InboxMessagePage } from "./messages/Inbox";
import AdminConsole from "./pages/AdminConsole";
import AdminHarbor from "./pages/AdminHarbor";
import AdminPermitTypes from "./pages/AdminPermitTypes";
import AdminVesselTypes from "./pages/AdminVesselTypes";
import AdminProfileFields from "./pages/AdminProfileFields";
import AdminFinances from "./pages/AdminFinances";
import AdminInventory from "./pages/AdminInventory";
import AdminInventoryTree from "./pages/AdminInventoryTree";
import AdminInventoryImport from "./pages/AdminInventoryImport";
import InvoicePage from "./invoice/InvoicePage";
import CheckoutReturn from "./pages/CheckoutReturn";
import MyProfile from "./pages/MyProfile";
import Apply from "./pages/Apply";
import PublicWaitlist from "./pages/PublicWaitlist";
import Available from "./pages/Available";
import InventoryPage from "./pages/InventoryPage";
import MyApplications from "./pages/MyApplications";
import PermitRecord from "./record/PermitRecord";
import MyVessels from "./pages/MyVessels";
import VesselPage from "./vessels/VesselPage";
import MyInsurance from "./pages/MyInsurance";
import MyPayments from "./payments/MyPayments";

// main.tsx renders App inside tenant/ContextShell: FlashProvider, then a router keyed by the
// town. App holds TenantThemeProvider → AuthProvider → the routes, so a change of town
// remounts all three.

// The root path depends on the context:
//   - in a town ("/<slug>/") it always shows the town's harbor map;
//   - at the root it shows the marketing Landing when signed out, and the map of the towns
//     (Region) when signed in; /explore is the map for everyone. It never redirects anyone: the landing by role applies only at
//     sign-in (auth/landing.ts, Login). The list of municipalities is at /towns.
// RedirectPermit forwards the legacy /account/permits/:id URL to the canonical /permits/:key.
function RedirectPermit() {
  const { id } = useParams<{ id: string }>();
  return <Navigate to={`/permits/${id}`} replace />;
}

// In a town, sign-in is at the root: /provincetown/login goes to /login?next=/provincetown/.
function ToRootAuth({ page }: { page: string }) {
  const { search } = useLocation();
  return <LeaveFor href={rootAuthHref(page, search, currentBasePath())} />;
}

// /explore (`explore`) is the map for everyone. A visitor sees the landing page's map, the content
// slid away; a signed-in person sees the same map as at "/". The same Root serves both paths, so
// a visitor's click on "Explore the harbors" keeps the page, and the map slides into view. In a
// town /explore goes to the town's home.
function Root({ explore = false }: { explore?: boolean }) {
  const tenant = useTenant();
  const { me, loading } = useAuth();
  if (tenant) return explore ? <Navigate to="/" replace /> : <Harbor />;
  if (loading) return null; // avoid flashing Landing before auth resolves
  if (me) return <Region />;
  return <Landing explore={explore} />;
}

export default function App() {
  // The town of this router, or null at the root. In a town the sign-in pages leave for the root.
  const slug = useContextSlug();
  return (
      <TenantThemeProvider>
        <AuthProvider>
          <Routes>
          {/* Every page is framed by the navigation of its area (nav/AppLayout). */}
          <Route element={<AppLayout />}>
          <Route path="/" element={<Root />} />
          <Route path="/explore" element={<Root explore />} />
          <Route path="/towns" element={<TownsPage />} />
          <Route path="/waitlists" element={<PublicWaitlist />} />
          <Route path="/available" element={<Available />} />
          <Route path="/inventory/:slug" element={<InventoryPage />} />
          <Route path="/apply" element={<Apply />} />
          <Route path="/apply/:slug" element={<Apply />} />
          <Route path="/login" element={slug ? <ToRootAuth page="login" /> : <Login />} />
          <Route path="/register" element={slug ? <ToRootAuth page="register" /> : <Register />} />
          <Route path="/set-password" element={slug ? <ToRootAuth page="set-password" /> : <SetPassword />} />
          <Route path="/reset" element={slug ? <ToRootAuth page="reset" /> : <RequestReset />} />
          <Route path="/verify-email" element={slug ? <ToRootAuth page="verify-email" /> : <VerifyEmail />} />
          <Route path="/unsubscribe" element={<TrackerUnsubscribe />} />
          <Route
            path="/admin/users"
            element={
              <RequireAdmin>
                <AdminUsers />
              </RequireAdmin>
            }
          />
          <Route
            path="/admin/users/:id"
            element={
              <RequireAdmin>
                <PersonPage mode="admin" />
              </RequireAdmin>
            }
          />
          <Route
            path="/admin/messages"
            element={
              <RequireAdmin>
                <AdminMessages />
              </RequireAdmin>
            }
          />
          <Route
            path="/admin/messages/new"
            element={
              <RequirePermission permission={PERMISSION_SEND_MESSAGES}>
                <ComposeMessage />
              </RequirePermission>
            }
          />
          <Route
            path="/admin/messages/:id"
            element={
              <RequirePermission permission={PERMISSION_SEND_MESSAGES}>
                <MessageDetail />
              </RequirePermission>
            }
          />
          <Route
            path="/account/messages"
            element={
              <RequireAuth>
                <Inbox />
              </RequireAuth>
            }
          />
          <Route
            path="/account/messages/:id"
            element={
              <RequireAuth>
                <InboxMessagePage />
              </RequireAuth>
            }
          />
          <Route
            path="/admin/accounting"
            element={
              <RequireAdmin>
                <AdminAccounting />
              </RequireAdmin>
            }
          />
          <Route
            path="/admin/vessels"
            element={
              <RequireAdmin>
                <AdminVessels />
              </RequireAdmin>
            }
          />
          <Route path="/admin/vessels/new" element={<RequireAdmin><AdminVesselCreate /></RequireAdmin>} />
          <Route
            path="/admin/vessels/:id"
            element={
              <RequireAdmin>
                <VesselPage mode="admin" />
              </RequireAdmin>
            }
          />
          <Route
            path="/admin/permits"
            element={
              <RequireAdmin>
                <AdminConsole />
              </RequireAdmin>
            }
          />
          <Route
            path="/admin/issue"
            element={
              <RequireAdmin>
                <IssuePermitPage />
              </RequireAdmin>
            }
          />
          <Route
            path="/admin/sell"
            element={
              <RequirePermission permission={PERMISSION_RECORD_SALES}>
                <SellPage />
              </RequirePermission>
            }
          />
          <Route
            path="/admin/activity"
            element={
              <RequireAdmin>
                <LogbookPage />
              </RequireAdmin>
            }
          />
          <Route
            path="/admin/products"
            element={
              <RequireAdmin>
                <AdminProducts />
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
            path="/admin/permit-types"
            element={
              <RequireAdmin>
                <AdminPermitTypes />
              </RequireAdmin>
            }
          />
          <Route
            path="/admin/permit-types/:slug"
            element={
              <RequireAdmin>
                <AdminPermitTypes />
              </RequireAdmin>
            }
          />
          <Route
            path="/admin/vessel-types"
            element={
              <RequireAdmin>
                <AdminVesselTypes />
              </RequireAdmin>
            }
          />
          <Route
            path="/admin/vessel-types/:slug"
            element={
              <RequireAdmin>
                <AdminVesselTypes />
              </RequireAdmin>
            }
          />
          <Route
            path="/admin/profile-fields"
            element={
              <RequireAdmin>
                <AdminProfileFields />
              </RequireAdmin>
            }
          />
          <Route path="/admin/inventory-records/:rootId" element={<RequireAdmin><AdminInventoryRecords /></RequireAdmin>} />
          <Route
            path="/admin/inventory"
            element={
              <RequireAdmin>
                <AdminInventory />
              </RequireAdmin>
            }
          />
          <Route
            path="/admin/inventory/import"
            element={
              <RequireAdmin>
                <AdminInventoryImport />
              </RequireAdmin>
            }
          />
          <Route
            path="/admin/inventory/:slug"
            element={
              <RequireAdmin>
                <AdminInventoryTree />
              </RequireAdmin>
            }
          />
          <Route
            path="/admin/finances"
            element={
              <RequireAdmin>
                <AdminFinances />
              </RequireAdmin>
            }
          />
          <Route
            path="/invoices/:id"
            element={
              <RequireAuth>
                <InvoicePage mode="personal" />
              </RequireAuth>
            }
          />
          <Route
            path="/checkout/return"
            element={
              <RequireAuth allowPurchaseToken>
                <CheckoutReturn />
              </RequireAuth>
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
            path="/account"
            element={
              <RequireAuth>
                <PersonPage mode="personal" />
              </RequireAuth>
            }
          />
          <Route
            path="/account/profile"
            element={
              <RequireAuth>
                <MyProfile />
              </RequireAuth>
            }
          />
          <Route
            path="/account/vessels"
            element={
              <RequireAuth>
                <MyVessels />
              </RequireAuth>
            }
          />
          <Route
            path="/account/vessels/:id"
            element={
              <RequireAuth>
                <VesselPage mode="personal" />
              </RequireAuth>
            }
          />
          <Route
            path="/account/payments"
            element={
              <RequireAuth>
                <MyPayments />
              </RequireAuth>
            }
          />
          <Route
            path="/account/insurance"
            element={
              <RequireAuth>
                <MyInsurance />
              </RequireAuth>
            }
          />
          <Route
            path="/permits/:key"
            element={
              <RequireAuth>
                <PermitRecord mode="personal" />
              </RequireAuth>
            }
          />
          {/* The same record, from the admin side: always the admin record page. */}
          <Route
            path="/admin/permits/:key"
            element={
              <RequireAdmin>
                <PermitRecord mode="admin" />
              </RequireAdmin>
            }
          />
          {/* The same invoice, from the admin side: read-only, no payment controls. */}
          <Route
            path="/admin/invoices/:id"
            element={
              <RequireAdmin>
                <InvoicePage mode="admin" />
              </RequireAdmin>
            }
          />
          {/* Legacy boater permit URL → the canonical show page (keeps old email CTAs working). */}
          <Route path="/account/permits/:id" element={<RedirectPermit />} />
          {/* Legacy queue URL → the console's Queue tab (keeps email/nav links + bookmarks working). */}
          <Route path="/admin/applications" element={<Navigate to="/admin/permits?tab=queue" replace />} />
          <Route
            path="/admin/applications/:id"
            element={
              <RequireAdmin>
                <PermitRecord mode="admin" />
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
            path="/admin/municipalities/:slug"
            element={
              <RequireSuperAdmin>
                <Municipality />
              </RequireSuperAdmin>
            }
          />
          <Route path="/admin/platform/people" element={<RequireSuperAdmin><PlatformPeople /></RequireSuperAdmin>} />
          <Route path="/admin/compliance" element={<RequireSuperAdmin><ComplianceOverview /></RequireSuperAdmin>} />
          <Route path="/admin/compliance/program" element={<RequireSuperAdmin><ProgramPage /></RequireSuperAdmin>} />
          <Route path="/admin/compliance/evidence" element={<RequireSuperAdmin><EvidencePage /></RequireSuperAdmin>} />
          <Route path="/admin/compliance/providers" element={<RequireSuperAdmin><ProvidersPage /></RequireSuperAdmin>} />
          <Route path="/admin/compliance/devices" element={<RequireSuperAdmin><DevicesPage /></RequireSuperAdmin>} />
          <Route path="/admin/compliance/training" element={<RequireSuperAdmin><TrainingPage /></RequireSuperAdmin>} />
          <Route path="/admin/compliance/offboarding" element={<RequireSuperAdmin><OffboardingPage /></RequireSuperAdmin>} />
          <Route path="/admin/compliance/incidents" element={<RequireSuperAdmin><IncidentsPage /></RequireSuperAdmin>} />
          <Route path="/admin/compliance/monitoring" element={<RequireSuperAdmin><MonitoringPage /></RequireSuperAdmin>} />
          <Route path="/admin/tracker" element={<RequireSuperAdmin><TrackerList /></RequireSuperAdmin>} />
          <Route path="/admin/tracker/new" element={<RequireSuperAdmin><TrackerNew /></RequireSuperAdmin>} />
          <Route path="/admin/tracker/api-keys" element={<RequireSuperAdmin><TrackerApiKeys /></RequireSuperAdmin>} />
          <Route path="/admin/tracker/:number" element={<RequireSuperAdmin><TrackerItemPage /></RequireSuperAdmin>} />
          </Route>
          </Routes>
        </AuthProvider>
      </TenantThemeProvider>
  );
}
