import { StrictMode, type ReactNode } from "react";
import { createRoot } from "react-dom/client";
import { BrowserRouter, Navigate, Route, Routes } from "react-router-dom";
import { registerSW } from "virtual:pwa-register";
import { AuthProvider, homeFor, useAuth } from "./auth";
import { BrandingProvider } from "./branding";
import Layout from "./components/Layout";
import { Spinner, ToastProvider } from "./components/ui";
import "./index.css";
import Account from "./pages/Account";
import Audit from "./pages/Audit";
import Customers from "./pages/Customers";
import Dashboard from "./pages/Dashboard";
import InspectionReview from "./pages/InspectionReview";
import Inspections from "./pages/Inspections";
import Login from "./pages/Login";
import PriceList from "./pages/PriceList";
import QuoteDetail from "./pages/QuoteDetail";
import { ForgotPassword, ResetPassword } from "./pages/ResetPassword";
import Quotes from "./pages/Quotes";
import SettingsPage from "./pages/Settings";
import UsersPage from "./pages/Users";
import MyQuotes from "./pages/portal/MyQuotes";
import PublicQuote from "./pages/portal/PublicQuote";
import Capture from "./pages/tech/Capture";
import MyJobs from "./pages/tech/MyJobs";
import { startBackgroundSync } from "./offline/sync";

registerSW({ immediate: true });

function Protected({ perm, children }: { perm?: string; children: ReactNode }) {
  const { user, ready, can } = useAuth();
  if (!ready) return <Spinner />;
  if (!user) return <Navigate to="/login" replace />;
  if (perm && !can(perm)) return <Navigate to={homeFor(user)} replace />;
  return <>{children}</>;
}

function Home() {
  const { user, ready } = useAuth();
  if (!ready) return <Spinner />;
  return <Navigate to={user ? homeFor(user) : "/login"} replace />;
}

startBackgroundSync();

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <BrandingProvider>
      <AuthProvider>
        <ToastProvider>
          <BrowserRouter>
            <Routes>
              <Route path="/login" element={<Login />} />
              <Route path="/q/:token" element={<PublicQuote />} />
              <Route path="/forgot" element={<ForgotPassword />} />
              <Route path="/reset/:token" element={<ResetPassword />} />
              <Route
                element={
                  <Protected>
                    <Layout />
                  </Protected>
                }
              >
                <Route path="/" element={<Home />} />
                <Route path="/dashboard" element={<Protected perm="dashboard.view"><Dashboard /></Protected>} />
                <Route path="/inspections" element={<Protected perm="inspection.view_all"><Inspections /></Protected>} />
                <Route path="/inspections/:id" element={<Protected perm="inspection.view_all"><InspectionReview /></Protected>} />
                <Route path="/quotes" element={<Protected perm="quote.view"><Quotes /></Protected>} />
                <Route path="/quotes/:id" element={<Protected perm="quote.view"><QuoteDetail /></Protected>} />
                <Route path="/customers" element={<Protected perm="inspection.view_all"><Customers /></Protected>} />
                <Route path="/prices" element={<Protected perm="price.view"><PriceList /></Protected>} />
                <Route path="/users" element={<Protected perm="user.manage"><UsersPage /></Protected>} />
                <Route path="/settings" element={<Protected perm="settings.manage"><SettingsPage /></Protected>} />
                <Route path="/audit" element={<Protected perm="audit.view"><Audit /></Protected>} />
                <Route path="/jobs" element={<Protected perm="inspection.capture"><MyJobs /></Protected>} />
                <Route path="/jobs/:id" element={<Protected perm="inspection.capture"><Capture /></Protected>} />
                <Route path="/portal" element={<Protected perm="quote.view_own"><MyQuotes /></Protected>} />
                <Route path="/account" element={<Account />} />
              </Route>
              <Route path="*" element={<Home />} />
            </Routes>
          </BrowserRouter>
        </ToastProvider>
      </AuthProvider>
    </BrandingProvider>
  </StrictMode>,
);
