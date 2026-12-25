import type { Metadata, Viewport } from "next";
import "@fontsource/manrope/400.css";
import "@fontsource/manrope/500.css";
import "@fontsource/manrope/600.css";
import "@fontsource/manrope/700.css";
import "@fontsource/hind-siliguri/400.css";
import "@fontsource/hind-siliguri/500.css";
import "@fontsource/hind-siliguri/600.css";
import "@fontsource/hind-siliguri/700.css";
import "@xyflow/react/style.css";
import "./globals.css";
import { cookies } from "next/headers";
import { LocaleProvider, type Locale } from "@/lib/i18n";
export const metadata: Metadata = {
  title: "ShebaMed — Your medical history, always within reach",
  description:
    "A patient-controlled outpatient medical record platform. Organize your records, explore your history, and securely collaborate with your doctor.",
  applicationName: "ShebaMed",
  appleWebApp: { capable: true, title: "ShebaMed", statusBarStyle: "default" },
  icons: { apple: [{ url: "/pwa-icon/apple", sizes: "180x180", type: "image/png" }] },
  formatDetection: { telephone: false },
};
export const viewport: Viewport = {
  themeColor: "#FF9800",
};
export default async function RootLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  const savedLocale = (await cookies()).get("shebamed_locale")?.value;
  const locale: Locale = savedLocale === "bn" ? "bn" : "en";
  return (
    <html
      lang={locale === "bn" ? "bn" : "en"}
      suppressHydrationWarning
      data-scroll-behavior="smooth"
    >
      <body>
        <LocaleProvider initialLocale={locale}>{children}</LocaleProvider>
      </body>
    </html>
  );
}
