import type { Metadata, Viewport } from "next";
import { cookies } from "next/headers";
import { PrivacyModeProvider } from "@/components/shell/PrivacyModeContext";
import {
  ThemeProvider,
  type ThemePolarity,
} from "@/components/shell/ThemeContext";
import "./globals.css";

export const metadata: Metadata = {
  title: {
    default: "Portfolio Ledger — Investment Portfolio Tracker",
    template: "%s — Portfolio Ledger",
  },
  description:
    "Multi-broker investment portfolio tracker with fixed-point ledger accounting, Price vs FX P&L decomposition, and PostgreSQL Row-Level Security.",
};

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  viewportFit: "cover",
};

export default async function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  const cookieStore = await cookies();
  const themeCookie = cookieStore.get("ui_theme")?.value;
  const initialTheme: ThemePolarity =
    themeCookie === "light" ? "light" : "dark";
  const initialPrivacyMode = cookieStore.get("ui_privacy")?.value === "true";

  return (
    <html lang="en" data-theme={initialTheme} suppressHydrationWarning>
      <body className="min-h-dvh bg-bg font-sans text-text antialiased">
        <ThemeProvider initialTheme={initialTheme}>
          <PrivacyModeProvider initialPrivacyMode={initialPrivacyMode}>
            {children}
          </PrivacyModeProvider>
        </ThemeProvider>
      </body>
    </html>
  );
}
