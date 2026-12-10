import type { ReactNode } from "react";
import { LogoIcon } from "@/components/ui/logo";

interface AuthShellProps {
  title: string;
  subtitle: string;
  mobileSubtitle?: string;
  children: ReactNode;
}

/** Shared split-panel shell used by login, forgot-password, and reset-password pages. */
export function AuthShell({ title, subtitle, mobileSubtitle, children }: AuthShellProps) {
  return (
    <div className="flex min-h-screen flex-col">
      <main className="flex flex-1">
        <div className="flex w-full flex-col lg:flex-row">
          <div className="relative hidden flex-1 items-center justify-center overflow-hidden bg-gradient-to-br from-[#4A3222] via-[#5A3E2B] to-[#38261A] lg:flex">
            <div className="pointer-events-none absolute -right-20 -top-20 h-[500px] w-[500px] rounded-full bg-[#D5851F]/20 blur-3xl" />
            <div className="pointer-events-none absolute -bottom-20 -left-20 h-[400px] w-[400px] rounded-full bg-[#87A96B]/20 blur-3xl" />
            <div className="relative px-12 text-center">
              <div className="mx-auto flex h-20 w-20 items-center justify-center">
                <LogoIcon className="h-16 w-16 shadow-xl shadow-[#D5851F]/25" />
              </div>
              <h2 className="mt-6 font-display text-3xl font-semibold text-white">
                Scheme<span className="text-[#D5851F]">Find</span>
              </h2>
              <p className="mt-2 max-w-sm text-sm leading-relaxed text-[#D8C8BB]">
                Find every government welfare scheme you qualify for. One profile, all schemes — from central to state.
              </p>
            </div>
          </div>

          <div className="flex flex-1 items-center justify-center px-4 py-12">
            <div className="w-full max-w-sm">
              <div className="text-center lg:hidden">
                <div className="mx-auto flex h-14 w-14 items-center justify-center">
                  <LogoIcon className="h-12 w-12" />
                </div>
                <h1 className="mt-4 font-display text-2xl font-semibold tracking-tight text-ink-navy">{title}</h1>
                <p className="mt-1 text-sm text-slate-blue">{mobileSubtitle ?? subtitle}</p>
              </div>

              <div className="hidden lg:block">
                <h1 className="font-display text-2xl font-semibold tracking-tight text-ink-navy">{title}</h1>
                <p className="mt-1 text-sm text-slate-blue">{subtitle}</p>
              </div>

              {children}
            </div>
          </div>
        </div>
      </main>
    </div>
  );
}
