import { lazy, Suspense } from "react";
import { BrowserRouter, Route, Routes } from "react-router-dom";
import { AppShell } from "@/components/layout/Shell";
import { SessionProvider } from "@/context/SessionContext";
import { useSession } from "@/context/SessionContext";

const ApplicationsPage = lazy(() => import("@/pages/ApplicationsPage"));
const LearnPage = lazy(() => import("@/pages/LearnPage"));
const ReportPage = lazy(() => import("@/pages/ReportPage"));
const AboutPage = lazy(() => import("@/pages/AboutPage"));
const AnalyzePage = lazy(() => import("@/pages/AnalyzePage"));
const HomePage = lazy(() => import("@/pages/HomePage"));
const PerformancePage = lazy(() => import("@/pages/PerformancePage"));
const ResultsPage = lazy(() => import("@/pages/ResultsPage"));
const VisualizePage = lazy(() => import("@/pages/VisualizePage"));
const ClinicalDashboard = lazy(() => import("@/components/clinical/ClinicalDashboard").then((m) => ({ default: m.ClinicalDashboard })));
const ClinicalStudiesPage = lazy(() => import("@/components/clinical/ClinicalStudiesPage").then((m) => ({ default: m.ClinicalStudiesPage })));
const ClinicalWorkspace = lazy(() => import("@/components/clinical/ClinicalWorkspace").then((m) => ({ default: m.ClinicalWorkspace })));
const ClinicalReport = lazy(() => import("@/components/clinical/ClinicalReport").then((m) => ({ default: m.ClinicalReport })));
const ClinicalSettings = lazy(() => import("@/components/clinical/ClinicalSettings").then((m) => ({ default: m.ClinicalSettings })));
const ClinicalApplications = lazy(() => import("@/components/clinical/ClinicalApplications").then((m) => ({ default: m.ClinicalApplications })));
const ClinicalThreeDWorkspace = lazy(() => import("@/components/clinical/ClinicalThreeDWorkspace").then((m) => ({ default: m.ClinicalThreeDWorkspace })));
const ClinicalPerformance = lazy(() => import("@/components/clinical/ClinicalPerformance").then((m) => ({ default: m.ClinicalPerformance })));

function AppRoutes() {
  const { platformMode } = useSession();
  const clinicalMode = platformMode === "clinical";
  return (
    <Suspense fallback={<div className="p-4 text-xs text-slate-400" role="status">Loading workspace…</div>}>
    <Routes>
      <Route path="/" element={clinicalMode ? <ClinicalDashboard /> : <HomePage />} />
      <Route path="/applications" element={clinicalMode ? <ClinicalApplications /> : <ApplicationsPage />} />
      <Route path="/learn" element={<LearnPage />} />
      <Route path="/analyze" element={clinicalMode ? <ClinicalStudiesPage /> : <AnalyzePage />} />
      <Route path="/results" element={clinicalMode ? <ClinicalWorkspace /> : <ResultsPage />} />
      <Route path="/visualize" element={clinicalMode ? <ClinicalThreeDWorkspace /> : <VisualizePage />} />
      <Route path="/report" element={clinicalMode ? <ClinicalReport /> : <ReportPage />} />
      <Route path="/performance" element={clinicalMode ? <ClinicalPerformance /> : <PerformancePage />} />
      <Route path="/about" element={clinicalMode ? <ClinicalSettings /> : <AboutPage />} />
    </Routes>
    </Suspense>
  );
}

export default function App() {
  return (
    <BrowserRouter>
      <SessionProvider>
        <AppShell>
          <AppRoutes />
        </AppShell>
      </SessionProvider>
    </BrowserRouter>
  );
}
