import type { Metadata } from "next";
import { Geist, Geist_Mono } from "next/font/google";
import "./globals.css";

// Geist over Inter: slightly wider apertures and a more geometric skeleton, which
// reads as current rather than 2020-era-startup. Variable font, so weights are free.
const geist = Geist({
  variable: "--font-geist",
  subsets: ["latin"],
});

// Numbers (dollar amounts, APY, addresses) render in mono — see globals.css --font-mono.
const geistMono = Geist_Mono({
  variable: "--font-geist-mono",
  subsets: ["latin"],
});

export const metadata: Metadata = {
  title: "Zerion × Trails Deposit",
  description: "Wallet-aware Polygon vault deposits, powered by Zerion + Trails.",
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="en" className={`${geist.variable} ${geistMono.variable} h-full antialiased`}>
      <body className="flex min-h-full flex-col bg-canvas text-ink">
        <div aria-hidden="true" className="bg-static-glow -z-10" />
        {children}
      </body>
    </html>
  );
}
