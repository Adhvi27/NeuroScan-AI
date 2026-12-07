import { useState } from "react";
import { NavLink } from "react-router-dom";
import { Activity, Box, Brain, ClipboardList, FileText, Gauge, LayoutDashboard, Menu, Settings, X } from "lucide-react";
import { ClinicalUiProvider } from "@/components/clinical/clinicalUi";
import { useSession } from "@/context/SessionContext";
import { cn } from "@/lib/utils";

const nav = [
  { to: "/", label: "Dashboard", icon: LayoutDashboard, end: true },
  { to: "/analyze", label: "Patient Studies", icon: ClipboardList, end: false },
  { to: "/results", label: "AI Analysis", icon: Activity, end: false },
  { to: "/visualize", label: "3D Visualization", icon: Box, end: false },
  { to: "/report", label: "Reports", icon: FileText, end: false },
  { to: "/performance", label: "Model Performance", icon: Gauge, end: false },
  { to: "/about", label: "Settings", icon: Settings, end: false },
];

function NavItems({ onNavigate }: { onNavigate?: () => void }) {
  return (
    <>
      {nav.map((item) => (
        <NavLink
          key={item.to}
          to={item.to}
          end={item.end}
          onClick={onNavigate}
          className={({ isActive }) =>
            cn(
              "flex items-center gap-2 rounded-md px-2.5 py-2 text-xs font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#22C7A9]",
              isActive
                ? "bg-[#22C7A9]/15 text-[#22C7A9]"
                : "text-[#94A3B8] hover:bg-white/5 hover:text-[#F1F5F9]",
            )
          }
        >
          <item.icon className="h-3.5 w-3.5 shrink-0" aria-hidden />
          {item.label}
        </NavLink>
      ))}
    </>
  );
}

export function ClinicalShell({ children }: { children: React.ReactNode }) {
  const { setPlatformMode } = useSession();
  const [menuOpen, setMenuOpen] = useState(false);
  const [profileOpen, setProfileOpen] = useState(false);

  return (
    <ClinicalUiProvider>
      <div className="clinical-root flex h-screen flex-col overflow-hidden bg-[#101820] text-[#F1F5F9] print:h-auto print:overflow-visible">
        <header className="flex h-12 shrink-0 items-center gap-3 border-b border-white/10 bg-[#17232F] px-3 print:hidden">
          <button
            type="button"
            className="inline-flex h-8 w-8 items-center justify-center rounded-md border border-white/10 text-[#F1F5F9] md:hidden"
            aria-label={menuOpen ? "Close navigation" : "Open navigation"}
            onClick={() => setMenuOpen((open) => !open)}
          >
            {menuOpen ? <X className="h-4 w-4" /> : <Menu className="h-4 w-4" />}
          </button>
          <NavLink to="/" className="flex items-center gap-2 text-sm font-semibold tracking-tight">
            <span className="flex h-7 w-7 items-center justify-center rounded-md border border-[#22C7A9]/30 bg-[#22C7A9]/10">
              <Brain className="h-4 w-4 text-[#22C7A9]" aria-hidden />
            </span>
            <span>
              NeuroScan<span className="text-[#22C7A9]">-AI</span>
            </span>
          </NavLink>
          <span className="hidden rounded-md border border-[#55A6D9]/40 bg-[#55A6D9]/10 px-2 py-1 text-[10px] font-semibold uppercase tracking-[0.14em] text-[#55A6D9] sm:inline">
            Clinical workspace
          </span>
          <nav className="ml-2 hidden items-center gap-1 xl:flex" aria-label="Clinical workspace">
            <NavItems />
          </nav>
          <div className="relative ml-auto">
            <button
              type="button"
              className="flex items-center gap-2 rounded-md border border-white/10 bg-[#1D2B38] px-2 py-1 text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#22C7A9]"
              aria-expanded={profileOpen}
              aria-haspopup="menu"
              onClick={() => setProfileOpen((open) => !open)}
            >
              <span className="flex h-6 w-6 items-center justify-center rounded-full bg-[#101820] text-[10px] font-semibold text-[#55A6D9]">
                LS
              </span>
              <span className="hidden text-xs sm:block">
                <span className="block leading-none text-[#F1F5F9]">Local session</span>
                <span className="text-[10px] text-[#94A3B8]">No sign-in configured</span>
              </span>
            </button>
            {profileOpen && (
              <div
                role="menu"
                className="absolute right-0 z-20 mt-1 w-52 border border-white/10 bg-[#1D2B38] p-1 shadow-xl"
              >
                <NavLink
                  to="/about"
                  role="menuitem"
                  className="block rounded-md px-2 py-1.5 text-xs text-[#F1F5F9] hover:bg-white/5"
                  onClick={() => setProfileOpen(false)}
                >
                  Settings
                </NavLink>
                <button
                  type="button"
                  role="menuitem"
                  className="block w-full rounded-md px-2 py-1.5 text-left text-xs text-[#94A3B8] hover:bg-white/5 hover:text-[#F1F5F9]"
                  onClick={() => {
                    setProfileOpen(false);
                    setPlatformMode("education");
                  }}
                >
                  Return to standard mode
                </button>
              </div>
            )}
          </div>
        </header>
        <div className="flex min-h-0 flex-1">
          <aside className="hidden w-52 shrink-0 flex-col border-r border-white/10 bg-[#17232F] p-2 md:flex print:hidden">
            <p className="px-2 pb-2 pt-1 text-[10px] font-semibold uppercase tracking-[0.16em] text-[#64748B]">
              Navigation
            </p>
            <nav className="flex flex-col gap-0.5" aria-label="Clinical sections">
              <NavItems />
            </nav>
            <div className="mt-auto border-t border-white/10 p-2">
              <p className="text-[10px] leading-relaxed text-[#64748B]">
                Assistive segmentation only. Radiologist review is required before any clinical use.
              </p>
              <button
                type="button"
                className="mt-2 text-[11px] text-[#55A6D9] underline-offset-2 hover:underline"
                onClick={() => setPlatformMode("education")}
              >
                Exit to standard mode
              </button>
            </div>
          </aside>
          {menuOpen && (
            <div className="absolute inset-x-0 top-12 z-30 border-b border-white/10 bg-[#17232F] p-2 md:hidden print:hidden">
              <nav className="flex flex-col gap-0.5" aria-label="Clinical sections">
                <NavItems onNavigate={() => setMenuOpen(false)} />
              </nav>
            </div>
          )}
          <main className="min-h-0 min-w-0 flex-1 overflow-auto">{children}</main>
        </div>
      </div>
    </ClinicalUiProvider>
  );
}
