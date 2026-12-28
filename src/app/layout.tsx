import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "THE MODUS",
  description: "Explore scales, chords and harmony, and analyze your guitar TAB.",
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="en">
      <body className="antialiased">
        {children}
      </body>
    </html>
  );
}
